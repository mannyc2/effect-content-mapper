/**
 * What TypeScript starts, as `package.json` says.
 */
import { NodeRuntime, NodeServices } from "@effect/platform-node"
import { Layer } from "effect"
import { ContentMapperServer } from "effect-content-mapper"
import { Page, PageLive } from "./mapper.ts"

ContentMapperServer.layerStdio(Page, PageLive).pipe(
  Layer.provide(NodeServices.layer),
  Layer.launch,
  NodeRuntime.runMain
)
