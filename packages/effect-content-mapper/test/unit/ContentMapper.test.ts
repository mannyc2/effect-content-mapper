import { describe, expectTypeOf, it } from "@effect/vitest"
import { Context, Effect, type FileSystem, Layer, type Path } from "effect"
import { ContentMapper, Diagnostic, ProjectFiles, VirtualFile } from "effect-content-mapper"
import { Assert } from "effect/testing"
import { Copy, Names } from "../fixtures/mappers.ts"

const Plain = ContentMapper.make("plain", { extensions: [".plain"] })
const Dynamic = ContentMapper.make("dynamic", { extensions: [".dynamic"], dynamicConfig: true })
const transform = () => Effect.succeed(VirtualFile.ts``)

describe("make", () => {
  it("gives mappers services of their own, so that one program can run several", () => {
    const keys = ["a", "b"].flatMap((name) => {
      const { Handler, Project } = ContentMapper.make(name, { extensions: [".x"] })
      return [Handler.key, Project.key]
    })
    Assert.equals(new Set(keys).size, 4)
  })
})

describe("manifest", () => {
  it("says what the definition says, with TypeScript's defaults for the rest", () => {
    Assert.equals(ContentMapper.manifest(Plain, ["node", "server.js"]), {
      exec: ["node", "server.js"],
      extensions: [".plain"],
      compilerOptions: [],
      dynamicConfig: false,
      outputExtensions: {}
    })
    const definition = {
      extensions: [".gts", ".gjs"],
      compilerOptions: ["jsx"],
      dynamicConfig: true,
      outputExtensions: { ".gts": ".js" }
    } as const
    Assert.equals(ContentMapper.manifest(ContentMapper.make("full", definition), ["./server"]), {
      exec: ["./server"],
      ...definition
    })
  })
})

describe("tsconfigJsonSchema", () => {
  it("describes the options of the package's entries only", () => {
    const Options = ContentMapper.tsconfigJsonSchema(Copy, "@acme/copy")
    Assert.equals(Options, {
      $schema: "http://json-schema.org/draft-07/schema#",
      definitions: {},
      properties: {
        contentMappers: {
          items: {
            if: { required: ["package"], properties: { package: { const: "@acme/copy" } } },
            then: {
              properties: {
                options: {
                  type: "object",
                  properties: {
                    prefix: { type: "string" },
                    list: {
                      type: "array",
                      items: { type: "integer", minimum: Number.MIN_SAFE_INTEGER, maximum: Number.MAX_SAFE_INTEGER }
                    }
                  },
                  additionalProperties: false
                }
              }
            }
          }
        }
      }
    })
  })
})

// These never run a mapper. They fail when the package is type checked.
describe("types", () => {
  class Parser extends Context.Service<Parser, string>()("test/Parser") {}
  class Database extends Context.Service<Database, string>()("test/Database") {}

  it("ask for the services a mapper uses, and for no others", () => {
    const layer = Plain.toLayer(Effect.gen(function*() {
      yield* Effect.addFinalizer(() => Effect.void)
      yield* Parser
      return {
        project: Layer.effect(Database, Effect.as(Plain.Project, "url")),
        transform: () => Effect.scoped(Effect.andThen(Database, transform()))
      }
    }))
    expectTypeOf(layer).toEqualTypeOf<Layer.Layer<ContentMapper.Handler<"plain">, never, Parser>>()
  })

  it("offer ProjectFiles only to mappers with dynamicConfig, which need a file system", () => {
    const project = Layer.effectDiscard(Effect.flatMap(ProjectFiles.ProjectFiles, (_) => _.watch("schema.json")))
    expectTypeOf<Layer.Services<ReturnType<typeof withoutIt>>>().toEqualTypeOf<ProjectFiles.ProjectFiles>()
    expectTypeOf<Layer.Services<ReturnType<typeof withIt>>>().toEqualTypeOf<FileSystem.FileSystem | Path.Path>()
    const withoutIt = () => Plain.toLayer({ project, transform })
    const withIt = () => Dynamic.toLayer({ project, transform })
  })

  it("accept any error from a project, but only ones with a place from a transform", () => {
    Plain.toLayer({
      project: Layer.effectDiscard(Effect.fail("any error")),
      transform: () => Effect.fail(new Diagnostic.Diagnostic({ message: "", span: { start: 0, end: 0 } }))
    })
    Plain.toLayer({
      // @ts-expect-error a string has no place in the file
      transform: () => Effect.fail("oops")
    })
  })

  it("narrow options and compiler options to what the mapper declared", () => {
    type Project<M extends ContentMapper.Any> = Effect.Success<M["Project"]>
    expectTypeOf<Project<typeof Copy>["options"]>().toEqualTypeOf<{
      readonly prefix?: string
      readonly list?: ReadonlyArray<number>
    }>()
    expectTypeOf<keyof Project<typeof Copy>["compilerOptions"]>().toEqualTypeOf<"jsx" | "strict">()
    expectTypeOf<Project<typeof Names>["compilerOptions"]>().toEqualTypeOf<{}>()
    // @ts-expect-error not a compiler option
    ContentMapper.make("typo", { extensions: [".a"], compilerOptions: ["jxs"] })
    // @ts-expect-error extensions start with a dot
    ContentMapper.make("typo", { extensions: ["a"] })
  })
})
