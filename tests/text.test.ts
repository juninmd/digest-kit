import { describe, expect, test } from "bun:test";
import { clean, formatItems, idFor, linkRefs, splitMessage } from "../src/util/text.ts";
import { redact, safeError } from "../src/util/redact.ts";

describe("clean", () => {
  test("tira HTML e colapsa espaço", () => {
    expect(clean("<p>oi   <b>mundo</b></p>\n\n")).toBe("oi mundo");
  });

  test("resolve &nbsp;", () => {
    expect(clean("a&nbsp;b")).toBe("a b");
  });

  test("corta no limite", () => {
    expect(clean("x".repeat(900)).length).toBe(500);
  });

  test("undefined vira string vazia", () => {
    expect(clean(undefined)).toBe("");
  });

  // Implementação original, mantida como oráculo: a passada única tem de dar o mesmo texto.
  const reference = (raw: string | undefined, max = 500) =>
    (raw ?? "")
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, max);

  test("casos de borda batem com a implementação por regex", () => {
    const inputs = [
      "", " ", "<>", "a<>b", "a < b", "a < b > c", "<<b>>", "<", ">", "a<b", "<b", "<b>", "a>b",
      "&nbsp;", "&nbsp", "&nb<i>sp;", "<a title='&nbsp;'>x</a>", "&&nbsp;&", "a&amp;b", "&nbsp;&nbsp;a",
      "  a  ", "\n\ta\u00a0b\u2003c\ufeff", "a\u200bb", "<p>\n</p>", "<p>a</p><p>b</p>", "a<br/>b",
      "x<!-- c -->y", "1 < 2 e 3 > 2", "<p", "fim <", "a\u0085b", "a\u001fb",
      "aaa bbb ccc", "a b c d e", "aaa  bbb", "aaa bbb ", " aaa bbb", "aaa <i>bbb</i> ccc", "aaa &nbsp;bbb", "aaa &b",
    ];
    for (const input of inputs) {
      for (const max of [0, 1, 2, 3, 4, 5, 6, 7, 8, 500, 2.9, Number.POSITIVE_INFINITY, -1, -3, Number.NaN]) {
        expect([input, max, clean(input, max)]).toEqual([input, max, reference(input, max)]);
      }
    }
  });

  test("texto aleatório bate com a implementação por regex", () => {
    // LCG com semente fixa: o teste é determinístico.
    let seed = 42;
    const next = (n: number) => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed % n;
    };
    const alphabet = ["<", ">", "&", "&nbsp;", "nbsp;", " ", "  ", "\n", "\t", "\u00a0", "a", "b", "é", "<p>", "</p>", "<br/>", ";", "<a href=\"x\">", "palavra", "1", "\u3000"];
    for (let round = 0; round < 3000; round++) {
      let input = "";
      for (let i = next(40); i > 0; i--) input += alphabet[next(alphabet.length)];
      const max = [1, 2, 3, 7, 20, 500][next(6)]!;
      expect([input, max, clean(input, max)]).toEqual([input, max, reference(input, max)]);
    }
  });

  test("para de ler assim que o limite enche (entrada enorme, saída pequena)", () => {
    const huge = `${"palavra ".repeat(200_000)}<fim>`;
    expect(clean(huge, 20)).toBe(reference(huge, 20));
  });

  test("muitos '<' sem '>' não degeneram em custo quadrático", () => {
    const hostile = "a<".repeat(200_000);
    const started = performance.now();
    expect(clean(hostile, Number.POSITIVE_INFINITY)).toBe(hostile);
    expect(performance.now() - started).toBeLessThan(2000);
  });

  test("não corta um emoji ao meio no limite", () => {
    // "ab" + 😀 (par substituto): cortar em 3 deixaria meio emoji.
    expect(clean("ab😀cd", 3)).toBe("ab");
    expect(clean("ab😀cd", 4)).toBe("ab😀");
    expect(clean("ab 😀cd", 4)).toBe("ab");
  });
});

