/**
 * The commands for the author of a mapper, run in a folder of their own.
 */
import { NodeServices } from "@effect/platform-node"
import { describe, expect, layer } from "@effect/vitest"
import * as Code from "effect-content-mapper/Code"
import * as ContentMapper from "effect-content-mapper/ContentMapper"
import * as ContentMapperCli from "effect-content-mapper/ContentMapperCli"
import * as Diagnostic from "effect-content-mapper/Diagnostic"
import * as Span from "effect-content-mapper/Span"
import * as VirtualFile from "effect-content-mapper/VirtualFile"
import * as Array from "effect/Array"
import * as Command from "effect/cli/Command"
import * as Console from "effect/Console"
import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"

import type * as Layer from "effect/Layer"
import * as Path from "effect/Path"
import * as Predicate from "effect/Predicate"
import * as Record from "effect/Record"
import * as Schema from "effect/Schema"
import * as TestConsole from "effect/testing/TestConsole"

/** Exports the names in a file. */
const Names = ContentMapper.make("names", {
  extensions: [".names"],
  options: Schema.Struct({ type: Schema.optionalKey(Schema.String) })
})

const NamesLive = Names.toLayer({
  transform: Effect.fnUntraced(function*(file) {
    const { options } = yield* Names.Project
    const type = options.type ?? "any"
    const names = Array.map(file.matchAll(/^\w+$/m), (name) => Code.make`export declare const ${name}: ${type}\n`)
    const problems = Array.map(file.matchAll(/^.*[^\w\n].*$/m), (line) => Diagnostic.make("Expected a name", line))
    return VirtualFile.withDiagnostics(VirtualFile.ts`${names}`, problems)
  })
})

/** Runs a command of a mapper, and returns what it prints. */
const runWith = <M extends ContentMapper.Any, E, R>(
  mapper: M,
  handler: Layer.Layer<ContentMapper.Handler<M["name"]>, E, R>,
  args: ReadonlyArray<string>
) =>
  Effect.gen(function*() {
    const command = ContentMapperCli.make(mapper, handler, ["node", "server.js"])
    const console = yield* TestConsole.make
    yield* Command.runWith(command, { version: "1.0.0", renderErrors: false })(args).pipe(
      Effect.provideService(Console.Console, console)
    )
    return Array.join(Array.filter(yield* console.logLines, Predicate.isString), "\n")
  })

const run = (...args: ReadonlyArray<string>) => runWith(Names, NamesLive, args)

/** Moves to a temporary folder with these files, for as long as a test takes. */
const enterFolder = Effect.fnUntraced(function*(files: { readonly [name: string]: string }) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const folder = yield* Effect.flatMap(fs.makeTempDirectoryScoped(), fs.realPath)
  for (const [name, content] of Record.toEntries(files)) yield* fs.writeFileString(path.join(folder, name), content)
  yield* Effect.acquireRelease(
    Effect.sync(() => {
      const before = process.cwd()
      process.chdir(folder)
      return before
    }),
    (before) => Effect.sync(() => process.chdir(before))
  )
})

const readPackageJson = Effect.flatMap(FileSystem.FileSystem, (fs) => fs.readFileString("package.json"))

