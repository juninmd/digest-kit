import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const readme = readFileSync(resolve(import.meta.dir, "../README.md"), "utf8");
const configSource = readFileSync(resolve(import.meta.dir, "../src/agent/config.ts"), "utf8");

describe("README ↔ código", () => {
  test("toda variável lida em loadConfig aparece documentada no README", () => {
    const vars = [...new Set([...configSource.matchAll(/env\.([A-Z_]+)/g)].map((m) => m[1]!))].sort();
    expect(vars.length).toBeGreaterThan(20);
    const missing = vars.filter((name) => !readme.includes(`\`${name}\``));
    expect(missing).toEqual([]);
  });

  test("não promete SHA-256 nem contagem fixa de testes", () => {
    expect(readme).not.toContain("SHA-256");
    expect(readme).not.toMatch(/Suite completa de \d+ testes/i);
  });

  test("não exige NPM_TOKEN no publish", () => {
    expect(readme).not.toContain("NPM_TOKEN");
  });
});

describe("AGENTS.md ↔ código", () => {
  const root = resolve(import.meta.dir, "..");
  const agents = readFileSync(resolve(root, "AGENTS.md"), "utf8");

  test("todo arquivo de src/ aparece no mapa", () => {
    const files = readdirSync(resolve(root, "src"), { recursive: true }).map(String).filter((f) => f.endsWith(".ts"));
    expect(files.length).toBeGreaterThan(15);
    // Os de util/ são listados só pelo nome.
    expect(files.filter((f) => !agents.includes(`\`${f.startsWith("util/") ? f.slice(5) : `src/${f}`}\``))).toEqual([]);
  });

  test("todo caminho citado existe", () => {
    const paths = [...agents.matchAll(/`((?:src|tests|docs|bench|examples)\/[\w./-]*)`/g)].map((m) => m[1]!);
    expect(paths.length).toBeGreaterThan(20);
    expect(paths.filter((p) => !existsSync(resolve(root, p)))).toEqual([]);
  });
});
