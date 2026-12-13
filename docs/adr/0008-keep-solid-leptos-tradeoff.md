# Solid for the front-end; Full-Rust (Leptos / Topcoat) as a trade-off study

Origin: #17. Solid 2: #360.

A full-Rust front-end, Leptos or Topcoat, would put one language across the
stack. The question is whether to switch now.

## Decision

Keep Solid and TypeScript for the front-end. The front-end uses the official
Solid full-stack setup: Solid 2 with `@solidjs/vite-plugin` in start mode. Grow
the Rust back-end behind it. The full-Rust path stays open as a study, not as a
plan.

## Reasons

- This project is a Solid production reference. A front-end rewrite discards
  that purpose.
- Solid 2 retires SolidStart. SolidStart 2 runs only on Solid 1. So the
  reference follows the official start mode.
- The mono-repo and the back-end work pay off with either front-end. So this
  decision closes no door.
- The rewrite cost dominates, whichever Rust UI layer is chosen.

## Considered and rejected

- **Stay on SolidStart 2 and Solid 1.** Rejected: the reference would stay on a
  line that upstream retired.
- **Leptos (full-Rust SSR/CSR).** It gives one language, shared domain types
  with no ts-rs seam, and signals close to Solid's model. It discards the Solid
  reference, narrows the ecosystem, and drops the Vite+/Bun/TypeScript tooling.
  `backend/planning/leptos_axum_integration.md` holds earlier notes for a later
  spike.
- **Topcoat.** Not studied in depth. The rewrite cost decides the question for
  any Rust UI layer.

## When to revisit

Reopen this decision if the Solid reference goal ends. Reopen it also if one
language across the stack becomes more important than the TypeScript tooling.
A Leptos front-end would replace the ts-rs contract
([ADR-0010](0010-monorepo-structure.md), [ADR-0027](0027-backend-integers-cross-seam-as-number.md)).
