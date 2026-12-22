import { describe, expect, test } from "bun:test";
import {
  hasEnglishSentence,
  hasModelArtifacts,
  hasPromptLeak,
  isPollutedProse,
  looksGarbled,
  stripUnknownLinks,
} from "../src/ai/prose.ts";

describe("prose guards", () => {
  test("flags instruction echoes and self-checks", () => {
    expect(hasPromptLeak("Pronto. Verifiquei tudo.")).toBe(true);
    expect(hasPromptLeak("As an AI language model, I cannot")).toBe(true);
    expect(hasPromptLeak("O Copom cortou a Selic.")).toBe(false);
  });

  test("flags decode artifacts", () => {
    expect(hasModelArtifacts("modelo <unk> <unk>")).toBe(true);
    expect(hasModelArtifacts("texto � quebrado")).toBe(true);
    expect(hasModelArtifacts("a < b e c > d")).toBe(false);
  });

  test("catches one English sentence inside pt-BR prose", () => {
    const text = "O modelo foi lançado hoje. It is the model that will be used for any of the tasks.";
    expect(hasEnglishSentence(text)).toBe(true);
    expect(hasEnglishSentence("O Claude Code ganhou suporte a hooks.")).toBe(false);
  });

  test("catches stutter and lost casing", () => {
    expect(looksGarbled("cento cento mil")).toBe(true);
    expect(looksGarbled("Um. dois. três.")).toBe(true);
    expect(looksGarbled("Tudo certo. Nada a declarar.")).toBe(false);
  });

  test("isPollutedProse ignores empty text", () => {
    expect(isPollutedProse("")).toBe(false);
  });
});

describe("stripUnknownLinks", () => {
  const allowed = ["https://news.example/a?id=1", "https://pt.wikipedia.org/wiki/Bun_(software)"];
  test.each([
    ["permitido fica", "[a](https://news.example/a?id=1)", "[a](https://news.example/a?id=1)"],
    ["host em maiúscula e utm_ são o mesmo link", "https://NEWS.example/a?id=1&utm_source=x.", "https://NEWS.example/a?id=1&utm_source=x."],
    ["parênteses na URL", "[b](https://pt.wikipedia.org/wiki/Bun_(software))", "[b](https://pt.wikipedia.org/wiki/Bun_(software))"],
    ["[texto](url) vira texto", "veja [aqui](https://evil.example/x)!", "veja aqui!"],
    ["URL solta", "veja https://evil.example/x.", "veja (link removido)."],
    ["www sem esquema", "veja www.evil.example/x", "veja (link removido)"],
    ["outro esquema", "[x](tg://news.example/a?id=1)", "x"],
    ["outra porta", "https://news.example:8443/a?id=1", "(link removido)"],
    ["host real depois do @", "https://news.example@evil.example/a?id=1", "(link removido)"],
    ["redirect aberto no mesmo caminho", "https://news.example/a?id=1&next=evil", "(link removido)"],
    ["texto do link que também é URL", "[https://evil.example](https://evil.example)", "(link removido)"],
    ["referência fica para o linkRefs", "ver [1]", "ver [1]"],
  ])("%s", (_name, input, output) => {
    expect(stripUnknownLinks(input, allowed)).toBe(output);
  });
});
