import { NodeServices } from "@effect/platform-node"
import { describe, it } from "@effect/vitest"
import { Effect, FileSystem, type Layer } from "effect"
import { ContentMapper, Span, VirtualFile } from "effect-content-mapper"
import * as ContentMapperCli from "effect-content-mapper/ContentMapperCli"
import { Command } from "effect/cli"
import { Assert, TestConsole } from "effect/testing"
import { Names, NamesLive } from "../fixtures/mappers.ts"
import * as Memory from "../support/memory.ts"

/** Runs the commands of a mapper, and returns what they print. */
const runWith =
  <M extends ContentMapper.Any, E, R>(mapper: M, handler: Layer.Layer<ContentMapper.Handler<M["name"]>, E, R>) =>
  (...args: ReadonlyArray<string>) =>
    Command.runWith(ContentMapperCli.make(mapper, handler, ["node", "dist/server.js"]), {
      version: "1",
      renderErrors: false
    })(args).pipe(
      Effect.andThen(Effect.map(TestConsole.logLines, (lines) => lines.join("\n"))),
      Effect.provide(TestConsole.layer, { local: true })
    )

const run = runWith(Names, NamesLive)
const fail = (...args: ReadonlyArray<string>) => Effect.map(Effect.flip(run(...args)), String)

const inFolder = (files: { [path: string]: string }) => Effect.provide([NodeServices.layer, Memory.layer(files)])

describe("transform", () => {
  it.effect("prints the generated code with its mappings", () =>
    Effect.gen(function*() {
      Assert.equals((yield* run("transform", "a.names")).split("\n"), [
        `export const ada = "ada"`,
        `             ^^^ 0:0 ada`,
        `export const grace = "grace"`,
        `             ^^^^^ 1:0 grace`,
        ``
      ])
    }).pipe(inFolder({ "a.names": "ada\ngrace", "names.json": `["ada", "grace"]` })))

  it.effect("prints supplemental files after the main one", () =>
    Effect.gen(function*() {
      const mapper = ContentMapper.make("page", { extensions: [".page"] })
      const handler = mapper.toLayer({
        transform: () => Effect.succeed(VirtualFile.ts`main`.withSupplemental([VirtualFile.ts`${Span.make(0, 6)}`]))
      })
      const output = yield* runWith(mapper, handler)("transform", "a.page")
      Assert.equals(output, "main\n---\nscript\n^^^^^^ 0:0 script")
    }).pipe(inFolder({ "a.page": "script" })))

  it.effect("fails for problems in the file and in the options, and says where", () =>
    Effect.gen(function*() {
      const unknown = yield* fail("transform", `--options={"file":"known.json"}`, "a.names")
      Assert.match(unknown, /\/a\.names:2:3: Unknown name x\n.*\/a\.names:2:5: Unknown name y$/)
      Assert.includes(yield* fail("transform", `--options={"file":1}`, "a.names"), "options.file: Expected string")
      const missing = JSON.stringify(yield* Effect.flip(run("transform", "b.names")))
      Assert.match(missing, /Path does not exist: .*\/b\.names/)
    }).pipe(inFolder({ "a.names": "ada\n  x y", "known.json": `["ada"]` })))
})

describe("manifest", () => {
  const contentMapper = {
    exec: ["node", "dist/server.js"],
    extensions: [".names"],
    compilerOptions: [],
    dynamicConfig: true,
    outputExtensions: {}
  }
  const read = Effect.flatMap(FileSystem.FileSystem, (fs) => fs.readFileString("package.json"))

  it.effect("prints what package.json has to say", () =>
    Effect.gen(function*() {
      Assert.equals(JSON.parse(yield* run("manifest")), { typescript: { contentMapper } })
    }).pipe(inFolder({})))

  it.effect("updates package.json, and leaves everything else in it alone", () =>
    Effect.gen(function*() {
      Assert.includes(yield* fail("manifest", "--check"), "package.json is out of date. Run this command with --write.")
      Assert.equals(yield* run("manifest", "--write"), "Updated package.json")
      const expected = { name: "x", typescript: { other: [1], contentMapper }, version: "1.0.0" }
      Assert.equals(yield* read, JSON.stringify(expected, null, 2) + "\n")
      Assert.equals(yield* run("manifest", "--check"), "package.json is up to date")
    }).pipe(inFolder({ "package.json": `{ "name": "x", "typescript": { "other": [1] }, "version": "1.0.0" }` })))

  it.effect("adds itself to a package.json that says nothing about TypeScript", () =>
    Effect.gen(function*() {
      yield* run("manifest", "--write")
      Assert.equals(JSON.parse(yield* read), { typescript: { contentMapper } })
    }).pipe(inFolder({ "package.json": "{}" })))
})

describe("schema", () => {
  it.effect("prints a JSON Schema for tsconfig.json", () =>
    Effect.gen(function*() {
      const schema = JSON.parse(yield* run("schema", "@acme/names"))
      Assert.equals(schema, ContentMapper.tsconfigJsonSchema(Names, "@acme/names"))
    }).pipe(inFolder({})))
})
