import { BARE_URL, encodeParens, MD_LINK } from "../util/markdown.ts";

/**
 * O Telegram lê o Markdown "legado": negrito é `*um asterisco*`, não há título
 * nem lista com `*`, e um `_` solto (snake_case, URL) recusa a mensagem inteira.
 * O modelo escreve Markdown comum, então a conversão acontece aqui, na entrega.
 */

const HEADING = /^#{1,6}\s+(.+?)\s*#*$/;
const BULLET = /^(\s*)[*+]\s+/;
const ONLY_LINK = new RegExp(MD_LINK, "iu");

const INLINE = new RegExp(
  [
    String.raw`(?<escaped>\\[_*\u0060\[])`,
    String.raw`(?<code>\u0060[^\u0060\n]+\u0060)`,
    `(?<link>${MD_LINK})`,
    `(?<url>${BARE_URL})`,
    String.raw`\*{2,3}(?=\S)(?<strong>.+?)(?<=\S)\*{2,3}`,
    String.raw`__(?=\S)(?<strong2>.+?)(?<=\S)__`,
    String.raw`(?<![\p{L}\p{N}*])\*(?=[^\s*])(?<bold>[^*\n]*[^\s*])\*(?![\p{L}\p{N}*])`,
    String.raw`(?<![\p{L}\p{N}_])_(?=[^\s_])(?<italic>[^_\n]*[^\s_])_(?![\p{L}\p{N}_])`,
    String.raw`(?<stray>[_*\u0060\[])`,
  ].join("|"),
  "giu",
);

const escapeMarks = (text: string) => text.replace(/[_*`[]/g, "\\$&");
/** Dentro de uma entidade o Telegram não aceita escape nem outra entidade: fica só o texto. */
const bare = (text: string) => text.replace(/\\([_*`[])/g, "$1").replace(/[*`]/g, "");

function inline(text: string): string {
  return text.replace(INLINE, (match: string, ...args: unknown[]) => {
    const g = args.at(-1) as Record<string, string | undefined>;
    if (g.escaped || g.code) return match;
    if (g.link) {
      const [, label = "", url = ""] = ONLY_LINK.exec(match) ?? [];
      return `[${bare(label) || url}](${encodeParens(url)})`;
    }
    if (g.url || g.stray) return escapeMarks(match);
    if (g.italic) return `_${bare(g.italic)}_`;
    return bold(g.strong ?? g.strong2 ?? g.bold ?? "");
  });
}

/** Link dentro de negrito sairia como texto cru: entre os dois, vale o link. */
function bold(text: string): string {
  return ONLY_LINK.test(text) ? inline(text) : `*${bare(text)}*`;
}

/** Markdown comum (o que o modelo escreve) para o Markdown legado do Telegram. */
export function toTelegramMarkdown(text: string): string {
  return text
    .split("\n")
    .map((line) => {
      const heading = HEADING.exec(line)?.[1];
      return heading ? bold(heading) : inline(line.replace(BULLET, "$1• "));
    })
    .join("\n");
}

const RENDERED = new RegExp(String.raw`\\([_*\u0060\[])|${MD_LINK}|([*_\u0060])([^*_\u0060\n]+)\4`, "giu");

/** Texto sem marcação, para o reenvio quando o Telegram recusa o Markdown. */
export function toPlainText(markdown: string): string {
  return markdown.replace(RENDERED, (_m, escaped, label, url, _mark, inner) =>
    escaped ?? inner ?? (label && label !== url ? `${label} (${url})` : url),
  );
}
