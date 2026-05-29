# sigmashake-voice-dictation — Threat Model

STRIDE per surface. Last fully reviewed 2026-05-27.

## Surfaces

### Local service surface

**Assets.** Local state files, IPC channels.

| STRIDE | Threat | Mitigation |
|---|---|---|
| **T** | State-file tampering | Local-only paths inside `~/.sigmashake/`; permission 0600. |
| **I** | Sensitive output leak | Logs scrub credentials at the formatter layer. |

## Cross-cutting controls

- **Audit chain.** Mutating operations append to a Merkle-chained audit log.
- **Secrets handling.** All credentials live in Cloudflare Secrets Store.
- **Dependency hygiene.** Nightly `bun audit` blocks high/critical CVEs.
- **Operator MFA.** All operator accounts MFA-required.

## Findings tracker

| # | Finding | Severity | Status |
|---|---|---|---|
| (initial threat model — no open findings as of 2026-05-27) | | | |