describe("idFor", () => {
  test("é estável para o mesmo link", () => {
    expect(idFor("https://a.com/1")).toBe(idFor("https://a.com/1"));
  });

  test("difere entre links", () => {
    expect(idFor("https://a.com/1")).not.toBe(idFor("https://a.com/2"));
  });
});

describe("splitMessage", () => {
  test("texto curto sai inteiro", () => {
    expect(splitMessage("oi")).toEqual(["oi"]);
  });

  test("respeita o limite e quebra em fim de linha", () => {
    const text = Array.from({ length: 50 }, (_, i) => `linha ${i} ${"x".repeat(50)}`).join("\n");
    const parts = splitMessage(text, 300);
    expect(parts.length).toBeGreaterThan(1);
    for (const p of parts) expect(p.length).toBeLessThanOrEqual(300);
    // nenhuma linha pode ter sido partida no meio
    expect(parts.join("\n").split("\n").length).toBe(text.split("\n").length);
  });

  test("linha maior que o limite é fatiada na força bruta", () => {
    const parts = splitMessage("y".repeat(1000), 300);
    expect(parts.length).toBe(4);
    for (const p of parts) expect(p.length).toBeLessThanOrEqual(300);
  });

  test("linha de tamanho exato não gera pedaço vazio", () => {
    const parts = splitMessage(`${"a".repeat(300)}\nb`, 300);
    expect(parts).toEqual(["a".repeat(300), "b"]);
  });

  test("fatiamento não corta par substituto (emoji) ao meio", () => {
    const parts = splitMessage("😀".repeat(200), 301);
    expect(parts.join("")).toBe("😀".repeat(200));
    for (const p of parts) {
      expect(p.length).toBeGreaterThan(0);
      expect(p.length).toBeLessThanOrEqual(301);
      const last = p.charCodeAt(p.length - 1);
      expect(last >= 0xd800 && last <= 0xdbff).toBe(false);
    }
  });
});

describe("formatItems", () => {
  test("numera e inclui fonte e link", () => {
    const out = formatItems([
      { source: "Feed A", title: "Título", summary: "resumo", link: "https://a.com" },
    ]);
    expect(out).toContain("1. [Feed A] Título");
    expect(out).toContain("https://a.com");
  });
});

describe("redact", () => {
  test("mascara chave em corpo de erro", () => {
    expect(redact('{"error":"invalid key sk-abcdefgh12345"}')).toContain("sk-***");
  });

  test("mascara campo api_key", () => {
    expect(redact('{"api_key": "supersecreto123"}')).not.toContain("supersecreto123");
  });
});

describe("redact", () => {
  test("masks Telegram bot tokens in API URLs", () => {
    const out = redact("POST https://api.telegram.org/bot123456789:AAH-abc_DEF123456/sendMessage failed");
    expect(out).not.toContain("AAH-abc_DEF123456");
  });
  test("masks bearer tokens", () => {
    expect(redact("Authorization: Bearer eyJhbGciOi.xyz")).not.toContain("eyJhbGciOi");
    expect(redact("got header bearer abc.def.ghi")).not.toContain("abc.def.ghi");
  });
  test("masks Google, Anthropic and bare Telegram tokens plus key/token queries", () => {
    // Chaves fictícias montadas em partes: inteiras, o scanner de segredos as aponta como reais.
    const google = redact(`key=${"AIza"}SyFAKE${"0".repeat(31)}`);
    expect(google).not.toContain("AIzaSyFAKE");
    const anthropic = redact(`${"sk-ant"}-api03-${"x".repeat(26)}`);
    expect(anthropic).toBe("sk-ant-***");
    const telegram = redact("123456789:AAFakeTokenFakeTokenFakeTokenFake12345");
    expect(telegram).toBe("***");
    expect(redact("https://x.test/a?key=secret123&token=abc456&ok=1")).not.toMatch(/secret123|abc456/);
  });
  test("safeError redacts the message and its cause", () => {
    const err = new Error("fetch https://api.telegram.org/bot123456789:AAFakeToken123456789012345678901234/sendMessage", {
      cause: new Error("header Bearer topsecret"),
    });
    const out = safeError(err);
    expect(out).toContain("Error:");
    expect(out).toContain("cause:");
    expect(out).not.toContain("AAFakeToken");
    expect(out).not.toContain("topsecret");
  });
});

