/** Starts a test mapper: `node server.ts <name>`. */
import { NodeRuntime, NodeServices } from "@effect/platform-node"
import { Layer } from "effect"
import * as ContentMapperDevTools from "effect-content-mapper/ContentMapperDevTools"
import { servers } from "./mappers.ts"

servers[process.argv[2] as keyof typeof servers].layer.pipe(
  Layer.provide([NodeServices.layer, ContentMapperDevTools.layer]),
  Layer.launch,
  NodeRuntime.runMain
)
