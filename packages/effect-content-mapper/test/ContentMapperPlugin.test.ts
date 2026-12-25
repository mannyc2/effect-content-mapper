/**
 * Mapped files in Rolldown and Vite.
 */
import { NodeServices } from "@effect/platform-node"
import { describe, expect, expectTypeOf, layer } from "@effect/vitest"
import * as Code from "effect-content-mapper/Code"
import * as ContentMapper from "effect-content-mapper/ContentMapper"
import * as ContentMapperPlugin from "effect-content-mapper/ContentMapperPlugin"
import * as Diagnostic from "effect-content-mapper/Diagnostic"
import * as Span from "effect-content-mapper/Span"
import * as VirtualFile from "effect-content-mapper/VirtualFile"
import * as Array from "effect/Array"
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import * as Path from "effect/Path"
import * as Schema from "effect/Schema"
import * as String from "effect/String"
import { SourceMap } from "node:module"
import * as Rolldown from "rolldown"
import type * as Vite from "vite"

class Title extends Context.Service<Title, string>()("test/Title") {}

const Page = ContentMapper.make("page", {
  extensions: [".page"],
  options: Schema.Struct({ size: Schema.optionalKey(Schema.Int) })
})

/** A plugin for a mapper that generates the same code for every file. */
const constant = (output: VirtualFile.VirtualFile, settings?: ContentMapperPlugin.Settings<typeof Page>) =>
  ContentMapperPlugin.make(Page, Page.toLayer({ transform: () => Effect.succeed(output) }), settings)

/** A plugin for a mapper whose files are TypeScript already. */
const copy = ContentMapperPlugin.make(
  Page,
  Page.toLayer({ transform: (file) => Effect.succeed(VirtualFile.ts`${Span.make(0, file.text.length)}`) })
)

/** Gives a file to a plugin, as a bundler does. */
const load = (plugin: ContentMapperPlugin.Plugin, text: string) =>
  Effect.suspend(() => {
    let failure: ContentMapperPlugin.BuildError | undefined
    const context: ContentMapperPlugin.PluginContext = {
      addWatchFile: () => {},
      error: (error) => {
        failure = error
        // oxlint-disable-next-line effect/noThrowStatement -- how a bundler stops a plugin
        throw error
      }
    }
    return Effect.tryPromise({
      try: () => plugin.transform.handler.call(context, text, "/a.page"),
      catch: () => failure ?? { message: "The plugin failed without an error for the bundler" }
    })
  })

/** Where a debugger finds a piece of JavaScript in the original file. */
const originalPlace = Effect.fnUntraced(function*(plugin: ContentMapperPlugin.Plugin, text: string, piece: string) {
  const { code, map } = yield* load(plugin, text)
  const before = String.split(
    String.slice(code, 0, Option.getOrThrow(String.indexOf(code, piece))),
    /\r\n|[\n\r\u2028\u2029]/
  )
  const { sources = [], sourcesContent = [], ...rest } = map
  const sourceMap = new SourceMap({ version: 3, file: "", names: [], sourceRoot: "", sources, sourcesContent, ...rest })
  const entry = sourceMap.findEntry(before.length - 1, Array.lastNonEmpty(before).length)
  return "originalLine" in entry && entry.originalLine !== undefined
    ? `${entry.originalSource} ${entry.originalLine}:${entry.originalColumn}`
    : "nowhere"
})

/** A plugin whose project layer reads a title from a file, which every mapped file exports. */
const makeTitled = Effect.gen(function*() {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const file = path.join(yield* Effect.flatMap(fs.makeTempDirectoryScoped(), fs.realPath), "title.txt")
  yield* fs.writeFileString(file, "one")

  const Titled = ContentMapper.make("titled", { extensions: [".page"], dynamicConfig: true })
  const events: Array<string> = []
  const handler = Titled.toLayer({
    project: Layer.effect(
      Title,
      Effect.gen(function*() {
        yield* Effect.addFinalizer(() => Effect.sync(() => events.push("stop")))
        events.push("start")
        return yield* Effect.flatMap(FileSystem.FileSystem, (watched) => watched.readFileString(file))
      })
    ),
    transform: () => Effect.map(Title, (title) => VirtualFile.ts`export default "${title}"`)
  })
  return { events, file, fs, plugin: ContentMapperPlugin.make(Titled, Layer.provide(handler, NodeServices.layer)) }
})

/** Bundles a file that exports everything from `a.page`. */
const bundle = Effect.fnUntraced(function*(plugin: ContentMapperPlugin.Plugin, text: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const folder = yield* fs.makeTempDirectoryScoped()
  const input = path.join(folder, "main.js")
  yield* fs.writeFileString(input, `export * from "./a.page"\nexport { default } from "./a.page"`)
  yield* fs.writeFileString(path.join(folder, "a.page"), text)
  const build = yield* Effect.acquireRelease(
    Effect.promise(() => Rolldown.rolldown({ input, plugins: [plugin], logLevel: "silent" })),
    (opened) => Effect.promise(() => opened.close())
  )
  const { output: [{ code }] } = yield* Effect.tryPromise({
    try: () => build.generate(),
    catch: (error) => error instanceof Error ? error.toString() : "not an error"
  })
  return { code, watchFiles: yield* Effect.promise(() => build.watchFiles) }
})

