import { describe, expect, test } from "bun:test";
import { loadConfig } from "../src/agent/config.ts";
import { createSend } from "../src/delivery/telegram.ts";

interface Call {
  chatId: string;
  parseMode?: string;
}

/** fetch dublê: decide o status por chamada; nada de rede. */
function fakeFetch(status: (call: Call, n: number) => number | Error) {
  const calls: Call[] = [];
  const impl = (async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as { chat_id: string; parse_mode?: string };
    const call = { chatId: body.chat_id, parseMode: body.parse_mode };
    calls.push(call);
    const s = status(call, calls.length);
    if (s instanceof Error) throw s;
    return new Response(s === 200 ? "{}" : "erro", { status: s });
  }) as unknown as typeof fetch;
  return { calls, impl };
}

const config = (chats: string[]) =>
  loadConfig({ telegramToken: "123:abc", telegramChatIds: chats }, {});

describe("createSend", () => {
  test("400 com Markdown é reenviado como texto simples", async () => {
    const f = fakeFetch((c) => (c.parseMode ? 400 : 200));
    const logs: string[] = [];
    await createSend(config(["1"]), (m) => logs.push(m), f.impl)("*quebrado");
    expect(f.calls.map((c) => c.parseMode)).toEqual(["Markdown", undefined]);
    expect(logs.some((l) => l.includes("texto simples"))).toBe(true);
  });

  test("nenhum chat recebeu: lança para o digest manter os itens pendentes", async () => {
    const f = fakeFetch(() => 500);
    const send = createSend(config(["1", "2"]), () => {}, f.impl);
    await expect(send("oi")).rejects.toThrow("nenhum chat");
  });

  test("erro de rede em um chat não impede os outros", async () => {
    const f = fakeFetch((c) => (c.chatId === "1" ? new Error("ECONNRESET") : 200));
    const logs: string[] = [];
    await createSend(config(["1", "2"]), (m) => logs.push(m), f.impl)("oi");
    expect(f.calls.map((c) => c.chatId)).toEqual(["1", "2"]);
    expect(logs.some((l) => l.includes("chat 1"))).toBe(true);
  });

  test("o log de erro de rede não vaza o token", async () => {
    const token = "123456789:AAFakeToken123456789012345678901234";
    const f = fakeFetch(() => new Error(`falhou https://api.telegram.org/bot${token}/sendMessage`));
    const logs: string[] = [];
    const send = createSend(config(["1"]), (m) => logs.push(m), f.impl);
    const thrown = await send("oi").catch((e: unknown) => e);
    expect(thrown).toBeInstanceOf(Error);
    expect(String(thrown)).not.toContain(token);
    expect(logs.join("\n")).not.toContain(token);
  });

  test("sem token imprime no console e não lança", async () => {
    const logs: string[] = [];
    await createSend(loadConfig({}, {}), (m) => logs.push(m))("oi");
    expect(logs[0]).toContain("não configurado");
  });
  test("mensagem longa é fatiada uma vez e cada pedaço vai a todos os chats, com timeout", async () => {
    const seen: { chatId: string; length: number; hasSignal: boolean }[] = [];
    const impl = (async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as { chat_id: string; text: string };
      seen.push({ chatId: body.chat_id, length: body.text.length, hasSignal: init.signal instanceof AbortSignal });
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch;
    const text = Array.from({ length: 120 }, (_, i) => `linha ${i} ${"x".repeat(60)}`).join("\n");
    await createSend(config(["1", "2"]), () => {}, impl)(text);

    const chunksPerChat = seen.filter((c) => c.chatId === "1").length;
    expect(chunksPerChat).toBeGreaterThan(1);
    expect(seen.filter((c) => c.chatId === "2").map((c) => c.length)).toEqual(
      seen.filter((c) => c.chatId === "1").map((c) => c.length),
    );
    expect(seen.every((c) => c.hasSignal && c.length <= 4096)).toBe(true);
  });
});

describe("createSend 429", () => {
  test("respeita retry_after e reenvia uma vez", async () => {
    const waits: number[] = [];
    let n = 0;
    const impl = (async () => {
      n++;
      return n === 1
        ? new Response(JSON.stringify({ ok: false, parameters: { retry_after: 3 } }), { status: 429 })
        : new Response("{}", { status: 200 });
    }) as unknown as typeof fetch;
    await createSend(config(["1"]), () => {}, impl, async (ms) => {
      waits.push(ms);
    })("oi");
    expect(n).toBe(2);
    expect(waits).toEqual([3000]);
  });

  test("429 no reenvio como texto simples também espera e reenvia", async () => {
    const waits: number[] = [];
    const modes: (string | undefined)[] = [];
    let plain = 0;
    const impl = (async (_url: string, init: RequestInit) => {
      const mode = (JSON.parse(String(init.body)) as { parse_mode?: string }).parse_mode;
      modes.push(mode);
      if (mode) return new Response("Bad Request: can't parse entities", { status: 400 });
      plain++;
      return plain === 1
        ? new Response(JSON.stringify({ ok: false, parameters: { retry_after: 2 } }), { status: 429 })
        : new Response("{}", { status: 200 });
    }) as unknown as typeof fetch;
    await createSend(config(["1"]), () => {}, impl, async (ms) => {
      waits.push(ms);
    })("*quebrado");
    expect(modes).toEqual(["Markdown", undefined, undefined]);
    expect(waits).toEqual([2000]);
  });
});
