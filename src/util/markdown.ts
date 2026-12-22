/** `[texto](url)`; a URL pode ter um nível de parênteses, como `.../Bun_(software)`. */
export const MD_LINK = String.raw`\[([^\[\]\n]*)\]\(\s*((?:[^()\s]|\([^()\s]*\))*)(?:\s+"[^"\n]*")?\s*\)`;

/** URL solta no texto. `www.` entra porque o Telegram também a transforma em link. */
export const BARE_URL = String.raw`(?:[a-z][a-z0-9+.\-]*:\/\/|\bwww\.)(?:[^\s<>()\[\]"*\u0060\\]|\([^\s()\\]*\))+`;

/** O primeiro `)` fecha o link no Markdown do Telegram: os da URL vão codificados. */
export const encodeParens = (url: string): string => url.replace(/\(/g, "%28").replace(/\)/g, "%29");
