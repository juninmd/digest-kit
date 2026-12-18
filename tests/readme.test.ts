import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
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
