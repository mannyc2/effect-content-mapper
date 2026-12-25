/**
 * What TypeScript says about a mapper while someone writes it. The type check of this repository runs these tests.
 */
import { describe, expectTypeOf, it } from "@effect/vitest"
import * as ContentMapper from "effect-content-mapper/ContentMapper"
import * as Diagnostic from "effect-content-mapper/Diagnostic"
import * as ProjectFiles from "effect-content-mapper/ProjectFiles"
import * as Span from "effect-content-mapper/Span"
import * as VirtualFile from "effect-content-mapper/VirtualFile"
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import type * as FileSystem from "effect/FileSystem"
import * as Layer from "effect/Layer"
import type * as Path from "effect/Path"
import * as Schema from "effect/Schema"

class Database extends Context.Service<Database, string>()("test/Database") {}
class Parser extends Context.Service<Parser, string>()("test/Parser") {}

const Static = ContentMapper.make("static", { extensions: [".static"] })
const Dynamic = ContentMapper.make("dynamic", { extensions: [".dynamic"], dynamicConfig: true })
const nothing = Effect.succeed(VirtualFile.ts``)

describe("the layer of a mapper", () => {
  it("needs nothing if the mapper needs nothing", () => {
    const layer = Static.toLayer({ transform: () => nothing })
    expectTypeOf(layer).toEqualTypeOf<Layer.Layer<ContentMapper.Handler<"static">>>()
  })

  it("needs the services that the transform uses", () => {
    const layer = Static.toLayer({ transform: () => Effect.andThen(Parser, nothing) })
    expectTypeOf<Layer.Services<typeof layer>>().toEqualTypeOf<Parser>()
  })

  it("does not need what its project provides", () => {
    const layer = Static.toLayer({
      project: Layer.effect(Database, Effect.as(Parser, "url")),
      transform: () => Effect.andThen(Database, nothing)
    })
    expectTypeOf<Layer.Services<typeof layer>>().toEqualTypeOf<Parser>()
  })

  it("does not need the project itself, or a scope", () => {
    const layer = Static.toLayer({
      project: Layer.effectDiscard(Effect.andThen(Static.Project, Effect.addFinalizer(() => Effect.void))),
      transform: () => Effect.andThen(Static.Project, Effect.andThen(Effect.scope, nothing))
    })
    expectTypeOf<Layer.Services<typeof layer>>().toEqualTypeOf<never>()
  })

  it("fails like the effect that builds it", () => {
    const layer = Static.toLayer(Effect.fail("no license"))
    expectTypeOf<Layer.Error<typeof layer>>().toEqualTypeOf<string>()
  })

  it("needs a file system if the mapper has dynamicConfig", () => {
    const layer = Dynamic.toLayer({ transform: () => nothing })
    expectTypeOf<Layer.Services<typeof layer>>().toEqualTypeOf<FileSystem.FileSystem | Path.Path>()
  })
})

describe("ProjectFiles", () => {
  const project = Layer.effectDiscard(Effect.flatMap(ProjectFiles.ProjectFiles, (files) => files.watch("schema.json")))

  it("is there for a mapper with dynamicConfig", () => {
    const layer = Dynamic.toLayer({ project, transform: () => nothing })
    expectTypeOf<Layer.Services<typeof layer>>().toEqualTypeOf<FileSystem.FileSystem | Path.Path>()
  })

  it("is missing for any other", () => {
    const layer = Static.toLayer({ project, transform: () => nothing })
    expectTypeOf<Layer.Services<typeof layer>>().toEqualTypeOf<ProjectFiles.ProjectFiles>()
  })
})

describe("a transform", () => {
  it("can fail with a diagnostic, or with several", () => {
    Static.toLayer({ transform: () => Effect.fail(Diagnostic.make("one", Span.at(0))) })
    Static.toLayer({ transform: () => Effect.fail([Diagnostic.make("one", Span.at(0))]) })
  })

  it("cannot fail with anything that has no place in the file", () => {
    // @ts-expect-error -- a string has none
    // oxlint-disable-next-line effecttsgo/missing-effect-error -- the same error, which this test expects
    Static.toLayer({ transform: () => Effect.fail("oops") })
  })
})

describe("the project of a mapper", () => {
  const Full = ContentMapper.make("full", {
    extensions: [".full"],
    options: Schema.Struct({ prefix: Schema.String, size: Schema.optionalKey(Schema.FiniteFromString) }),
    compilerOptions: ["jsx", "strict"]
  })

  it("has the options as decoded", () => {
    expectTypeOf<Effect.Success<typeof Full.Project>["options"]>().toEqualTypeOf<{
      readonly prefix: string
      readonly size?: number
    }>()
  })

  it("has the compiler options that the mapper declared", () => {
    expectTypeOf<keyof Effect.Success<typeof Full.Project>["compilerOptions"]>().toEqualTypeOf<"jsx" | "strict">()
  })

  it("has no compiler options if the mapper declared none", () => {
    expectTypeOf<keyof Effect.Success<typeof Static.Project>["compilerOptions"]>().toEqualTypeOf<never>()
  })
})

describe("a definition", () => {
  it("cannot name a compiler option that does not exist", () => {
    // @ts-expect-error -- it is called jsx
    ContentMapper.make("typo", { extensions: [".typo"], compilerOptions: ["jxs"] })
  })

  it("cannot have an extension without a dot", () => {
    // @ts-expect-error -- it is .typo
    ContentMapper.make("typo", { extensions: ["typo"] })
  })

  it("cannot be without an extension", () => {
    // @ts-expect-error -- there is none
    ContentMapper.make("typo", { extensions: [] })
  })
})
