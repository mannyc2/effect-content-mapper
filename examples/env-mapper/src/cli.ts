/**
 * Commands for whoever works on the mapper, such as `node src/cli.ts transform ../env-app/src/app.env`.
 */
import { NodeRuntime, NodeServices } from "@effect/platform-node"
import { Effect } from "effect"
import * as ContentMapperCli from "effect-content-mapper/ContentMapperCli"
import { Command } from "effect/cli"
import { Env, EnvLive } from "./mapper.ts"

ContentMapperCli.make(Env, EnvLive, ["node", "src/server.ts"]).pipe(
  Command.run({ version: "0.1.0" }),
  Effect.provide(NodeServices.layer),
  NodeRuntime.runMain
)
