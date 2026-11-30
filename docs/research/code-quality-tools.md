## The first decision: a tier model

Make this the first grilling ticket on the map, and record the result as an ADR. Each tool then goes into one tier. This is a proposal, and the choice is yours:

| Tier        | When it runs          | Fails the build? | Possible candidates       |
| ----------- | --------------------- | ---------------- | ------------------------- |
| `cgs check` | every edit, local     | yes              | dependency-cruiser        |
| PR gate     | pre-push + CI on PRs  | yes              | cargo-vet                 |
| Scheduled   | nightly CI            | after a baseline | Stryker, cargo-mutants    |
| Report-only | when you ask, or CI   | no               | CRAP score, cargo-modules |
| SaaS        | the vendor's PR check | your choice      | CodeScene                 |

## Items that are not check tools

Keep these off the tool map, or give them their own path:

- **`Create/Update CODING_STANDARDS.md`**: `/code-review` checks code against the repo's documented coding standards. Write this file early, because it is the "judgement" half of the gates.
- **`Clean tests`**: the project has a `test-cleanup` skill for this work.
- **`Effects https://effect.website`**: Effect is a library, not a check tool. It changes the architecture, so it needs its own grill.
- **Dependency Cruiser**: first, decide the module boundaries with `/codebase-design`. The linked `setup-ts-deep-modules` skill is in `in-progress/` and is not in your list of skills you can invoke.
- **Fallow, cargo-fallow, Attentry, Anti-slop**: I have not read these tools' docs. Give each one a `wayfinder:research` ticket.

## The flow

1. Run `/wayfinder`. Destination: "a spec for the tiered quality-gate surface, with each tool adopted or rejected."
2. Research tickets (one per unknown tool) find run time, false-positive rate, Bun/Vite+ fit and pin options.
3. When the map is clear, run `/to-spec`, then `/to-tickets`, one ticket per tool or tier.
4. Run `/implement` per ticket, or `/implement-spec` for the whole spec.
5. After each build, run `/retro`, which turns repeated mistakes into new checks. This loop is what a software factory needs.

The untracked `docs/research/Factory-Observability-Tools.md` is a related subject. I recommend that you keep it out of this map's scope.