layer(NodeServices.layer)((it) => {
  describe("a mapped file", () => {
    it.effect("becomes JavaScript", () =>
      Effect.gen(function*() {
        const { code } = yield* load(copy, "export const answer: number = 6 * 7")
        expect(code).toBe("export const answer = 6 * 7;\n")
      }))

    it.effect("keeps text that looks like a comment about a source map", () =>
      Effect.gen(function*() {
        const { code } = yield* load(copy, `export const comment = "//# sourceMappingURL=a.js"`)
        expect(code).toBe(`export const comment = "//# sourceMappingURL=a.js";\n`)
      }))

    it.effect("may have JSX, which is for React", () =>
      Effect.gen(function*() {
        const { code } = yield* load(constant(VirtualFile.tsx`export const view = <p/>`), "")
        expect(code).toContain(`from "react/jsx-runtime"`)
      }))

    it.effect("may have JSX for something else, as the settings say", () =>
      Effect.gen(function*() {
        const settings = { emit: { jsxImportSource: "preact" } }
        const { code } = yield* load(constant(VirtualFile.tsx`export const view = <p/>`, settings), "")
        expect(code).toContain(`from "preact/jsx-runtime"`)
      }))

    it.effect("has no JSX if it is not tsx, because some TypeScript would mean something else", () =>
      Effect.gen(function*() {
        const { code } = yield* load(constant(VirtualFile.ts`export const answer = <number>42`), "")
        expect(code).toBe("export const answer = 42;\n")
      }))

    it.effect("may be JSON", () =>
      Effect.gen(function*() {
        const json = constant(VirtualFile.make(".json", Code.make`{ "answer": 42 }`))
        expect(yield* load(json, "")).toStrictEqual({
          code: `export default { "answer": 42 }`,
          moduleType: "js",
          map: { mappings: "" }
        })
      }))

    it("is one with an extension of the mapper", () => {
      const Two = ContentMapper.make("two", { extensions: [".one", ".t.two"] })
      const plugin = ContentMapperPlugin.make(Two, Two.toLayer({ transform: () => Effect.succeed(VirtualFile.ts``) }))
      const files = ["/a.one", "/a.t.two", "/a.two", "/a.txtwo", "/a.one.js"]
      expect(Array.filter(files, (file) => plugin.transform.filter.id.test(file))).toStrictEqual([
        "/a.one",
        "/a.t.two"
      ])
    })
  })

  describe("a source map", () => {
    it.effect("leads to the original of a copy, character by character", () =>
      Effect.gen(function*() {
        const text = "\n  export const answer = first\n  const first = 1, second = 2"
        expect(yield* originalPlace(copy, text, "answer =")).toBe("/a.page 1:15")
        expect(yield* originalPlace(copy, text, "first;")).toBe("/a.page 1:24")
        expect(yield* originalPlace(copy, text, "second = 2")).toBe("/a.page 2:19")
      }))

    it.effect("leads to the start of the original for a name", () =>
      Effect.gen(function*() {
        const plugin = constant(VirtualFile.ts`export const ${Code.alias("userId", Span.make(2, 9))} = 1`)
        expect(yield* originalPlace(plugin, "- user-id", "userId")).toBe("/a.page 0:2")
      }))

    it.effect("leads nowhere from code that the mapper made up", () =>
      Effect.gen(function*() {
        const plugin = constant(VirtualFile.ts`export const ${Span.make(0, 4)} = String(1)`)
        expect(yield* originalPlace(plugin, "name", "export")).toBe("nowhere")
        expect(yield* originalPlace(plugin, "name", "String(1)")).toBe("nowhere")
      }))

    it.effect.each<[string, string]>([
      ["\n", "1:3"],
      ["\r\n", "1:3"],
      ["\r", "1:3"],
      // These end a line in JavaScript, but not in an editor.
      ["\u2028", "0:6"],
      ["\u2029", "0:6"]
    ])("counts lines after %j as an editor does", ([ending, place]) =>
      Effect.gen(function*() {
        expect(yield* originalPlace(copy, `/*${ending}*/ main()`, "main")).toBe(`/a.page ${place}`)
      }))

    it.effect("has the original file in it", () =>
      Effect.gen(function*() {
        const { map } = yield* load(copy, "export const answer = 42")
        expect(map.sourcesContent).toStrictEqual(["export const answer = 42"])
      }))
  })

  describe("a file that cannot be loaded", () => {
    it.effect("says where the first problem is, in lines from one and columns from zero", () =>
      Effect.gen(function*() {
        const problem = Diagnostic.make("Expected }}", Span.make(5, 6))
        const plugin = constant(VirtualFile.withDiagnostics(VirtualFile.ts``, [problem]))
        expect(yield* Effect.flip(load(plugin, "abc\n  {{"))).toStrictEqual({
          message: "Expected }}",
          id: "/a.page",
          loc: { file: "/a.page", line: 2, column: 1 }
        })
      }))

    it.effect("says which option is wrong", () =>
      Effect.gen(function*() {
        const Strict = ContentMapper.make("strict", {
          extensions: [".page"],
          options: Schema.Struct({ size: Schema.Int })
        })
        const plugin = ContentMapperPlugin.make(
          Strict,
          Strict.toLayer({ transform: () => Effect.succeed(VirtualFile.ts``) })
        )
        expect(yield* Effect.flip(load(plugin, ""))).toStrictEqual({ message: "options.size: Missing key" })
      }))
  })

  describe("the project of a plugin", () => {
    it.effect("starts with the first file, and is the same for the next", () =>
      Effect.gen(function*() {
        const { events, plugin } = yield* makeTitled
        expect([...events]).toStrictEqual([])
        yield* load(plugin, "")
        yield* load(plugin, "")
        expect([...events]).toStrictEqual(["start"])
      }))

    it.effect("starts over after a file has changed that its layer reads", () =>
      Effect.gen(function*() {
        const { file, fs, plugin } = yield* makeTitled
        yield* load(plugin, "")
        yield* fs.writeFileString(file, "two")
        yield* Effect.promise(() => plugin.watchChange(file))
        expect((yield* load(plugin, "")).code).toBe(`export default "two";\n`)
      }))

    it.effect("starts over also when the bundler writes its path with backslashes", () =>
      Effect.gen(function*() {
        const { events, file, plugin } = yield* makeTitled
        yield* load(plugin, "")
        yield* Effect.promise(() => plugin.watchChange(String.replaceAll(file, "/", "\\")))
        yield* load(plugin, "")
        expect([...events]).toStrictEqual(["start", "stop", "start"])
      }))

    it.effect("does not care about other files", () =>
      Effect.gen(function*() {
        const { events, plugin } = yield* makeTitled
        yield* load(plugin, "")
        yield* Effect.promise(() => plugin.watchChange("/other.txt"))
        yield* load(plugin, "")
        expect([...events]).toStrictEqual(["start"])
      }))

    it.effect("stops with the bundle", () =>
      Effect.gen(function*() {
        const { events, plugin } = yield* makeTitled
        yield* load(plugin, "")
        yield* Effect.promise(() => plugin.closeBundle())
        expect([...events]).toStrictEqual(["start", "stop"])
      }))
  })

  describe("in Rolldown", () => {
    it.effect("what was checked is what runs", () =>
      Effect.gen(function*() {
        const { code } = yield* bundle(copy, "export const answer: number = 6 * 7\nexport default 1")
        const module = yield* Effect.promise(() => import(`data:text/javascript,${encodeURIComponent(code)}`))
        expect(module.answer).toBe(42)
      }))

    it.effect("a problem fails the build at its place", () =>
      Effect.gen(function*() {
        const problem = Diagnostic.make("Expected }}", Span.make(5, 6))
        const failing = constant(VirtualFile.withDiagnostics(VirtualFile.ts``, [problem]))
        expect((yield* Effect.flip(bundle(failing, "abc\n  {{"))).toString()).toMatch(
          /\[plugin content-mapper:page\] .*a\.page:2:1\nRolldownError: Expected \}\}/
        )
      }))

    it.effect("a file that the project layer reads is watched", () =>
      Effect.gen(function*() {
        const { file, plugin } = yield* makeTitled
        expect((yield* bundle(plugin, "")).watchFiles).toContain(file)
      }))
  })

  describe("types", () => {
    it("fit the plugins of Rolldown and Vite", () => {
      expectTypeOf<ContentMapperPlugin.Plugin>().toExtend<Rolldown.Plugin>()
      expectTypeOf<ContentMapperPlugin.Plugin>().toExtend<Vite.Plugin>()
    })

    it("want a mapper that needs nothing, because a bundler cannot provide it", () => {
      const Dynamic = ContentMapper.make("dynamic", { extensions: [".page"], dynamicConfig: true })
      const needsFiles = Dynamic.toLayer({ transform: () => Effect.succeed(VirtualFile.ts``) })
      expectTypeOf(needsFiles).not.toExtend<Layer.Layer<ContentMapper.Handler<"dynamic">>>()
      expectTypeOf(ContentMapperPlugin.make<typeof Dynamic, never>).parameter(1)
        .toEqualTypeOf<Layer.Layer<ContentMapper.Handler<"dynamic">>>()
    })
  })
})
