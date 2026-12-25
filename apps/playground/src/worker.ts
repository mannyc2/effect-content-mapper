/**
 * What `Runner` starts in a worker.
 */
import { BrowserWorkerRunner } from "@effect/platform-browser"
import { Effect, Layer } from "effect"
import { RpcServer } from "effect/rpc"
import { Rpcs } from "./Runner.ts"
import { runProject } from "./runProject.ts"

RpcServer.layer(Rpcs).pipe(
  Layer.provide(Rpcs.toLayer({ run: runProject })),
  Layer.provide(RpcServer.layerProtocolWorkerRunner),
  Layer.provide(BrowserWorkerRunner.layer),
  Layer.launch,
  Effect.runFork
)
