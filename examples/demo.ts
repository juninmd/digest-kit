/**
 * Um dia de um agente de digest em segundos: `bun run demo`.
 *
 * Os feeds e o modelo respondem num servidor local com notícias inventadas, então
 * não precisa de token, IA nem internet. Coleta, filtro, deduplicação, SQLite,
 * montagem dos links e quebra para o Telegram são o código do pacote. A captura do
 * README sai daqui.
 */
import { createAgent, defineTopic, loadConfig } from "../src/index.ts";

const item = (titulo: string, link: string, resumo: string) =>
  `<item><title>${titulo}</title><link>${link}</link><description>${resumo}</description></item>`;
const FEEDS: Record<string, string> = {
  "/blog": [
    item("Runtime X 3.0 sai com SQLite embutido", "https://blog.example/runtime-x-3", "Abre banco sem dependência nativa."),
    item("Cupom: 50% no curso de cloud", "https://blog.example/cupom", "Só hoje."),
  ].join(""),
  "/agregador": [
    item("Runtime X 3.0 sai com SQLite embutido", "https://agregador.example/p/991", "A mesma notícia, por outro link."),
    item("Falha grave no parser de YAML", "https://agregador.example/p/992", "Correção já publicada na 2.4.1."),
  ].join(""),
};
// O modelo recebe os itens numerados, sem URL, e cita [n]. O link inventado é removido pelo pacote.
const RESPOSTA = `## Destaque do dia
* **Falha grave no parser de YAML**: atualize para a 2.4.1 ainda hoje [2]
* **Runtime X 3.0**: SQLite embutido, sem dependência nativa [1]
* Saiba mais em https://promocao.example/clique`;

const servidor = Bun.serve({
  port: 0,
  fetch(req) {
    const { pathname } = new URL(req.url);
    if (pathname.endsWith("/chat/completions")) return Response.json({ choices: [{ message: { content: RESPOSTA } }] });
    const feed = FEEDS[pathname];
    return feed ? new Response(`<rss version="2.0"><channel>${feed}</channel></rss>`) : new Response("fora do ar", { status: 503 });
  },
});
const url = `http://localhost:${servidor.port}`;

const agente = createAgent(
  defineTopic({
    name: "demo",
    title: "Radar Dev",
    emoji: "📰",
    subject: "novidades de desenvolvimento",
    systemPrompt: "Resuma em português, um item por notícia.",
    feeds: [
      { name: "Blog", url: `${url}/blog` },
      { name: "Agregador", url: `${url}/agregador` },
      { name: "Feed fora do ar", url: `${url}/caiu` },
    ],
    filters: { exclude: ["cupom"] },
  }),
  // Segundo argumento: ambiente só da demonstração. Um .env com token de verdade não entra aqui.
  { config: loadConfig({}, { AI_PROVIDER: "litellm", AI_BASE_URL: url, AI_MODEL: "demo", DB_PATH: ":memory:" }) },
);

const passo = (texto: string) => console.log(`\n── ${texto}`);
try {
  passo("coleta");
  await agente.ingest();
  passo("digest");
  await agente.digest();
  passo("nova coleta e novo digest: nada se repete");
  await agente.ingest();
  await agente.digest();
} finally {
  await servidor.stop(true);
}
