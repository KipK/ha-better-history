# Release

Only the owner publishes. Agents prepare and check; they never tag, push, publish or run `npm publish`.

## Version locations

- `package.json` `version` is the only version string (plain `X.Y.Z`, or `X.Y.Z-rcN` / `X.Y.Z-betaN`). The lockfile root entry carries the same number (`npm version` updates both).
- `.npmrc` sets `tag-version-prefix=""`, so `npm version` creates tags without a `v`.
- No changelog file: release notes are the GitHub release text; the workflow writes a one-line default (`Release <tag>`), so the owner edits it afterwards.
- `dist/` is a build output, ignored by git; it is rebuilt by the workflow and by `prepublishOnly`.

## Channel

- Publication: npm, scoped public package `@kipk/ha-better-history` (`publishConfig.access: public`), published by `.github/workflows/release.yml` through npm trusted publishing (workflow permission `id-token: write`; no npm token secret in the workflow).
- Trigger: pushing a tag matching `*.*.*`. The job then:
  1. checks the tag against `^[0-9]+\.[0-9]+\.[0-9]+(-(rc|beta)[0-9]+)?$` and against `package.json` `version` (both must match exactly);
  2. maps the tag to an npm dist-tag: stable to `latest`, `-rcN` to `rc`, `-betaN` to `beta` (rc and beta are also GitHub pre-releases);
  3. `npm ci`, `npm run typecheck`, `npm run build` (no test step);
  4. `npm pack` (exactly one tarball expected) and a zip of `dist`, `README.md`, `package.json`;
  5. `npm publish --access public --tag <dist-tag>` (`prepublishOnly` runs the build again);
  6. creates the GitHub release with the tarball and the zip attached.
- Published files: only `dist/` (`files` in `package.json`) plus the automatic README, LICENSE and `package.json`.

## Before a release (checklist)

1. `npm test`, `npm run typecheck` and `npm run build` pass locally (the workflow does not run the tests).
2. `context/public-api.md` matches the code; every public change since the last tag is in `README.md`; the version bump follows its semver rules (below 1.0 a minor bump is what moves caret ranges of the consumers).
3. `package.json` and `package-lock.json` versions agree with the intended tag; no unrelated dependency changes.
4. The built `dist/all.d.ts` exports what `src/all.ts` lists (types used by the cards included).
5. Memory checked (`memory-maintenance.md` audit) and `python3 .agents/scripts/check_memory.py` passes.
6. The owner runs `npm version <X.Y.Z> --no-git-tag-version`, commits, creates the tag, pushes the branch and the tag.

## After the release: consumers

The cards (`a-better-history-card`, `equinox`) install the package from npm, so nothing changes for users until each card raises its dependency range and ships its own release.

1. Wait for the workflow to finish and for the version to appear on npm.
2. In each card: update the `@kipk/ha-better-history` range in `package.json` (a `^0.y.z` range does not accept a new minor), refresh the lockfile, rebuild the card, run its tests, and commit its committed bundle when that repository tracks one.
3. Mention in the release notes any consumer-visible behavior, deprecation or new event.
4. While a card links the local checkout (`npm link`), its manifest and lockfile must not be committed in that state.
