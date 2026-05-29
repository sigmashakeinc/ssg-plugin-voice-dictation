# ADR 0001 — Platform & runtime choice

**Status.** Accepted (2026-05-27)
**Authors.** super@sigmashake.com

## Context

sigmashake-voice-dictation is a SigmaShake monorepo service. We needed to pick a runtime
that matches the service's role in the stack — edge HTTP API vs. local
operator tool vs. background BEAM cluster — without proliferating
incompatible deployment targets.

## Decision

Run sigmashake-voice-dictation on **Bun / TypeScript**.

- Bun runtime (TypeScript native).
- GTS (Google TypeScript Style) for lint + format.
- Direct execution of source — no bundling required for local services.


## Alternatives considered

1. **Cloudflare Workers.** Considered for the public HTTP edge; rejected
   because sigmashake-voice-dictation doesn't need to live at the network edge.
2. **Standalone container image.** More portable but adds operational
   surface area for a service of this size.


## Consequences

- The service ships in-band with the operator/desktop installer.
- Updates ride the standard `@sigmashake/ssg` release cadence.


## Revisit

The platform choice is revisited when:

- The service grows past 10× its current request rate.
- A platform-specific dependency goes EOL.
- A customer's data-residency / compliance requirement forces a move.
