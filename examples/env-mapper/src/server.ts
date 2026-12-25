/**
 * What TypeScript starts, as `package.json` says.
 */
import { NodeRuntime, NodeServices } from "@effect/platform-node"
import { Layer } from "effect"
import { ContentMapperServer } from "effect-content-mapper"
import { Env, EnvLive } from "./mapper.ts"

ContentMapperServer.layerStdio(Env, EnvLive).pipe(
  Layer.provide(NodeServices.layer),
  Layer.launch,
  NodeRuntime.runMain
)
