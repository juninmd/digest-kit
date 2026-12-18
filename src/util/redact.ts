/** Corpo de erro de provider às vezes ecoa a chave enviada. Nunca logamos isso cru. */
export function redact(text: string): string {
  return text
    .replace(/(sk-ant-)[A-Za-z0-9_-]{8,}/g, "$1***")
    .replace(/(AIza)[0-9A-Za-z_-]{20,}/g, "$1***")
    .replace(/(sk-|xoxb-|ghp_|gho_)[A-Za-z0-9_-]{8,}/g, "$1***")
    .replace(/\b\d{6,}:[A-Za-z0-9_-]{30,}\b/g, "***")
    .replace(/(bot)\d+:[A-Za-z0-9_-]+/g, "$1***")
    .replace(/(Bearer\s+)\S+/gi, "$1***")
    .replace(/([?&](?:key|token|access_token|api[_-]?key)=)[^&\s"']+/gi, "$1***")
    .replace(/("?(api[_-]?key|authorization|x-api-key|token)"?\s*[:=]\s*"?)[^"',\s&]+/gi, "$1***")
    .slice(0, 500);
}

/** Mensagem de erro pronta para log, com segredos mascarados e `cause` preservada. */
export function safeError(err: unknown): string {
  const main = redact(String(err));
  const cause = err instanceof Error ? (err as Error & { cause?: unknown }).cause : undefined;
  if (cause === undefined) return main;
  const causeText = redact(String(cause));
  if (!causeText || main.includes(causeText)) return main;
  return `${main} (cause: ${causeText})`;
}
