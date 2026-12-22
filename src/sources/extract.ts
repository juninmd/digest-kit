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
