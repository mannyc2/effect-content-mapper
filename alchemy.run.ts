/**
 * What this repo deploys: the playground, on Cloudflare.
 *
 * - `pnpm run deploy` makes a copy for yourself, on the stage `live_<your user name>`
 * - `.github/workflows/deploy.yml` keeps the stage `prod` at `main` and gives every pull request a copy
 */
import * as Cloudflare from "@alchemy.run/cloudflare"
import * as GitHub from "@alchemy.run/github"
import * as Alchemy from "alchemy"
import * as Output from "alchemy/Output"
import { Effect, Layer } from "effect"

const Playground = Cloudflare.Website.EffectUI("Playground", { rootDir: "apps/playground" })

export default Alchemy.Stack(
  "effect-content-mapper",
  {
    providers: Layer.mergeAll(Cloudflare.providers(), GitHub.providers()),
    state: Cloudflare.state()
  },
  Effect.gen(function*() {
    const playground = yield* Playground
    const github = yield* GitHub.GitHubEnv

    if (github?.pr !== undefined) {
      yield* GitHub.Comment("Preview", {
        owner: github.owner,
        repository: github.repository,
        issueNumber: github.pr,
        body: Output.interpolate`Try this change in the playground: ${playground.url}`
      })
    }

    return { playground: playground.url }
  })
)
