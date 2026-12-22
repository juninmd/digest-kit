import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { telegramAccepts } from "./support/telegram.ts";

/**
 * O agente como o usuário roda: processo separado, `.env`, banco em arquivo, e
 * feed, LiteLLM e Telegram respondendo por HTTP num servidor local.
 */
const ROOT = resolve(import.meta.dir, "..");
const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

const FEED = `<?xml version="1.0"?><rss version="2.0"><channel>
  <item><title>Uso de snake_case</title><link>https://n.example/wiki/Bun_(software)</link><description>um</description></item>
  <item><title>Segunda</title><link>https://n.example/2</link><description>dois</description></item>
</channel></rss>`;

function setup(answer: () => Promise<string> | string) {
  const sent: { text: string; parse_mode?: string }[] = [];
  const server = Bun.serve({
    port: 0,
    async fetch(req) {
      const { pathname } = new URL(req.url);
      if (pathname === "/rss") return new Response(FEED);
      if (pathname.endsWith("/chat/completions")) {
        return Response.json({ choices: [{ message: { content: await answer() } }] });
      }
      const body = (await req.json()) as { text: string; parse_mode?: string };
      if (body.parse_mode && !telegramAccepts(body.text)) return new Response("can't parse entities", { status: 400 });
      sent.push(body);
      return Response.json({ ok: true });
    },
  });
  const url = `http://localhost:${server.port}`;
  const dir = mkdtempSync(join(tmpdir(), "digest-kit-"));
  cleanups.push(() => {
    server.stop(true);
    rmSync(dir, { recursive: true, force: true });
  });
  writeFileSync(
    join(dir, "index.ts"),
    `import { defineTopic, runAgent } from ${JSON.stringify(join(ROOT, "src/index.ts"))};
     await runAgent(defineTopic({ name: "e2e", title: "E2E", emoji: "🧪", subject: "testes", systemPrompt: "resuma",
       feeds: [{ name: "Feed", url: "${url}/rss" }] }));`,
  );
  const start = (args: string[], env: Record<string, string> = {}) =>
    Bun.spawn(["bun", "--preload", join(ROOT, "tests/support/telegram-local.ts"), "index.ts", ...args], {
      cwd: dir,
      stdout: "pipe",
      stderr: "pipe",
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        TELEGRAM_LOCAL: url,
        AI_PROVIDER: "litellm",
        AI_BASE_URL: url,
        AI_MODEL: "teste",
        TELEGRAM_BOT_TOKEN: "1:x",
        // Vazios como num .env recém-copiado: valem os padrões.
        TELEGRAM_CHAT_IDS: "",
        TELEGRAM_CHAT_ID: "9",
        DB_PATH: "",
        TZ_DISPLAY: "",
        LOCALE: "",
        ...env,
      },
    });
  const run = async (args: string[]) => {
    const proc = start(args);
    const out = await new Response(proc.stdout).text();
    return { out, code: await proc.exited };
  };
  return { sent, start, run };
}

describe("agente de ponta a ponta", () => {
  test("coleta, resume, entrega sem link injetado e não repete", async () => {
    const h = setup(() => "## Hoje\n* **Bun** e snake_case [2]\n* Veja https://evil.example/login [1, 2]");
    expect((await h.run([])).code).toBe(0);
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0]?.parse_mode).toBe("Markdown");
    expect(h.sent[0]?.text).toContain("*Hoje*\n• *Bun* e snake\\_case");
    expect(h.sent[0]?.text).toContain("https://n.example/wiki/Bun_%28software%29");
    expect(h.sent[0]?.text).not.toContain("evil.example");

    // Outro processo, mesmo banco em arquivo.
    expect((await h.run([])).out).toContain("nada novo para resumir");
    expect((await h.run(["--status"])).out).toContain("0 pendentes, 2 enviados, 2 no total");
    expect(h.sent).toHaveLength(1);
  });

  test("SIGTERM no meio do digest espera o envio e fecha com código 0", async () => {
    let asked = () => {};
    const inFlight = new Promise<void>((done) => (asked = done));
    const h = setup(async () => {
      asked();
      await Bun.sleep(300);
      return "Resumo [1]";
    });
    const proc = h.start(["--loop"], { CRON_DIGEST: "* * * * * *" });
    await inFlight;
    proc.kill("SIGTERM");
    expect(await proc.exited).toBe(0);
    expect(h.sent).toHaveLength(1);
    expect((await h.run(["--status"])).out).toContain("0 pendentes, 2 enviados");
  }, 15_000);
});
