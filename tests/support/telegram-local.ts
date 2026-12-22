// `bun --preload`: manda para o servidor do teste o que iria a api.telegram.org.
const realFetch = globalThis.fetch;
globalThis.fetch = ((url: string, init?: RequestInit) =>
  realFetch(url.replace("https://api.telegram.org", process.env.TELEGRAM_LOCAL!), init)) as typeof fetch;
