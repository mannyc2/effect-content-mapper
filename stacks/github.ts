/**
 * What GitHub Actions needs from the repository: a Cloudflare account and a token to deploy with, and an environment to
 * release from.
 *
 * Run it once from your own machine, with credentials that may create tokens:
 *
 * ```sh
 * alchemy profile create admin
 * GITHUB_REPOSITORY=you/effect-content-mapper alchemy deploy --config stacks/github.ts --profile admin
 * ```
 */
import * as Cloudflare from "@alchemy.run/cloudflare"
import * as GitHub from "@alchemy.run/github"
import * as Alchemy from "alchemy"
import { Config, Effect, Layer, Schema } from "effect"

const Repository = Schema.TemplateLiteralParser([Schema.NonEmptyString, "/", Schema.NonEmptyString])

export default Alchemy.Stack(
  "effect-content-mapper-github",
  {
    providers: Layer.mergeAll(Cloudflare.providers(), GitHub.providers()),
    state: Cloudflare.state()
  },
  Effect.gen(function*() {
    const [owner, , repository] = yield* Config.schema(Repository, "GITHUB_REPOSITORY")
    const { accountId } = yield* yield* Cloudflare.CloudflareEnvironment

    const token = yield* Cloudflare.ApiToken.AccountApiToken("DeployToken", {
      accountId,
      policies: [{
        effect: "allow",
        // The last one is for `Cloudflare.state()`, which keeps its own key in the Secrets Store.
        permissionGroups: ["Workers Scripts Write", "Account Settings Write", "Secrets Store Write"],
        resources: { [`com.cloudflare.api.account.${accountId}`]: "*" }
      }]
    })

    yield* GitHub.Secret("ApiToken", { owner, repository, name: "CLOUDFLARE_API_TOKEN", value: token.value })
    yield* GitHub.Variable("AccountId", { owner, repository, name: "CLOUDFLARE_ACCOUNT_ID", value: accountId })

    yield* GitHub.Environment("npm", {
      owner,
      repository,
      name: "npm",
      deploymentBranchPolicy: { customBranchPolicies: ["main"] }
    })
  })
)