layer(NodeServices.layer)((it) => {
  describe("transform", () => {
    it.effect("prints the generated code with its mappings", () =>
      Effect.gen(function*() {
        yield* enterFolder({ "a.names": "ada\ngrace" })
        expect(yield* run("transform", "a.names")).toBe(`export declare const ada: any
                     ^^^ 0:0 ada
export declare const grace: any
                     ^^^^^ 1:0 grace
`)
      }))

    it.effect("uses options that are given as JSON", () =>
      Effect.gen(function*() {
        yield* enterFolder({ "a.names": "ada" })
        expect(yield* run("transform", `--options={"type":"string"}`, "a.names")).toContain("const ada: string")
      }))

    it.effect("fails for problems in the file, and says where they are", () =>
      Effect.gen(function*() {
        const path = yield* Path.Path
        yield* enterFolder({ "a.names": "ada\n???\n  !!" })
        const error = yield* Effect.flip(run("transform", "a.names"))
        const file = path.resolve("a.names")
        expect(error.message).toBe(`${file}:2:1: Expected a name\n${file}:3:1: Expected a name`)
      }))

    it.effect("fails for options that are wrong", () =>
      Effect.gen(function*() {
        yield* enterFolder({ "a.names": "" })
        const error = yield* Effect.flip(run("transform", `--options={"type":1}`, "a.names"))
        expect(error).toMatchObject({ _tag: "CommandFailed", message: "options.type: Expected string" })
      }))

    it.effect("fails for a file that does not exist", () =>
      Effect.gen(function*() {
        const path = yield* Path.Path
        yield* enterFolder({})
        const error = yield* Effect.flip(run("transform", "a.names"))
        expect(error).toMatchObject({ errors: [{ expected: `Path does not exist: ${path.resolve("a.names")}` }] })
      }))

    it.effect("takes the current folder for the one of tsconfig.json", () =>
      Effect.gen(function*() {
        const path = yield* Path.Path
        yield* enterFolder({ "a.where": "" })
        const Where = ContentMapper.make("where", { extensions: [".where"] })
        const WhereLive = Where.toLayer({
          transform: () => Effect.map(Where.Project, ({ resolve }) => VirtualFile.ts`${resolve("schema.sql")}`)
        })
        expect(yield* runWith(Where, WhereLive, ["transform", "a.where"])).toBe(path.resolve("schema.sql"))
      }))

    it.effect("prints supplemental files after the main one", () =>
      Effect.gen(function*() {
        yield* enterFolder({ "a.page": "script" })
        const Page = ContentMapper.make("page", { extensions: [".page"] })
        const PageLive = Page.toLayer({
          transform: () =>
            Effect.succeed(
              VirtualFile.withSupplemental(VirtualFile.ts`main`, [VirtualFile.ts`${Span.make(0, 6)}`])
            )
        })
        expect(yield* runWith(Page, PageLive, ["transform", "a.page"])).toBe("main\n---\nscript\n^^^^^^ 0:0 script")
      }))
  })

  describe("manifest", () => {
    const manifest = `"contentMapper": {
      "exec": [
        "node",
        "server.js"
      ],
      "extensions": [
        ".names"
      ],
      "compilerOptions": [],
      "dynamicConfig": false,
      "outputExtensions": {}
    }`

    it.effect("prints what package.json has to say", () =>
      Effect.gen(function*() {
        yield* enterFolder({})
        expect(yield* run("manifest")).toBe(`{\n  "typescript": {\n    ${manifest}\n  }\n}`)
      }))

    it.effect("writes it, and leaves everything else as it is", () =>
      Effect.gen(function*() {
        yield* enterFolder({
          "package.json":
            `{ "name": "names", "typescript": { "other": true, "contentMapper": {} }, "version": "1.0.0" }`
        })
        expect(yield* run("manifest", "--write")).toBe("Updated package.json")
        expect(yield* readPackageJson).toBe(`{
  "name": "names",
  "typescript": {
    "other": true,
    ${manifest}
  },
  "version": "1.0.0"
}
`)
      }))

    it.effect("writes it into a package.json that says nothing about TypeScript yet", () =>
      Effect.gen(function*() {
        yield* enterFolder({ "package.json": "{}" })
        yield* run("manifest", "--write")
        expect(yield* readPackageJson).toBe(`{\n  "typescript": {\n    ${manifest}\n  }\n}\n`)
      }))

    it.effect("does not write what is there already", () =>
      Effect.gen(function*() {
        const text = `{"typescript":{${manifest}}}`
        yield* enterFolder({ "package.json": text })
        expect(yield* run("manifest", "--write")).toBe("package.json is up to date")
        expect(yield* readPackageJson).toBe(text)
      }))

    it.effect("checks it", () =>
      Effect.gen(function*() {
        yield* enterFolder({ "package.json": `{"typescript":{${manifest}}}` })
        expect(yield* run("manifest", "--check")).toBe("package.json is up to date")
      }))

    it.effect("fails the check when it is out of date, and changes nothing", () =>
      Effect.gen(function*() {
        yield* enterFolder({ "package.json": "{}" })
        const error = yield* Effect.flip(run("manifest", "--check"))
        expect(error.message).toBe("package.json is out of date. Run this command with --write.")
        expect(yield* readPackageJson).toBe("{}")
      }))
  })

  describe("schema", () => {
    it.effect("prints a JSON Schema for tsconfig.json", () =>
      Effect.gen(function*() {
        yield* enterFolder({})
        const printed = yield* run("schema", "@acme/names")
        expect(yield* Schema.decodeEffect(Schema.fromJsonString(Schema.Unknown))(printed)).toStrictEqual(
          ContentMapper.tsconfigJsonSchema(Names, "@acme/names")
        )
      }))
  })

  describe("help", () => {
    it.effect("says what each command is for", () =>
      Effect.gen(function*() {
        const help = yield* run("--help")
        expect(help).toContain("Tools for the names content mapper")
        expect(help).toMatch(/transform +Print the code generated for a file/)
        expect(help).toMatch(/manifest +Print, write or check typescript.contentMapper in package.json/)
        expect(help).toMatch(/schema +Print a JSON Schema for the options in tsconfig.json/)
      }))

    it.effect("says what the parts of a command are for", () =>
      Effect.gen(function*() {
        const transform = yield* run("transform", "--help")
        expect(transform).toContain("transform [flags] <file>")
        expect(transform).toMatch(/file +The file to transform/)
        expect(transform).toMatch(/--options .*The mapper's options, as JSON/)
        const manifest = yield* run("manifest", "--help")
        expect(manifest).toMatch(/--write .*Update package.json in the current folder/)
        expect(manifest).toMatch(/--check .*Fail when package.json in the current folder is out of date/)
        expect(yield* run("schema", "--help")).toMatch(/package .*The name projects use in contentMappers\[\].package/)
      }))
  })
})
