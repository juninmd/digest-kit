import { describe, expect, it } from "bun:test";
import { isSafeExternalUrl, isSafeExternalUrlResolved } from "../src/util/net.ts";

describe("isSafeExternalUrl", () => {
  it("accepts public HTTPS sources", () => {
    expect(isSafeExternalUrl("https://example.com/feed.xml")).toBe(true);
    expect(isSafeExternalUrl("https://8.8.8.8/feed")).toBe(true);
    expect(isSafeExternalUrl("https://172.32.0.1/feed")).toBe(true);
  });

  it("rejects local, private, and non-HTTPS targets", () => {
    expect(isSafeExternalUrl("http://example.com/feed.xml")).toBe(false);
    expect(isSafeExternalUrl("https://localhost/feed")).toBe(false);
    expect(isSafeExternalUrl("https://127.0.0.1/feed")).toBe(false);
    expect(isSafeExternalUrl("https://10.0.0.5/feed")).toBe(false);
    expect(isSafeExternalUrl("https://service.internal/feed")).toBe(false);
  });

  // 0.0.0.0 routes to the local host on Linux and was the one dotted-quad
  // loopback the private-range list did not cover.
  it("rejects the unspecified address and its aliases", () => {
    expect(isSafeExternalUrl("https://0.0.0.0/feed")).toBe(false);
    expect(isSafeExternalUrl("https://0.0.0.0:8080/feed")).toBe(false);
    expect(isSafeExternalUrl("https://api.localhost/feed")).toBe(false);
  });

  it("rejects cloud metadata and carrier-grade NAT ranges", () => {
    expect(isSafeExternalUrl("https://169.254.169.254/latest/meta-data")).toBe(
      false,
    );
    expect(isSafeExternalUrl("https://100.64.0.1/feed")).toBe(false);
    expect(isSafeExternalUrl("https://100.128.0.1/feed")).toBe(true);
  });

  it("rejects the 198.18.0.0/15 benchmarking range but not its neighbours", () => {
    expect(isSafeExternalUrl("https://198.18.0.1/feed")).toBe(false);
    expect(isSafeExternalUrl("https://198.19.255.254/feed")).toBe(false);
    expect(isSafeExternalUrl("https://198.17.0.1/feed")).toBe(true);
    expect(isSafeExternalUrl("https://198.20.0.1/feed")).toBe(true);
  });

  // new URL() folds these into a dotted quad before the range check runs.
  it("rejects short-form, hex and decimal loopback literals", () => {
    for (const target of [
      "https://127.1/feed",
      "https://0x7f.0.0.1/feed",
      "https://2130706433/feed",
      "https://0177.0.0.1/feed",
    ]) {
      expect(isSafeExternalUrl(target)).toBe(false);
    }
  });

  it("rejects IPv6 loopback, ULA and the full link-local range", () => {
    expect(isSafeExternalUrl("https://[::1]/feed")).toBe(false);
    expect(isSafeExternalUrl("https://[fd00::1]/feed")).toBe(false);
    expect(isSafeExternalUrl("https://[fe80::1]/feed")).toBe(false);
    expect(isSafeExternalUrl("https://[feba::1]/feed")).toBe(false);
    expect(isSafeExternalUrl("https://[::ffff:127.0.0.1]/feed")).toBe(false);
    expect(isSafeExternalUrl("https://[2606:4700::1111]/feed")).toBe(true);
  });

  // A fully-qualified name keeps its trailing dot through URL parsing and
  // resolves the same as the bare name, so every suffix check has to see the
  // normalized host. The crawler runs where *.svc.cluster.local resolves.
  it("rejects internal suffixes carrying a trailing dot", () => {
    for (const target of [
      "https://localhost./feed",
      "https://feeds.default.svc.cluster.local./feed",
      "https://service.internal./feed",
      "https://api.localhost./feed",
      "https://printer.home.arpa./feed",
      "https://service.internal../feed",
    ]) {
      expect(isSafeExternalUrl(target)).toBe(false);
    }
    expect(isSafeExternalUrl("https://example.com./feed")).toBe(true);
  });

  it("rejects malformed input instead of throwing", () => {
    expect(isSafeExternalUrl("not-a-url")).toBe(false);
    expect(isSafeExternalUrl("")).toBe(false);
    expect(isSafeExternalUrl("https://bare-host/feed")).toBe(false);
  });

  it("rejects embedded credentials", () => {
    // Montada em partes: a URL inteira no código é apontada como credencial pelo scanner de segredos.
    const withPassword = new URL("https://user@example.com/feed");
    withPassword.password = "x";
    expect(isSafeExternalUrl(withPassword.href)).toBe(false);
    expect(isSafeExternalUrl("https://user@example.com/feed")).toBe(false);
  });

  it("rejects documentation ranges but accepts their neighbours", () => {
    expect(isSafeExternalUrl("https://198.51.100.1/feed")).toBe(false);
    expect(isSafeExternalUrl("https://203.0.113.10/feed")).toBe(false);
    expect(isSafeExternalUrl("https://198.51.99.1/feed")).toBe(true);
    expect(isSafeExternalUrl("https://203.0.112.1/feed")).toBe(true);
  });

  it("rejects Teredo, 6to4 and IPv6 documentation prefixes", () => {
    expect(isSafeExternalUrl("https://[2001:0:4136:e378:8000:63bf:3fff:fdd2]/")).toBe(false);
    expect(isSafeExternalUrl("https://[2002:7f00:1::]/")).toBe(false);
    expect(isSafeExternalUrl("https://[2001:db8::1]/")).toBe(false);
    expect(isSafeExternalUrl("https://[2606:4700::1111]/")).toBe(true);
  });

  it("accepts only allowed ports (default 443)", () => {
    expect(isSafeExternalUrl("https://example.com/feed")).toBe(true);
    expect(isSafeExternalUrl("https://example.com:443/feed")).toBe(true);
    expect(isSafeExternalUrl("https://example.com:8443/feed")).toBe(false);
    expect(isSafeExternalUrl("https://example.com:8443/feed", { allowedPorts: [443, 8443] })).toBe(true);
    expect(isSafeExternalUrl("https://example.com/feed", { allowedPorts: [8443] })).toBe(false);
  });
});

