import { describe, expect, test } from "bun:test";
import { toPlainText, toTelegramMarkdown } from "../src/delivery/markdown.ts";
import { telegramAccepts } from "./support/telegram.ts";

describe("toTelegramMarkdown", () => {
  const cases: [name: string, input: string, output: string][] = [
    ["negrito comum", "**Bun 2** saiu", "*Bun 2* saiu"],
    ["negrito com __", "__Bun 2__ saiu", "*Bun 2* saiu"],
    ["negrito do Telegram fica", "*Bun 2* saiu", "*Bun 2* saiu"],
    ["título", "## Destaques ##", "*Destaques*"],
    ["título já em negrito", "### **Destaques**", "*Destaques*"],
    ["lista com asterisco", "* um\n  * dois", "• um\n  • dois"],
    ["lista com hífen fica", "- um", "- um"],
    ["snake_case", "usa snake_case", "usa snake\\_case"],
    ["itálico fica", "é _novo_ mesmo", "é _novo_ mesmo"],
    ["sublinhado depois de acento não é itálico", "avó_x_", "avó\\_x\\_"],
    ["conta de multiplicar", "5 * 3 * 2", "5 \\* 3 \\* 2"],
    ["fonte entre colchetes", "1. [Hacker News] Título", "1. \\[Hacker News] Título"],
    ["URL solta com _", "https://x.example/a_b", "https://x.example/a\\_b"],
    ["URL do link não é escapada", "[1](https://x.example/a_b)", "[1](https://x.example/a_b)"],
    ["parênteses na URL do link", "[1](https://x.example/B_(c))", "[1](https://x.example/B_%28c%29)"],
    ["link dentro de negrito", "**[Título](https://x.example/)**", "[Título](https://x.example/)"],
    ["negrito dentro de link", "[**Título**](https://x.example/)", "[Título](https://x.example/)"],
    ["escape do autor fica", "a\\_b", "a\\_b"],
    ["código fica", "rode `bun_test`", "rode `bun_test`"],
    ["asterisco sem par", "nota *", "nota \\*"],
  ];
  test.each(cases)("%s", (_name, input, output) => {
    expect(toTelegramMarkdown(input)).toBe(output);
    expect(telegramAccepts(toTelegramMarkdown(input))).toBe(true);
    // Reaplicar não pode escapar de novo.
    expect(toTelegramMarkdown(output)).toBe(output);
  });

  test("nenhuma combinação de marcas vira mensagem recusada", () => {
    const parts = ["*", "**", "_", "__", "`", "```", "[", "]", "(", ")", "\\", " ", "a", "é", "\n", "# ", "https://x.example/a_b", "[1](https://x.example/)"];
    let seed = 7;
    const next = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) >> 8;
    for (let i = 0; i < 20_000; i++) {
      const text = Array.from({ length: 1 + (next() % 12) }, () => parts[next() % parts.length]).join("");
      const out = toTelegramMarkdown(text);
      if (!telegramAccepts(out)) throw new Error(`recusado: ${JSON.stringify({ text, out })}`);
    }
  });
});

test("toPlainText tira a marcação e mantém a URL", () => {
  expect(toPlainText("*Dia* snake\\_case [1](https://x.example/a_b) \\[HN] _it_ `c`")).toBe(
    "Dia snake_case 1 (https://x.example/a_b) [HN] it c",
  );
});
