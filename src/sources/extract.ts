import { Readability } from "@mozilla/readability";
import { parseHTML } from "linkedom";
import TurndownService from "turndown";

export interface ExtractedArticle {
  title: string | null;
  byline: string | null;
  excerpt: string | null;
  siteName: string | null;
  publishedTime: string | null;
  contentMarkdown: string;
  charCount: number;
}

export interface ExtractArticleOptions {
  charThreshold?: number;
  fallbackToBody?: boolean;
  turndownOptions?: TurndownService.Options;
  /**
   * false troca `[texto](url)` por `texto` e tira as imagens. Para o texto que
   * vai a um LLM: URLs e imagens custam tokens e não ajudam a resumir
   * (num artigo de portal, ~20-40% do Markdown). Padrão: true
   */
  keepUrls?: boolean;
}

/**
 * One selector list, so the document is walked once instead of once per entry.
 * `[class*="sponsor"]` also covers "sponsored".
 */
const BOILERPLATE_SELECTOR = [
  "script",
  "style",
  "iframe",
  "noscript",
  "svg",
  "nav",
  "footer",
  ".ad",
  '[class*="ad-banner"]',
  '[class*="sponsor"]',
  '[id*="cookie"]',
  '[class*="cookie"]',
].join(",");

const PROTECTED_TAGS = new Set(["html", "body", "main", "article"]);

const LEADING_HEAD =
  /^\s*(?:<!doctype[^>]*>)?\s*(?:<html\b[^>]*>)?\s*(?:<head\b[^>]*>([\s\S]*?)<\/head>|(<title\b[\s\S]*?<\/title>))?/i;

/** HTML allows omitting `<html>`, `<head>` and `<body>`; linkedom does not fill them in and Readability crashes. */
function asDocument(html: string): string {
  if (/<body[\s>]/i.test(html)) return html;
  const [prefix, head, title] = LEADING_HEAD.exec(html) ?? [""];
  return `<!DOCTYPE html><html><head>${head ?? title ?? ""}</head><body>${html.slice(prefix.length)}</body></html>`;
}

/** The slice of the DOM used below: this project compiles without lib.dom. */
interface DomNode {
  nodeName: string;
  firstChild: DomNode | null;
  nextSibling: DomNode | null;
  parentNode: DomNode | null;
  before(node: DomNode): void;
  remove(): void;
}

/** Deeper than any real page; Readability's cost grows much faster than this number. */
const MAX_WRAPPER_DEPTH = 100;
/** Room for real markup (lists, tables, inline tags) below the deepest wrapper. */
const MAX_DEPTH = MAX_WRAPPER_DEPTH + 50;
const WRAPPER_TAGS = new Set(["div", "section", "span", "center", "font"]);

/**
 * Replaces elements nested deeper than `limit` with their own children. The text
 * and its order stay. Browsers cap the tree too (Chromium at 512 levels); linkedom
 * does not, and a 20 KB page of nested `<div>` held the event loop for 13 s.
 */
function flattenBeyond(root: DomNode, limit: number, canUnwrap: (tag: string) => boolean): void {
  let depth = 1;
  let node = root.firstChild;
  while (node) {
    let next: DomNode | null = node.firstChild;
    if (depth > limit && next && canUnwrap(node.nodeName.toLowerCase())) {
      while (node.firstChild) node.before(node.firstChild);
      node.remove();
      node = next;
      continue;
    }
    if (next) {
      depth++;
    } else {
      let from = node;
      while (!from.nextSibling && from.parentNode && from.parentNode !== root) {
        from = from.parentNode;
        depth--;
      }
      next = from.nextSibling;
    }
    node = next;
  }
}

/**
 * Extracts the primary article content and metadata from an HTML string,
 * removing boilerplate (nav, ads, footers, scripts) and converting the main
 * prose into clean Markdown suitable for LLM digestion.
 */
export function extractArticleFromHtml(
  html: string,
  options: ExtractArticleOptions = {},
): ExtractedArticle | null {
  if (!html || typeof html !== "string") return null;

  const { document } = parseHTML(asDocument(html));

  // The page is untrusted: bound the nesting before anything walks it.
  flattenBeyond(document.body, MAX_WRAPPER_DEPTH, (tag) => WRAPPER_TAGS.has(tag));
  flattenBeyond(document.body, MAX_DEPTH, () => true);

  // Pre-strip noise tags before Readability and Turndown
  // Page-state classes on the wrapper ("cookie-notice-open") must not wipe the article itself.
  for (const node of document.querySelectorAll(BOILERPLATE_SELECTOR)) {
    if (!PROTECTED_TAGS.has(node.tagName.toLowerCase())) node.remove();
  }

  // linkedom's document is structurally what Readability needs, but the two
  // packages do not share a DOM type (and this project compiles without lib.dom).
  const reader = new Readability(document as any, {
    charThreshold: options.charThreshold ?? 50,
  });

  const parsed = reader.parse();

  const turndown = new TurndownService({
    headingStyle: "atx",
    codeBlockStyle: "fenced",
    bulletListMarker: "-",
    ...options.turndownOptions,
  });

  turndown.remove(["script", "style", "iframe", "noscript"]);
  if (options.keepUrls === false) {
    turndown.remove(["img", "picture", "figure"] as TurndownService.Filter);
    turndown.addRule("linkTextOnly", {
      filter: "a",
      replacement: (content) => content,
    });
  }

  const toArticle = (content: string, meta: Partial<ExtractedArticle>): ExtractedArticle | null => {
    const contentMarkdown = turndown.turndown(content).trim();
    if (!contentMarkdown) return null;
    return {
      title: meta.title || null,
      byline: meta.byline || null,
      excerpt: meta.excerpt || null,
      siteName: meta.siteName || null,
      publishedTime: meta.publishedTime || null,
      contentMarkdown,
      charCount: contentMarkdown.length,
    };
  };

  if (parsed?.content && (parsed.textContent?.trim().length ?? 0) >= (options.charThreshold ?? 0)) {
    const article = toArticle(parsed.content, parsed as Partial<ExtractedArticle>);
    if (article) return article;
  }

  if (options.fallbackToBody) {
    const target =
      document.querySelector("article") ??
      document.querySelector("main") ??
      document.querySelector("body");
    return toArticle(target?.innerHTML ?? "", { title: document.querySelector("title")?.textContent?.trim() });
  }

  return null;
}
