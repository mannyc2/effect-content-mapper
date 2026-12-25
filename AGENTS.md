# Working here

- `pnpm ready` is the gate: formatting, lint, types, all tests with real compilers and a real Chrome, and the package as npm
  installs it. It takes about two minutes, and CI runs the same. `CHROMIUM_PATH` names the Chrome to use.
- While you work, run less. In `packages/effect-content-mapper`, `pnpm vitest --project unit` takes ten seconds. The project
  `integration` starts compilers, and `docs` runs the examples in the documentation.
- The rules for Effect code are those of [effect-diagram](https://github.com/mannyc2/effect-diagram/blob/main/docs/patterns.md).
  The linter knows most. Read `node_modules/effect/AGENTS.md` before you write Effect code, and look for a function in Effect
  before you write one.
- A new behaviour gets a test that fails without it. A test is about one behaviour, and has the input and the whole output in
  it. `pnpm test:mutation` breaks the library in some 1,000 small ways and lists those that no test notices. It takes ten
  minutes, so CI runs it once a week, and fails below 96%.
- Compare with `expect(…).toStrictEqual(…)`. `test/setup.ts` makes it see the messages of errors, which it leaves out otherwise.
- TypeScript's side of the protocol is in `node_modules/typescript/schemas/contentmapper.schema.json`. A test holds all answers
  of the server to it.
- The README quotes the examples, and `docs/effect-audit.md` lists what the library imports from Effect. A test compares both
  with the code: change them together.
- `SourceMap` stands in for `@jridgewell/sourcemap-codec`, which must not become a dependency again. `pnpm bench` fails if ours
  is not the faster one.
- What the playground does with a project is in `runProject.ts` and has tests without a browser. `test/browser.test.ts` is for
  what only a browser has. It is slow, so add to it last.
- Release only when the owner asks. `.github/workflows/release.yml` says how.