describe("normalizeLink / linkRefs / titleKey", () => {
  test("ignora rastreio, www, esquema, barra final e fragmento", () => {
    const { normalizeLink } = require("../src/util/text.ts");
    expect(normalizeLink("https://www.a.com/x/?utm_source=t&b=2&a=1#top")).toBe("a.com/x?a=1&b=2");
    expect(normalizeLink("http://a.com/x")).toBe(normalizeLink("https://a.com/x/"));
    expect(normalizeLink("não é url")).toBe("não é url");
  });

  test("troca [n] pelo link e mantém o que não casa", () => {
    const { linkRefs } = require("../src/util/text.ts");
    const items = [{ link: "https://a/1" }, { link: "https://a/2" }];
    expect(linkRefs("x [2] y [9] z [1](https://ja)", items)).toBe("x [2](https://a/2) y [9] z [1](https://ja)");
  });

  test("headlineKey não trata número de versão como manchete", () => {
    const { headlineKey, titleKey } = require("../src/util/text.ts");
    for (const t of ["v1.4.0", "1.0.0-beta.2", "Release v2.1", "Versão 8", "2026.12.1", "0.9.0-rc1", "1.4.0b2", "v2.0.0-next.3", "1.0-SNAPSHOT"]) {
      expect(headlineKey(t)).toBe("");
    }
    for (const t of ["OpenCode v1.4.0", "Notícia 1", "iPhone 18", "Python 3.15 is out", "v0 lança editor"]) {
      expect(headlineKey(t)).toBe(titleKey(t));
    }
  });

  test("titleKey compara manchetes sem acento nem pontuação", () => {
    const { titleKey } = require("../src/util/text.ts");
    expect(titleKey("Ação: preço SOBE!")).toBe(titleKey("acao   preco sobe"));
  });
});

describe("linkRefs", () => {
  const items = [{ link: "https://a.example/Bun_(software)" }, { link: "https://a.example/2" }];

  test("parênteses da URL não fecham o link antes da hora", () => {
    expect(linkRefs("x [1]", items)).toBe("x [1](https://a.example/Bun_%28software%29)");
  });

  test("[1, 2] vira um link por número; número que não existe fica como está", () => {
    expect(linkRefs("x [2, 1] y [9] z [1, 9]", items)).toBe(
      "x [2](https://a.example/2), [1](https://a.example/Bun_%28software%29) y [9] z [1, 9]",
    );
  });
});

describe("cleanTitle: entidades nomeadas", () => {
  const { cleanTitle, titleKey } = require("../src/util/text.ts");
  test("acentos do português viram letra", () => {
    expect(cleanTitle("Elei&ccedil;&otilde;es em S&atilde;o Paulo")).toBe("Eleições em São Paulo");
    expect(cleanTitle("&Aacute;GUA e &aacute;gua, p&ecirc;ssego, &agrave;s")).toBe("ÁGUA e água, pêssego, às");
  });
  test("pontuação comum de manchete", () => {
    expect(cleanTitle("Ao vivo &ndash; jogo&hellip; &ldquo;gol&rdquo; &laquo;x&raquo;")).toBe("Ao vivo – jogo… “gol” «x»");
  });
  test("o mesmo título com e sem entidade deduplica", () => {
    expect(titleKey(cleanTitle("Elei&ccedil;&atilde;o"))).toBe(titleKey("Eleição"));
  });
  test("nome desconhecido e chaves do prototype ficam literais", () => {
    expect(cleanTitle("&bogus; &toString; &constructor;")).toBe("&bogus; &toString; &constructor;");
    expect(cleanTitle("R&AMP;D")).toBe("R&D");
  });
});
