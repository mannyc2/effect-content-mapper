import { NodeServices } from "@effect/platform-node"
import { describe, expectTypeOf, it } from "@effect/vitest"
import { Effect, FileSystem, Layer, Result } from "effect"
import { Code, ContentMapper, SourceFile, VirtualFile } from "effect-content-mapper"
import * as ContentMapperPlugin from "effect-content-mapper/ContentMapperPlugin"
import * as SourceMap from "effect-content-mapper/SourceMap"
import { Assert } from "effect/testing"
import * as Rolldown from "rolldown"
import * as Vite from "vite"
import { Copy, CopyLive, Names, NamesLive } from "../fixtures/mappers.ts"
import * as Memory from "../support/memory.ts"

/** Gives a plugin one file, like a bundler does. */
const load = (plugin: ContentMapperPlugin.Plugin, id: string, text: string) =>
  Effect.tryPromise(() =>
    plugin.transform.handler.call(
      {
        addWatchFile: () => {},
        error: (error) => {
          throw error
        }
      },
      text,
      id
    )
  )

/** The place in the original file that a piece of generated code comes from, if it has one. */
const origin = (code: string, mappings: string, text: string) => {
  const lines = code.slice(0, code.indexOf(text)).split(/\r\n|[\n\r\u2028\u2029]/)
  const segment = Result.getOrThrow(SourceMap.decode(mappings)).findLast(({ column, line }) =>
    line === lines.length - 1 && column <= lines.at(-1)!.length
  )
  return segment?.source === undefined ? "nowhere" : `${segment.originalLine}:${segment.originalColumn}`
}

/** A mapper that always returns the same file. */
const constant = (output: VirtualFile.VirtualFile, emit?: ContentMapperPlugin.Settings<ContentMapper.Any>["emit"]) => {
  const mapper = ContentMapper.make("constant", { extensions: [".constant"] })
  return ContentMapperPlugin.make(mapper, mapper.toLayer({ transform: () => Effect.succeed(output) }), { emit })
}

const names = (services: Layer.Layer<Layer.Services<typeof NamesLive>>, folder = "") =>
  ContentMapperPlugin.make(Names, Layer.provide(NamesLive, services), { configFile: `${folder}/tsconfig.json` })

describe("transform", () => {
  it("applies to the mapper's extensions only", () => {
    const mapper = ContentMapper.make("two", { extensions: [".one", ".t.two"] })
    const handler = mapper.toLayer({ transform: () => Effect.succeed(VirtualFile.ts``) })
    const { id } = ContentMapperPlugin.make(mapper, handler).transform.filter
    const files = ["a.one", "a.t.two", "a.txtwo", "a.one.js", "a.two", "one"]
    Assert.equals(files.filter((file) => id.test(file)), ["a.one", "a.t.two"])
  })

  it.effect("removes types, and points source maps at the original file", () =>
    Effect.gen(function*() {
      const mapper = ContentMapper.make("sums", { extensions: [".sums"] })
      const handler = mapper.toLayer({
        transform: (file) =>
          Effect.succeed(
            VirtualFile.ts`${
              file.matchAll(/(?<name>\w+): (?<sum>.*)/).map(({ groups: { name, sum } }) =>
                Code.make`export const ${name!}: string = ${Code.atom("[].join()", name!)} + "?" + ${sum!}\n`
              )
            }`
          )
      })
      const text = "one: 1 + 11\n  two: 2 + 22"
      const { code, map } = yield* load(ContentMapperPlugin.make(mapper, handler), "/a.sums", text)
      Assert.equals(
        code,
        `export const one = [].join() + "?" + 1 + 11;\nexport const two = [].join() + "?" + 2 + 22;\n`
      )
      Assert.equals([map.sources, map.sourcesContent], [["/a.sums"], [text]])
      const places = (parts: ReadonlyArray<string>) => parts.map((part) => origin(code, map.mappings, part))
      // The mapper added the string and everything around the names, and stands behind `[].join()` with a name.
      Assert.equals(places(["one", "[]", "join", "1 + 11", "11"]), ["0:0", "0:0", "0:0", "0:5", "0:9"])
      Assert.equals(places(["two", "2 + 22", "22"]), ["1:2", "1:7", "1:11"])
      Assert.equals(places(["export", " = ", `"?"`]), ["nowhere", "nowhere", "nowhere"])
    }))

  it.effect("points source maps at the right line, whatever the line endings are", () =>
    Effect.gen(function*() {
      const plugin = ContentMapperPlugin.make(Copy, CopyLive)
      for (const ending of ["\n", "\r\n", "\r", "\u2028", "\u2029"]) {
        const text = `export const a = 1 /* é😀${ending}é😀 */; export const b = 2${ending}export const c = 3`
        const { code, map } = yield* load(plugin, "/a.copy", text)
        const file = new SourceFile.SourceFile({ path: "/a.copy", text })
        for (const part of ["a = 1", "b = 2", "c = 3"]) {
          const { character, line } = file.positionAt(text.indexOf(part))
          Assert.equals(origin(code, map.mappings, part), `${line}:${character}`)
        }
      }
    }))

  it.effect("compiles JSX for React, or as asked", () =>
    Effect.gen(function*() {
      const view = VirtualFile.tsx`export const a = <p/>`
      Assert.includes((yield* load(constant(view), "/a", "")).code, `from "react/jsx-runtime"`)
      Assert.includes((yield* load(constant(view, { jsxImportSource: "my" }), "/a", "")).code, `from "my/jsx-runtime"`)
      // Not everything that TypeScript allows in a file without JSX is allowed in one with it.
      Assert.equals(
        (yield* load(constant(VirtualFile.ts`export const a = <1>1`), "/a", "")).code,
        "export const a = 1;\n"
      )
    }))

  it.effect("makes a module of JSON", () =>
    Effect.gen(function*() {
      const json = constant(VirtualFile.make(".json", Code.make`{ "a": [1] }`))
      Assert.equals(yield* load(json, "/a", ""), {
        code: `export default { "a": [1] }`,
        moduleType: "js",
        map: { mappings: "" }
      })
    }))

  it.effect("starts over when a file changes that the project layer read, and only then", () =>
    Effect.gen(function*() {
      const files = Layer.succeedContext(yield* Layer.build(Memory.layer({ "/names.json": "[]" })))
      const plugin = names(files)
      const error = Effect.map(Effect.flip(load(plugin, "/a.names", "ada")), ({ cause }) => cause)
      Assert.equals(yield* error, {
        message: "Unknown name ada",
        id: "/a.names",
        loc: { file: "/a.names", line: 1, column: 0 }
      })
      yield* Effect.provide(
        Effect.flatMap(FileSystem.FileSystem, (_) => _.writeFileString("/names.json", `["ada"]`)),
        files
      )
      yield* Effect.promise(() => plugin.watchChange("/other.json"))
      Assert.propertyEquals(yield* error, "message", "Unknown name ada")
      // As Windows writes it.
      yield* Effect.promise(() => plugin.watchChange("\\names.json"))
      Assert.includes((yield* load(plugin, "/a.names", "ada")).code, "ada")
    }))
})

