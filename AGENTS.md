# AGENTS.md

`@juninmd/digest-kit`: shared core for digest agents. One cycle is RSS → SQLite → LLM → Telegram; a consumer writes only a `Topic`.

## Where things are

| To change… | Edit | Tests |
|---|---|---|
| The cycle: ingest, item ids, item selection, prompt, crons | `src/agent/agent.ts` | `tests/agent.test.ts` |
| CLI modes and flags; shutdown on SIGTERM | `src/agent/args.ts`, `src/agent/cli.ts` | `tests/args.test.ts`, `tests/cli.test.ts` |
| Environment variables and defaults | `src/agent/config.ts` (+ README table) | `tests/config.test.ts` |
| Feed download, charset, RSS/Atom differences | `src/sources/feeds.ts` | `tests/feeds.test.ts` |
| HTML page → Markdown article | `src/sources/extract.ts` | `tests/extract.test.ts` |
| Queue, dedup, retention (SQLite) | `src/storage/store.ts` | `tests/store.test.ts` |
| Embeddings (`sqlite-vec`) | `src/storage/vector.ts` | `tests/vector.test.ts` |
| The LLM request (the only HTTP client) | `src/ai/litellm.ts`; `src/ai/chat.ts` only maps `Config` to it | `tests/litellm.test.ts`, `tests/chat.test.ts` |
| Model fallback order | `src/ai/chain.ts` | `tests/retry.test.ts` |
| Checks on model output (links, leaks) | `src/ai/prose.ts` | `tests/prose.test.ts` |
| Telegram sending, 429, plain-text fallback | `src/delivery/telegram.ts` | `tests/telegram.test.ts` |
| Common Markdown → Telegram dialect | `src/delivery/markdown.ts` | `tests/markdown.test.ts` |
| Pure helpers | `src/util/`: `text.ts` (clean, ids, split, `[n]` refs), `markdown.ts` (link regexes), `json.ts`, `net.ts` (SSRF), `retry.ts`, `redact.ts`, `concurrency.ts`, `env.ts` | test of the same name |
| Public contracts and exports | `src/types.ts`, `src/index.ts` (Bun), `src/core.ts` (Node) | `tests/architecture.test.ts` |

`tests/e2e.test.ts` runs the real CLI in a subprocess against local feed, LiteLLM and Telegram servers. `examples/meu-agente/` is a sample consumer. `examples/demo.ts` runs a whole cycle against a local server; `docs/demo.png` is its output, so capture it again when a log line it shows changes. `bench/` and `docs/BENCHMARK.md` hold the benchmark.

## How a cycle works

1. `ingest()`: `createFetchFeed` reads each feed (failures isolated per feed). `toRows` makes links absolute, cleans titles and sets `id = sha1(normalizeLink(link))`. The primary key deduplicates.
2. `digest()`: expires old pending items, then `selectDigestItems` picks up to `DIGEST_MAX_ITEMS` (cap per source, repeated headlines dropped).
3. The model sees numbered items without URLs and cites `[n]`. `stripUnknownLinks` removes links that are not from the items; then `linkRefs` turns `[n]` into links.
4. If the LLM fails or answers empty, the raw list is sent instead.
5. `createSend` converts to Telegram Markdown, splits and sends. Items are marked only after at least one chat received everything; if none did, it throws and they stay pending.

`items.digested`: `0` pending, `1` sent, `2` expired unsent.

## Commands

```bash
bun install --frozen-lockfile
bun test                        # no external network; one file: bun test tests/feeds.test.ts
bun run typecheck               # src, tests, bench and the demo
bun run build                   # dist/ for ./core (Node)
bun run bench                   # hot paths; run before and after any performance claim
bun run demo                    # see a change working: no token, model or internet
DB_PATH=:memory: bun run example -- --ingest   # sample agent, no credentials
```

There is no lint script. Runtime: Bun `>=1.1.0`; `./core` also runs on Node `>=20`.

## Rules

- `src/core.ts` must not reach `bun:*` or `src/storage/`: it runs on Node.
- Do not remove or rename exports of `src/index.ts` or `src/core.ts`; whatever `core.ts` exports, `index.ts` re-exports. New members of `Store`, `Config` and `AgentDeps` must be optional.
- Changing `normalizeLink`, `idFor` or `itemIds` changes stored ids, and items already sent go out again. Cover the upgrade with a test.
- Feed text is untrusted: it goes to the model as data and never decides a link.
- Errors that may carry a token or key go through `redact()` before being logged.
- Inject instead of mocking globals: `AgentDeps` (`fetchFeed`, `chat`, `send`, `store`, `now`, `log`), or the `fetch` parameter.
- Code comments, logs and README are in pt-BR; `src/util` and `src/sources/extract.ts` also have English comments. Follow the file.
- Never commit `.env`, tokens or keys.

## CI and publishing

- `validate.yml` (PRs, `main`): secret scan, install, `build`, `bun run test` and dependency audit, from `base-actions`. It does not run `typecheck`: run it yourself.
- `sast.yml`, `security.yml`, `comments-scan.yml`: Semgrep, Gitleaks and TruffleHog.
- `publish.yml` (tag `v*`): type check, test, build and `npm publish` through npm Trusted Publishing (OIDC). The tag must equal `version` in `package.json`.
- Internal actions: <!-- base-actions-main-policy -->
  - Reference by branch, never by SHA: `uses: juninmd/base-actions/<action>@main` and `uses: juninmd/base-actions/.github/workflows/<file>.yml@main`.
  - PRs whose checks do not start because of billing or spending limits are auto-merged by `auto-merge-billing-blocked.yml` in `base-actions`. The `do-not-merge` label blocks that.
