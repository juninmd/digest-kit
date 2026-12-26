import { expect, test } from "bun:test";
import { resolve } from "node:path";

// A captura do README é a saída deste script.
test("demo mostra um ciclo inteiro sem token, IA ou internet, mesmo com .env de produção", async () => {
  const p = Bun.spawn([process.execPath, "examples/demo.ts"], {
    cwd: resolve(import.meta.dir, ".."),
    env: { ...process.env, TELEGRAM_BOT_TOKEN: "1:nao-usar", TELEGRAM_CHAT_IDS: "9" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [saida, erro, codigo] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  expect([erro, codigo]).toEqual(["", 0]);
  expect(saida).toContain("[telegram] não configurado");
  expect(saida).toContain("*Falha grave no parser de YAML*");
  expect(saida).toContain("https://agregador.example/p/992");
  expect(saida).not.toContain("promocao.example");
  expect(saida).toContain("[digest] nada novo para resumir");
});
