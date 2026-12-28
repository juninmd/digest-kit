import { createHash } from "node:crypto";
import { encodeParens } from "./markdown.ts";

/** id estável de um item: hash do link. */
export const idFor = (link: string) => createHash("sha1").update(link).digest("hex");

const TEXT = 0;
const SPACE = 1;
const TAG_OPEN = 2;
const ENTITY = 3;

/** Classe de cada code unit Latin-1: uma leitura de tabela no lugar de várias comparações. */
const LATIN1_CLASS = new Uint8Array(256);
for (const code of [9, 10, 11, 12, 13, 32, 160]) LATIN1_CLASS[code] = SPACE;
LATIN1_CLASS[60] = TAG_OPEN; // <
LATIN1_CLASS[38] = ENTITY; // &

/** Resto do conjunto do `\s` do JavaScript, fora do Latin-1. */
function isWideWhitespace(code: number): boolean {
  return (
    code === 0x1680 ||
    (code >= 0x2000 && code <= 0x200a) ||
    code === 0x2028 ||
    code === 0x2029 ||
    code === 0x202f ||
    code === 0x205f ||
    code === 0x3000 ||
    code === 0xfeff
  );
}

function classify(code: number): number {
  if (code < 256) return LATIN1_CLASS[code]!;
  return isWideWhitespace(code) ? SPACE : TEXT;
}

const isHighSurrogate = (code: number) => code >= 0xd800 && code <= 0xdbff;
const isLowSurrogate = (code: number) => code >= 0xdc00 && code <= 0xdfff;

/**
 * Uma passada só, que para assim que `limit` caracteres de saída existem.
 * Equivale a `replace(/<[^>]+>/g, " ")`, `replace(/&nbsp;/g, " ")`,
 * `replace(/\s+/g, " ")`, `trim()` e `slice(0, limit)`, mas sem varrer (nem
 * copiar quatro vezes) um artigo inteiro para guardar 500 caracteres.
 */
function collapse(raw: string, limit: number): string {
  const length = raw.length;
  let out = "";
  let pendingSpace = false;
  // Vira false no primeiro "<" sem ">" adiante: sem isso, texto cheio de "<" seria O(n²).
  let mayCloseTag = true;
  let i = 0;
  while (i < length) {
    const kind = classify(raw.charCodeAt(i));
    if (kind === SPACE) {
      pendingSpace = true;
      i++;
      continue;
    }
    if (kind === TAG_OPEN && mayCloseTag) {
      const close = raw.indexOf(">", i + 1);
      if (close < 0) {
        mayCloseTag = false;
      } else if (close > i + 1) {
        pendingSpace = true;
        i = close + 1;
        continue;
      }
      // "<>" e "<" sem fechamento não são tag: seguem como texto.
    } else if (kind === ENTITY && raw.startsWith("&nbsp;", i)) {
      pendingSpace = true;
      i += 6;
      continue;
    }

    // Espaço só entra entre dois trechos de texto: é isso que faz o papel do trim().
    if (pendingSpace && out.length > 0) out += " ";
    pendingSpace = false;
    const room = limit - out.length;
    if (room <= 0) return out;

    // Estende o trecho literal, sem ler além do que ainda cabe. Um espaço simples
    // entre dois caracteres de texto já está na forma final, então fica dentro do
    // trecho: prosa comum sai em uma fatia só, em vez de uma concatenação por palavra.
    const stop = Math.min(length, i + room);
    let end = i + 1;
    while (end < stop) {
      const next = raw.charCodeAt(end);
      if (classify(next) === TEXT) {
        end++;
      } else if (next === 32 && end + 1 < length && classify(raw.charCodeAt(end + 1)) === TEXT) {
        end += 2;
      } else {
        break;
      }
    }
    if (end - i >= room) {
      const cut = i + room;
      // Não corta um par substituto (emoji) ao meio: meio emoji vira U+FFFD ao gravar.
      if (isHighSurrogate(raw.charCodeAt(cut - 1)) && isLowSurrogate(raw.charCodeAt(cut))) {
        return (out + raw.slice(i, cut - 1)).trimEnd();
      }
      return out + raw.slice(i, cut);
    }
    out += raw.slice(i, end);
    i = end;
  }
  return out;
}

/** Tira HTML e colapsa espaço; corta em `max` para não inflar o prompt. */
export function clean(raw: string | undefined, max = 500): string {
  if (!raw) return "";
  // `max` negativo ou NaN mantém o contrato de `String.prototype.slice(0, max)`.
  if (!(max >= 0)) return collapse(raw, Number.POSITIVE_INFINITY).slice(0, max);
  const limit = Math.trunc(max);
  return limit === 0 ? "" : collapse(raw, limit);
}

const FORMAT_TAG = /<\/?(?:a|abbr|b|br|code|em|i|mark|p|small|span|strong|sub|sup|u)\b[^>]*>/gi;
const NAMED_ENTITY: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
  hellip: "…", ndash: "–", mdash: "—", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”",
  laquo: "«", raquo: "»", bull: "•", middot: "·", deg: "°", ordm: "º", ordf: "ª",
  copy: "©", reg: "®", trade: "™", euro: "€",
};
// Acentos do português (e vizinhos): &aacute; &Atilde; &ccedil; ... Maiúscula e minúscula são entidades distintas.
const ACCENTS: Record<string, string> = { acute: "\u0301", grave: "\u0300", circ: "\u0302", tilde: "\u0303", uml: "\u0308", cedil: "\u0327" };
const ACCENTED: Record<string, string> = { acute: "aeiouy", grave: "aeiou", circ: "aeiou", tilde: "ano", uml: "aeiouy", cedil: "c" };
for (const [mark, letters] of Object.entries(ACCENTED)) {
  for (const l of letters + letters.toUpperCase()) NAMED_ENTITY[`${l}${mark}`] = `${l}${ACCENTS[mark]}`.normalize("NFC");
}