/** Bundles files that only exist in memory, starting with `main.ts`. */
const bundle = (files: { readonly [name: string]: string }, plugin: ContentMapperPlugin.Plugin) =>
  Effect.tryPromise(async () => {
    const bundle = await Rolldown.rolldown({
      input: "./main.ts",
      plugins: [
        {
          name: "memory",
          resolveId: (id) => id.startsWith("./") ? id.slice(1) : null,
          load: (id) => files[id.slice(1)]
        },
        plugin
      ],
      external: /^[^./]/,
      logLevel: "silent"
    })
    try {
      const { output: [{ code, map }] } = await bundle.generate({ sourcemap: true })
      return { code, map: map!, watched: await bundle.watchFiles }
    } finally {
      await bundle.close()
    }
  })

describe("in Rolldown", () => {
  it.effect("runs what the compiler checked", () =>
    Effect.gen(function*() {
      const files = { "main.ts": `export * from "./a.names"`, "a.names": " ada" }
      const { code, map, watched } = yield* bundle(files, names(Memory.layer({ "/names.json": `["ada"]` })))
      const module = yield* Effect.promise(() => import(`data:text/javascript,${encodeURIComponent(code)}`))
      Assert.equals(module.ada, "ada")
      Assert.equals(origin(code, map.mappings, "ada"), "0:1")
      // A change to a file the project layer read starts a new build.
      Assert.contains(watched, "/names.json")
    }))

  it.effect("fails the build at the place of a problem", () =>
    Effect.gen(function*() {
      const files = { "main.ts": `import "./a.names"`, "a.names": "ada\n  nobody" }
      const error = yield* Effect.flip(bundle(files, names(Memory.layer({ "/names.json": `["ada"]` }))))
      // Bundlers count lines from one and columns from zero.
      Assert.includes(
        String(error.cause),
        "[plugin content-mapper:names] /a.names:2:2\nRolldownError: Unknown name nobody\n"
      )
    }))

  it.effect("fails the build for wrong options", () =>
    Effect.gen(function*() {
      const plugin = ContentMapperPlugin.make(Copy, CopyLive, { options: { list: ["x" as unknown as number] } })
      const error = yield* Effect.flip(bundle({ "main.ts": `import "./a.copy"`, "a.copy": "" }, plugin))
      Assert.includes(String(error.cause), "options.list.0: Expected number")
    }))
})

describe("in Vite", () => {
  it.live("serves files, and follows what the project layer read", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const folder = yield* Effect.flatMap(fs.makeTempDirectoryScoped(), fs.realPath)
      yield* fs.writeFileString(`${folder}/a.names`, "ada")
      yield* fs.writeFileString(`${folder}/b.copy`, "export const b: number = 1")
      yield* fs.writeFileString(`${folder}/names.json`, "[]")
      const server = yield* Effect.acquireRelease(
        Effect.promise(() =>
          Vite.createServer({
            root: folder,
            configFile: false,
            logLevel: "silent",
            server: { middlewareMode: true, ws: false },
            plugins: [names(NodeServices.layer, folder), ContentMapperPlugin.make(Copy, CopyLive)]
          })
        ),
        (server) => Effect.promise(() => server.close())
      )
      const load = (id: string) => Effect.tryPromise(() => server.ssrLoadModule(id))
      Assert.equals((yield* load("/b.copy"))["b"], 1)
      Assert.includes(String((yield* Effect.flip(load("/a.names"))).cause), "Unknown name ada")

      yield* fs.writeFileString(`${folder}/names.json`, `["ada"]`)
      const module = yield* load("/a.names").pipe(Effect.eventually, Effect.timeout("5 seconds"))
      Assert.equals(module["ada"], "ada")
    }).pipe(Effect.provide(NodeServices.layer)))
})

it("fits the bundlers' plugin types, and wants a layer that needs nothing", () => {
  expectTypeOf<ContentMapperPlugin.Plugin>().toExtend<Rolldown.Plugin>()
  expectTypeOf<ContentMapperPlugin.Plugin>().toExtend<Vite.Plugin>()
  // @ts-expect-error @effect-diagnostics-next-line *:off -- a mapper with dynamicConfig needs a file system
  ContentMapperPlugin.make(Names, NamesLive)
})
