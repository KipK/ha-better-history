# AGENTS.md - ha-better-history

Instructions for any AI coding agent (Claude Code, Codex, Copilot, others) working in this repository. They are meant to be sufficient on their own. Deeper knowledge lives in `.agents/` (versioned, shared memory). Answer in the language the user writes in; code, comments, commit messages and `.agents/` are in English.

## What this is

ha-better-history is a TypeScript library of Lit web components, published on npm as `@kipk/ha-better-history`, that fetches Home Assistant history and renders interactive history charts. It is consumed by the `a-better-history-card` and Equinox dashboard cards (separate repositories), which import it from npm.

## Start of a session: what to read

Always read `.agents/README.md` (index) and `.agents/context/principles.md` (binding rules). Then, by task:

| Task | Read |
| --- | --- |
| Any code change | `workflows/task-lifecycle.md`, `workflows/develop.md`, `context/architecture.md`, `context/pitfalls.md` |
| Public exports, properties or events used by the cards | `context/public-api.md` |
| Bug analysis | `context/pitfalls.md`, then the `better-history-debugger` profile |
| Tests | `workflows/testing.md` |
| Release | `workflows/release.md` |
| Past choices (do not re-propose rejected ideas) | `context/decisions.md` |
| Which sub-agent to use | `workflows/delegation.md` (`better-history-*` profiles) |
| Finishing any task | `workflows/memory-maintenance.md` |

Load only what the task needs: grep and partial reads.

## Hard rules

1. **No hallucination.** Every claim rests on code, docs, observed data or a demonstrable argument; mark the rest "unverified". When a decision is not certain, stop and ask.
2. **Plan first.** A non-trivial task starts with a written plan (`.agents/templates/plan.md`) in the local task folder, validated by the user before any code. Trivial tasks get a three-line plan in the conversation. See `workflows/task-lifecycle.md`.
3. **Stable public API.** The exports, element properties and events listed in `context/public-api.md` are a contract with the consuming cards: change them compatibly, bump the version according to semver and note the impact on the consumers.
4. **Quality, no shortcuts.** Simple, readable code; English comments and docstrings that explain why. Fix root causes: no swallowed errors, special-case flags, test-only branches, duplicated logic. Think about rendering cost: no heavy work on every `hass` update that does not depend on the entities that changed, bounded history fetches, subscriptions and timers released when the element is disconnected. Details: `workflows/develop.md`.
5. **Stay in scope.** Change only what the task needs; do not fix other things unasked. Re-read every diff you produced. Always `git --no-pager`.
6. **No commits.** Never commit, push, tag or publish unless the user expressly asks. After a change, give a brief English commit message (no links, no file paths).
7. **Tests.** targeted test files first (`workflows/testing.md`). Long runs go in the background: wait for the completion notification, never poll a running job.
8. **Docs.** Documentation describes the current state only, as if never published (no "new/now/fixed/changed" wording). After a user-visible change update the README and the docs.
9. **No private context in the repository.** Code, comments, docs, tests and `.agents/` never mention plans, phases, review identifiers, personal names, credentials, URLs of private systems, real entity ids or machine-specific paths.
10. **Cost discipline.** Cheapest adequate model per sub-task, tight briefs, short reports, a fresh sub-agent per task (`workflows/delegation.md`).

## Commands

```bash
npm ci                                     # install exactly from the lockfile
npm test                                   # vitest run (node environment, no DOM)
npx vitest run tests/targets.test.ts       # one test file
npm run typecheck                          # tsc --noEmit (src/ and vite.config.ts only)
npm run build                              # vite library build + declarations into dist/
npm run dev                                # dev page with synthetic data and mock HA components
python3 .agents/scripts/check_memory.py   # memory consistency check
git --no-pager status --short ; git --no-pager diff --stat
```

## Repository map (short)

- `src/all.ts`: package entry (elements, `defineHaBetterHistory`, public types); `src/define.ts`: tag registration.
- `src/ha-better-history.ts`: the main element (about 3900 lines, grep first); `src/ui/series-picker-element.ts`: standalone `abh-series-picker`.
- `src/data/`: config resolution, history fetching and accumulation, targets, units, decimals, runtime snapshot (pure, no DOM).
- `src/render/`: chart geometry, scales, colors, downsampling, climate overlay (pure).
- `src/controllers/`: `DataController` (load sessions) and `TooltipController`; `src/ui/`: picker row, date picker wrapper, browser-history guard.
- `src/styles/chart.css.ts`: all CSS; `src/localize/localize.ts`: UI text; `src/load-ha-components.ts`: lazy HA component loaders.
- `tests/`: vitest files; `dev/`: dev page and mocks; `.github/workflows/release.yml`: tag-driven npm publication.
- Full map and "where do I change X": `.agents/context/architecture.md`.

## Two memory tiers

- **Long-term, versioned**: `.agents/context/` - the current truth about the project, shared with every developer. A fact enters it only if it passes the admission test of `workflows/memory-maintenance.md`.
- **Short-term, local, never versioned**: `.agents/local/tasks/<task-slug>/` with `plan.md`, `notes.md`, `handoff.md`. Work in progress, findings, dead ends, resumption state. Deleted when the task closes, after promoting the few durable facts.

Every task ends with the checklist of `workflows/memory-maintenance.md` and a line "memory: updated X" or "memory: nothing to update because ...".
