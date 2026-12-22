/**
 * O Telegram recusa (400) a mensagem com entidade aberta e não fechada. Esta é a
 * mesma leitura do `parse_mode: Markdown` legado do servidor: `\` só escapa fora
 * de entidade, e dentro dela vale tudo até o caractere de fechamento.
 */
export function telegramAccepts(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (c === "\\" && "_*`[".includes(text[i + 1] ?? " ")) {
      i++;
    } else if ("_*`[".includes(c)) {
      const fence = text.startsWith("```", i);
      const close = fence ? "```" : c === "[" ? "]" : c;
      const end = text.indexOf(close, i + (fence ? 3 : 1));
      if (end < 0) return false;
      i = end + close.length - 1;
      if (c === "[" && text[i + 1] === "(") i = Math.max(i, text.indexOf(")", i));
    }
  }
  return true;
}