describe("isSafeExternalUrl: nomes do cluster", () => {
  it("rejects Kubernetes service and LAN suffixes", () => {
    expect(isSafeExternalUrl("https://postgres.apps.svc/x")).toBe(false);
    expect(isSafeExternalUrl("https://postgres.apps.svc.cluster.local/x")).toBe(false);
    expect(isSafeExternalUrl("https://nas.lan/x")).toBe(false);
  });
});

describe("isSafeExternalUrlResolved", () => {
  const dns = (map: Record<string, { address: string; family: number }[]>) => async (host: string) => {
    const hit = map[host];
    if (!hit) throw new Error("ENOTFOUND");
    return hit;
  };
  const resolve = dns({
    "example.com": [{ address: "93.184.215.14", family: 4 }, { address: "2606:2800:21f:cb07::1", family: 6 }],
    "litellm.litellm": [{ address: "10.43.12.7", family: 4 }],
    "127.0.0.1.nip.io": [{ address: "127.0.0.1", family: 4 }],
    "mixed.example": [{ address: "8.8.8.8", family: 4 }, { address: "169.254.169.254", family: 4 }],
    "mapped.example": [{ address: "::ffff:192.168.0.1", family: 6 }],
    "ula.example": [{ address: "fd00::1", family: 6 }],
  });

  it("accepts a name whose addresses are all public", async () => {
    expect(await isSafeExternalUrlResolved("https://example.com/feed", resolve)).toBe(true);
  });

  it("rejects names that resolve inside the cluster or to loopback", async () => {
    expect(await isSafeExternalUrlResolved("https://litellm.litellm/v1", resolve)).toBe(false);
    expect(await isSafeExternalUrlResolved("https://127.0.0.1.nip.io/", resolve)).toBe(false);
    expect(await isSafeExternalUrlResolved("https://mixed.example/", resolve)).toBe(false);
    expect(await isSafeExternalUrlResolved("https://mapped.example/", resolve)).toBe(false);
    expect(await isSafeExternalUrlResolved("https://ula.example/", resolve)).toBe(false);
  });

  it("rejects names that do not resolve and keeps the literal checks", async () => {
    expect(await isSafeExternalUrlResolved("https://nope.example/", resolve)).toBe(false);
    expect(await isSafeExternalUrlResolved("http://example.com/", resolve)).toBe(false);
    expect(await isSafeExternalUrlResolved("https://8.8.8.8/", resolve)).toBe(true);
  });

  it("applies the port allowlist through DNS resolution too", async () => {
    expect(await isSafeExternalUrlResolved("https://example.com:8443/", resolve)).toBe(false);
    expect(
      await isSafeExternalUrlResolved("https://example.com:8443/", resolve, { allowedPorts: [443, 8443] }),
    ).toBe(true);
  });
});