/** hasOwn: `&toString;` não pode cair no Object.prototype. */
const namedEntity = (name: string): string | undefined =>
  Object.hasOwn(NAMED_ENTITY, name) ? NAMED_ENTITY[name] : undefined;

/**
 * Título em uma linha, sem a formatação HTML e as entidades que muitos feeds
 * deixam dentro de CDATA. Só tags de formatação saem: `Array<T>` é título válido.
 */
export function cleanTitle(raw: string | undefined): string {
  return (raw ?? "")
    .replace(FORMAT_TAG, " ")
    .replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z]{2,8}));/gi, (ref, dec, hex, name) => {
      // Nome exato primeiro (&Aacute; ≠ &aacute;); `&AMP;` continua valendo pelo minúsculo.
      if (name) return namedEntity(name) ?? namedEntity(name.toLowerCase()) ?? ref;
      const code = dec ? Number(dec) : Number.parseInt(hex, 16);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ref;
    })
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Quebra o texto em pedaços que cabem no limite do Telegram (4096),
 * sempre em fim de linha — nunca no meio de uma palavra.
 */
export function splitMessage(text: string, max = 3800): string[] {
  if (text.length <= max) return [text];
  const out: string[] = [];
  let buf = "";
  for (const line of text.split("\n")) {
    // Linha maior que o limite: quebra na força bruta, senão ela nunca cabe.
    if (line.length > max) {
      if (buf) {
        out.push(buf.trimEnd());
        buf = "";
      }
      for (let i = 0; i < line.length; ) {
        let end = Math.min(i + max, line.length);
        // Não separa um par substituto (emoji): recua se o corte cai após o high surrogate.
        const last = line.charCodeAt(end - 1);
        if (end < line.length && end - 1 > i && isHighSurrogate(last)) end--;
        out.push(line.slice(i, end));
        i = end;
      }
      continue;
    }
    if (buf && buf.length + line.length + 1 > max) {
      out.push(buf.trimEnd());
      buf = "";
    }
    buf += `${line}\n`;
  }
  if (buf.trim()) out.push(buf.trimEnd());
  return out;
}

export interface FormatItemsOptions {
  /** false omite a URL: o modelo cita `[n]` e `linkRefs` devolve o link. Padrão: true */
  links?: boolean;
}

/** Lista numerada dos itens, do jeito que o modelo lê melhor. */
export function formatItems(
  items: { source: string; title: string; summary: string | null; link: string }[],
  { links = true }: FormatItemsOptions = {},
): string {
  return items
    .map(
      (it, i) =>
        `${i + 1}. [${it.source}] ${it.title}\n   ${it.summary ?? ""}${links ? `\n   ${it.link}` : ""}`,
    )
    .join("\n\n");
}

/**
 * Troca as referências `[n]` que o modelo escreveu pelo link do item n.
 * URL no prompt é paga duas vezes (entrada e saída) e o modelo às vezes a
 * reescreve errado; o número custa um token e o link sai exato do banco.
 * `[1, 3]` vira um link por número; `[n](` já é um link Markdown e fica como está.
 */
export function linkRefs(text: string, items: { link: string }[]): string {
  return text.replace(/\[(\d{1,3}(?:\s*[,;]\s*\d{1,3})*)\](?!\()/g, (ref, group: string) => {
    const numbers = group.split(/\s*[,;]\s*/);
    const links = numbers.map((n) => items[Number(n) - 1]?.link);
    if (!links.every(Boolean)) return ref;
    return numbers.map((n, i) => `[${n}](${encodeParens(links[i]!)})`).join(", ");
  });
}

const TRACKING_PARAM = /^(utm_|mc_|fbclid$|gclid$|dclid$|msclkid$|igshid$|yclid$|_hs|ref_src$|cmpid$)/i;

/**
 * Forma canônica do link só para a deduplicação: ignora esquema, `www.`,
 * barra final, fragmento e parâmetros de rastreio. O link guardado não muda.
 */
export function normalizeLink(link: string): string {
  let url: URL;
  try {
    url = new URL(link.trim());
  } catch {
    return link.trim();
  }
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  const params = [...url.searchParams].filter(([k]) => !TRACKING_PARAM.test(k));
  params.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const query = params.length ? `?${new URLSearchParams(params).toString()}` : "";
  const path = url.pathname.replace(/\/+$/, "") || "/";
  return `${host}${url.port ? `:${url.port}` : ""}${path}${query}`;
}

/** Título comparável: sem acento, caixa, pontuação nem espaço repetido. */
export function titleKey(title: string): string {
  return title
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** Chave que é só número de versão: "v1 4 0", "release 2 1", "1 4 0b2", "2 0 0 next 3". */
const VERSION_ONLY =
  /^(?:(?:release|version|versao|ver|tag|update) )*v?\d+(?:(?:a|b|rc)\d+)?(?: (?:\d+(?:(?:a|b|rc)\d+)?|(?:alpha|beta|rc|pre|preview|canary|nightly|stable|next|dev|snapshot|final)\d*))*$/;

/**
 * Chave para reconhecer a mesma manchete vinda de outro feed, ou "" quando o título não identifica a
 * notícia: "v1.4.0" num feed de releases é outro projeto, não a mesma novidade.
 */
export function headlineKey(title: string): string {
  const key = titleKey(title);
  return VERSION_ONLY.test(key) ? "" : key;
}
