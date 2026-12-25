# effect-content-mapper

An Effect library for writing TypeScript content mappers, which teach `tsc` and editors to type check files they do not know. It is not on npm yet.

**[How to use it](packages/effect-content-mapper/README.md)** is in the package's own README.

| Folder | What is in it |
| --- | --- |
| [`packages/effect-content-mapper`](packages/effect-content-mapper) | The library |
| [`examples/env-mapper`](examples/env-mapper) | A mapper that types `.env` files as Effect `Config`s |
| [`examples/env-app`](examples/env-app) | An app that uses it, type checked and bundled |
| [`apps/playground`](apps/playground) | The same mapper in a web page, written with Effect UI |
| [`alchemy.run.ts`](alchemy.run.ts), [`stacks`](stacks) | Deployment, with Alchemy |
| [`AUDIT.md`](AUDIT.md), [`audit`](audit) | Every public export of Effect, and what this repo does with it |

## Working on it

Needs Node 22.18 or later, and pnpm.

```sh
pnpm install
pnpm format
pnpm check         # formatting, types and Effect's lint rules
pnpm test
pnpm audit:check   # decisions about Effect's API still match the code
```

In `packages/effect-content-mapper`, `pnpm test:unit` leaves out the tests that start compilers and takes a few seconds. `pnpm test:mutation` breaks the code in some 1,000 small ways, one at a time, and lists the ones no test notices. It takes about a quarter of an hour, and fails when that is more than 5%. `pnpm bench` fails when `SourceMap` is not faster than `@jridgewell/sourcemap-codec`.

After an upgrade of Effect, `pnpm audit:check` lists new modules that have no decision yet. Add them to `audit/decisions.ts` and run `pnpm audit:write`.

## Deploying the playground

It is a static page: the mapper runs in the browser. Alchemy puts it on Cloudflare.

```sh
pnpm --filter playground dev   # without Cloudflare
pnpm run deploy                # a copy of your own, after `pnpm alchemy profile edit --add Cloudflare`
```

`.github/workflows/deploy.yml` keeps `prod` at `main` and gives every pull request a preview. It needs a Cloudflare token, which [`stacks/github.ts`](stacks/github.ts) creates and stores in the repository. Without one it deploys nothing.

## Before the first release

- Choose a license.
- `pnpm build`, then publish from `packages/effect-content-mapper` with pnpm, which switches the exports to `dist`.
