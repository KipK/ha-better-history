# Principles (binding)

Rules stated by the maintainers. An agent that finds a task conflicting with one of them stops and asks. The user may waive a rule for one task; it applies again once that task is done.

## Architecture

- **Stable public API.** The exports, element properties and events listed in `context/public-api.md` are a contract with the consuming cards: change them compatibly, bump the version according to semver and note the impact on the consumers.
- **Pure data and render layers.** `src/data/` and `src/render/` compute from inputs and never touch the DOM; the element wires them and owns interaction state. New logic goes into a pure module first.
- **Presentation never refetches.** History is loaded per source id and value type (`sourceSetLoadSignature`); labels, colors, units, decimals, groups and line modes only invalidate render caches. Additions fetch only missing coverage, removals are local.
- **Importing the package registers nothing but `abh-series-picker`.** Consumers register `<ha-better-history>` under their own tag with `defineHaBetterHistory(tagName)`.
- **Home Assistant is a host, not a dependency we bundle.** HA components load lazily with a fallback (`src/load-ha-components.ts`); `lit` and `@kipk/load-ha-components` stay external in the library build.
- **One mechanism per job.** Reuse the existing module or helper instead of a parallel path doing the same thing.

## Code quality

- Simple, readable code that a non-specialist can follow. Clear names, small functions, early returns.
- English comments and docstrings on public functions, classes and components; they explain intent and constraints, not history.
- Elegant solutions only: fix the root cause; no shortcut taken because it is easier (swallowed errors, special-case flags, test-only branches, copy-paste, sleeps to dodge races).
- Think about rendering cost: no heavy work on every `hass` update that does not depend on the entities that changed, bounded history fetches, subscriptions and timers released when the element is disconnected.
- Types on new code; named constants, no magic numbers.

## Process

- Plan before coding; the user validates the plan of a non-trivial task (`workflows/task-lifecycle.md`).
- Proceed step by step; validate each step before the next.
- Change only what the task requires; re-read the diff after each edit.
- No commit, push, tag or publish without an express request.
- Evidence before claims: say what was verified and how; mark the rest "unverified".
- Token economy: grep and partial reads, the cheapest adequate sub-agent, concise answers.

## Documentation

- Docs describe the current state only, as if never published; only release notes list changes.
- A user-visible change updates the README and the docs in the same change set.

## Repository hygiene

- Nothing private or install-specific in versioned files: no plan or review references, people names, credentials, private URLs, real entity ids, absolute or machine paths.
- Commit messages are brief, informative, in English, without links or file paths.
