# effect-content-mapper

An Effect library for writing TypeScript content mappers, which teach `tsc` and editors to type check files they do not know.
It is not on npm yet.

**[How to use it](packages/effect-content-mapper/README.md)** is in the package's own README.

| Folder | What is in it |
| --- | --- |
| [`packages/effect-content-mapper`](packages/effect-content-mapper) | The library |
| [`examples/env-mapper`](examples/env-mapper) | A mapper that types `.env` files as Effect `Config`s |
| [`examples/env-app`](examples/env-app) | An app that uses it, type checked and bundled |
| [`examples/page-mapper`](examples/page-mapper) | A small template language that uses everything a mapper can express |
| [`apps/playground`](apps/playground) | A web page to write a mapper in, and to see what it makes of a file, word by word |
| [`alchemy.run.ts`](alchemy.run.ts), [`stacks`](stacks) | Deployment, with Alchemy |
| [`docs/effect-audit.md`](docs/effect-audit.md) | Every module of Effect, and what this repo does with it |

[AGENTS.md](AGENTS.md) says how to work on it.

## The playground

It runs in the browser alone: mappers run in a worker, and a link holds the whole project.

```sh
pnpm install
pnpm --filter playground dev
```

Alchemy puts it on Cloudflare. `pnpm run deploy` makes a copy of your own, after `pnpm alchemy profile edit --add Cloudflare`.
`.github/workflows/deploy.yml` keeps `prod` at `main` and gives every pull request a preview. It needs a Cloudflare token, which
[`stacks/github.ts`](stacks/github.ts) creates and stores in the repository. Without one it deploys nothing.
