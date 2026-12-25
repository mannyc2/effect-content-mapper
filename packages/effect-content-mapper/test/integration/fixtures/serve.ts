/**
 * Starts the mapper that a module exports, as `exec` in a package.json would: `node serve.ts file:///…/slow.ts`.
 */
import { NodeRuntime, NodeServices } from "@effect/platform-node"
import type * as ContentMapper from "effect-content-mapper/ContentMapper"
import * as ContentMapperServer from "effect-content-mapper/ContentMapperServer"
import type * as FileSystem from "effect/FileSystem"
import * as Layer from "effect/Layer"
import type * as Path from "effect/Path"

const { layer, mapper }: {
  readonly mapper: ContentMapper.Any
  readonly layer: Layer.Layer<ContentMapper.Handler<string>, never, FileSystem.FileSystem | Path.Path>
} = await import(process.argv[2] ?? "")

ContentMapperServer.layerStdio(mapper, layer).pipe(
  Layer.provide(NodeServices.layer),
  Layer.launch,
  NodeRuntime.runMain
)
