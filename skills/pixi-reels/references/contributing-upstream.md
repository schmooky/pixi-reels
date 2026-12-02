# Proposing a library improvement

Use this when a task hits a real gap in pixi-reels (SKILL.md, "When the library falls short").
Ask the user first: an issue or a PR is public and goes out under their account.

## 1. Feature request (always worth it)

Draft it for the user, then open it or hand it over:
https://github.com/schmooky/pixi-reels/issues/new?template=feature_request.yml

```markdown
### What problem are you trying to solve?
<the game behaviour you need, one concrete slot example, what breaks with today's API>

### Proposed solution
<the smallest API that solves it, in the library's style:
 a builder option, a ReelSet method, an event, or a phase option. Show a 5-10 line usage sketch.>

### Alternatives considered
<the workaround you shipped, and why it is fragile (private members, timers, internals)>
```

Before filing, search open issues: https://github.com/schmooky/pixi-reels/issues

## 2. Pull request

```bash
gh repo fork schmooky/pixi-reels --clone && cd pixi-reels
pnpm install
git switch -c feat/<short-name>
```

Where things live:

| Path | What |
|---|---|
| `packages/pixi-reels/src/` | the library (core, spin phases, symbols, board, cascade, pins, debug) |
| `packages/pixi-reels/tests/` | vitest unit and integration tests |
| `apps/site/src/recipes/` | live demos; add one for a new mechanic |
| `docs/adr/` | design decisions; read `007-scope.md` before proposing new scope |
| `AGENTS.md`, `CONTRIBUTING.md` | house rules, read them first |

House rules the CI enforces:

- One logical change per PR, ideally under ~300 lines.
- Named exports only, `.js` extensions in imports, only `src/index.ts` is a barrel.
- Anything that allocates implements `Disposable`; ticker callbacks go through `TickerRef`.
- Events use colon names (`spin:start`), never camelCase.
- ASCII punctuation in source, docs and commits (`scripts/check-no-fancy-unicode.mjs`).
- Out of scope by design: win math, paytables, RNG, audio decisions, bonus state machines.
  A proposal in that area should be a recipe or a game-side helper, not engine API.

Steps:

1. Write a failing test in `packages/pixi-reels/tests/` that shows the gap (`createTestReelSet`).
2. Implement the smallest change that makes it pass.
3. Add a changeset: `pnpm changeset` (`minor` for a feature, `patch` for a fix). Summary starts
   with a verb, written for library users.
4. Run, in order: `pnpm --filter pixi-reels typecheck`, `pnpm --filter pixi-reels test`, `pnpm check:lint`.
5. Optional but welcome: a recipe in `apps/site/src/recipes/` and a line in the matching docs page.
6. Commit with a Conventional Commit (`feat(spin): ...`), push, and open the PR with
   `gh pr create`. Fill the template: summary, changes, test plan, changeset. Say honestly what
   you could not verify (for example, no browser run).
7. Link the PR from the user's game code comment next to the workaround, so it can be removed
   once a release ships the change.
