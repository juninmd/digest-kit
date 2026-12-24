import { describe, expect, test } from "bun:test";
import { parseArgs } from "../src/agent/args.ts";

describe("parseArgs", () => {
  test("sem argumento é um ciclo único", () => {
    expect(parseArgs([])).toEqual({ mode: "once", dryRun: false });
  });

  test("reconhece cada modo", () => {
    expect(parseArgs(["--ingest"])).toEqual({ mode: "ingest", dryRun: false });
    expect(parseArgs(["--digest"])).toEqual({ mode: "digest", dryRun: false });
    expect(parseArgs(["--loop"])).toEqual({ mode: "loop", dryRun: false });
    expect(parseArgs(["--status"])).toEqual({ mode: "status", dryRun: false });
    expect(parseArgs(["-h"])).toEqual({ mode: "help", dryRun: false });
  });

  test("--dry-run vale com --digest e com o ciclo único", () => {
    expect(parseArgs(["--digest", "--dry-run"])).toEqual({ mode: "digest", dryRun: true });
    expect(parseArgs(["--dry-run"])).toEqual({ mode: "once", dryRun: true });
  });

  test("recusa argumento desconhecido em vez de rodar um ciclo", () => {
    expect(parseArgs(["--digets"])).toEqual({ error: "Argumento desconhecido: --digets" });
  });

  test("nomes herdados de Object.prototype não viram modo", () => {
    expect(parseArgs(["constructor"])).toEqual({ error: "Argumento desconhecido: constructor" });
    expect(parseArgs(["toString"])).toEqual({ error: "Argumento desconhecido: toString" });
  });

  test("recusa dois modos ao mesmo tempo", () => {
    expect("error" in parseArgs(["--ingest", "--digest"])).toBe(true);
  });

  test("recusa --dry-run onde não há envio", () => {
    expect("error" in parseArgs(["--ingest", "--dry-run"])).toBe(true);
    expect("error" in parseArgs(["--loop", "--dry-run"])).toBe(true);
    expect("error" in parseArgs(["--status", "--dry-run"])).toBe(true);
  });

  test("--limit aceita as duas formas e só vale com --digest ou --once", () => {
    expect(parseArgs(["--limit", "3"])).toEqual({ mode: "once", dryRun: false, limit: 3 });
    expect(parseArgs(["--digest", "--limit=2", "--dry-run"])).toEqual({
      mode: "digest",
      dryRun: true,
      limit: 2,
    });
    expect(parseArgs(["--ingest", "--limit", "1"])).toEqual({
      error: "--limit só vale com --digest ou --once",
    });
    expect("error" in parseArgs(["--status", "--limit=1"])).toBe(true);
    expect("error" in parseArgs(["--loop", "--limit=1"])).toBe(true);
  });

  test("--limit recusa valor ausente, zero, negativo, decimal, texto ou repetido", () => {
    for (const argv of [
      ["--limit"],
      ["--limit", "0"],
      ["--limit", "-1"],
      ["--limit", "2.5"],
      ["--limit", "abc"],
      ["--limit", "--dry-run"],
      ["--limit="],
      ["--limit", "1", "--limit", "2"],
      ["--limit=1", "--limit=2"],
      ["--limit", "99999999999999999999"],
    ]) {
      expect("error" in parseArgs(argv)).toBe(true);
    }
  });

  test("--json só vale com --status", () => {
    expect(parseArgs(["--status", "--json"])).toEqual({ mode: "status", dryRun: false, json: true });
    expect(parseArgs(["--json"])).toEqual({ error: "--json só vale com --status" });
    expect(parseArgs(["--ingest", "--json"])).toEqual({ error: "--json só vale com --status" });
    expect("error" in parseArgs(["--status", "--json", "--dry-run"])).toBe(true);
  });
});
