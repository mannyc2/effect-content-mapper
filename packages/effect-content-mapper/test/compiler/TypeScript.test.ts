/** What users see: mappers as processes of their own, under real compilers and a real language server. */
import { NodeServices } from "@effect/platform-node"
import { layer } from "@effect/vitest"
import { Arbitrary, Effect, FileSystem, Queue, Result, Schema, Stream } from "effect"
import * as ContentMapperTest from "effect-content-mapper/ContentMapperTest"
import { ChildProcessSpawner } from "effect/process"
import { Assert } from "effect/testing"
import { fileURLToPath } from "node:url"
import { asProcess } from "../fixtures/mappers.ts"
import { Piece } from "../support/arbitrary.ts"
import * as LanguageServer from "../support/LanguageServer.ts"

const node = (path: string, ...args: ReadonlyArray<string>) =>
  ["node", fileURLToPath(new URL(`../../../../node_modules/${path}`, import.meta.url)), ...args] as const

const tsc = node("typescript/lib/tsc.js")
const compilers = Object.entries({
  "tsc": tsc,
  "tsrs": node("tsrs/bin/tsrs"),
  "effect-tsgo tsc": node("@effect/tsgo/dist/effect-tsgo.cjs", "tsc"),
  "effect-tsgo tsrs": node("@effect/tsgo/dist/effect-tsgo.cjs", "tsrs")
})

/** One line for each error, as compilers print them. */
const summarize = (errors: ReadonlyArray<ContentMapperTest.CompilerError>) =>
  errors.map((_) => `${_.file}(${_.line},${_.column}): ${_.code}: ${_.message.split("\n")[0]}`)

layer(NodeServices.layer, { excludeTestServices: true })((it) => {
  it.effect.each(compilers)(
    "%s shows errors at their place in the original files",
    ([name, command]) =>
      Effect.gen(function*() {
        const fs = yield* FileSystem.FileSystem
        const { directory, typecheck } = yield* ContentMapperTest.project({
          command,
          compilerOptions: { plugins: [{ name: "@effect/language-service" }] },
          mappers: [
            asProcess("demo"),
            asProcess("noisy"),
            asProcess("finalizer", { file: "finalized" })
          ],
          files: {
            "a.demo": "user-id = 1 as number\nuser-name = 'x' + user-id\n",
            "main.ts":
              "import { userId, userName } from './a.demo'\nconst a: string = userId\nconst b: string = userName\n",
            "b.demo": "x = 'é😀'.nope\ny = missing-name\nscript zzz.toFixed(1, 2)\n",
            "c.demo": "!ignore a = missing\n!expect b = missing\n!expect c = 1\n",
            "d.demo": "x = 1\nscript (await import('effect')).Effect.log('lost')\n",
            "a.noisy": "const a: string = 1",
            "a.finalizer": ""
          }
        })
        const { errors, exitCode } = yield* typecheck
        const [effect, others] = [errors.filter((_) => _.file === "d.demo"), errors.filter((_) => _.file !== "d.demo")]
        Assert.sameMembers(summarize(others), [
          "main.ts(2,7): TS2322: Type 'number' is not assignable to type 'string'.",
          `b.demo(1,11): TS2339: Property 'nope' does not exist on type '"é😀"'.`,
          "b.demo(2,5): TS2304: Cannot find name 'missing-name'.",
          "b.demo(3,8): TS2304: Cannot find name 'zzz'.",
          "c.demo(3,1): demo9: Unused !expect",
          "a.noisy(1,7): TS2322: Type 'number' is not assignable to type 'string'."
        ])
        if (name.startsWith("effect")) {
          Assert.match(summarize(effect).join(), /^d\.demo\(2,8\).*effect\(floatingEffect\)$/)
        } else Assert.equals(effect, [])
        Assert.notEquals(exitCode, 0)
        Assert.equals(yield* fs.readFileString(`${directory}/finalized`), "finalized")
      })
  )

  it.effect.each(compilers)(
    "%s shows what mappers cannot read, and then wrong options",
    ([, command]) =>
      Effect.gen(function*() {
        const { typecheck, write } = yield* ContentMapperTest.project({
          command,
          mappers: [asProcess("demo"), asProcess("copy", { prefix: 1 })],
          files: {
            "a.demo": "a = 1\n???\n",
            "a.copy": "never read, because its mapper does not know how",
            "main.ts":
              "import { a } from './a.demo'\nimport unknown from './a.copy'\nexport default [a, unknown.anything]"
          }
        })
        Assert.equals(summarize((yield* typecheck).errors), ["a.demo(2,1): demo4: Expected name = expression"])
        yield* write("a.demo", "a = 1\n")
        Assert.equals(summarize((yield* typecheck).errors), ["tsconfig.json(17,19): copy1: Expected string"])
      })
  )

  it.effect("accepts whatever a mapper can express", () =>
    Effect.gen(function*() {
      const samples = yield* Arbitrary.sampleEffect(Arbitrary.schema(Schema.Array(Piece)), { count: 300 })
      const files = Object.fromEntries(samples.map((pieces, index) => [`${index}.fuzz`, JSON.stringify(pieces)]))
      const { typecheck } = yield* ContentMapperTest.project({ mappers: [asProcess("fuzz")], files })
      const { errors, output } = yield* typecheck
      const refused = errors.filter((_) => _.message.startsWith("The content mapper"))
      Assert.equals(refused.map((_) => [_.message, files[_.file]]), [])
      // The mapper has something to say about these, so TypeScript got through all of them.
      const problematic = Object.entries(files).filter(([, json]) => json.includes(`"errors":"expect"`))
      const reported = new Set(errors.filter((_) => _.code === "fuzz1").map((_) => _.file))
      Assert.equals(reported, new Set(problematic.map(([name]) => name)), output)
    }))

  it.effect("shows a crash on the file, and spares files that import it", () =>
    Effect.gen(function*() {
      const { typecheck } = yield* ContentMapperTest.project({
        mappers: [asProcess("crash")],
        files: { "a.crash": "", "main.ts": "import crashed from './a.crash'\nexport default crashed.anything" }
      })
      Assert.equals(summarize((yield* typecheck).errors), ["a.crash(1,1): crash0: The mapper crashed: kaput"])
    }))

  it.effect("waits for a mapper that takes longer to start than TypeScript allows", () =>
    Effect.gen(function*() {
      const { typecheck } = yield* ContentMapperTest.project({
        mappers: [asProcess("slow")],
        files: { "a.slow": "const a: string = 1" }
      })
      Assert.equals((yield* typecheck).errors.map((_) => _.code), ["TS2322"])
    }))

  it.effect("rebuilds a project when a file changes that its mapper read", () =>
    Effect.gen(function*() {
      const { string } = yield* ChildProcessSpawner.ChildProcessSpawner
      const { compiler, write } = yield* ContentMapperTest.project({
        mappers: [asProcess("names")],
        compilerOptions: { composite: true, noEmit: false, outDir: "out" },
        files: { "a.names": "one two", "names.json": `["one", "two"]` }
      })
      const build = string(compiler("--build", "--verbose"))
      Assert.notIncludes(yield* build, "error")
      Assert.includes(yield* build, "is up to date")
      yield* write("names.json", `["one"]`)
      Assert.includes(yield* build, "a.names(1,5): error names1: Unknown name two")
      yield* write("names.json", `["one", "two"]`)
      Assert.notIncludes(yield* build, "error")
    }))

  it.effect("watches the files a mapper read", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const { spawn } = yield* ChildProcessSpawner.ChildProcessSpawner
      const { compiler, write } = yield* ContentMapperTest.project({
        directory: yield* fs.makeTempDirectoryScoped(),
        mappers: [asProcess("names")],
        files: { "a.names": "one two", "names.json": `["one", "two"]` }
      })
      const { stdout } = yield* spawn(compiler("--watch"))
      const counts = yield* stdout.pipe(
        Stream.decodeText,
        Stream.splitLines,
        Stream.filterMap((line) => Result.fromNullishOr(/Found (\d+) error/.exec(line)?.[1], () => undefined)),
        Stream.toQueue({ capacity: "unbounded" })
      )
      // TypeScript often compiles twice after a write, so what counts is that it gets there.
      const reaches = (count: string) => Effect.repeat(Queue.take(counts), { until: (_) => _ === count })
      yield* reaches("0")
      yield* write("names.json", `["one"]`)
      yield* reaches("1")
      yield* write("names.json", `["one", "two"]`)
      yield* reaches("0")
    }))

  it.effect("gives editors hover, definitions, references and rename", () =>
    Effect.gen(function*() {
      const files = {
        "a.demo": "first = 1\nsecond = first + 1\n",
        "main.ts": "import { first } from './a.demo'\nexport const x = first\n"
      }
      const { directory } = yield* ContentMapperTest.project({ mappers: [asProcess("demo")], files })
      const ask = yield* LanguageServer.start(tsc, directory, files)
      const places = (locations: ReadonlyArray<{ readonly uri: string; readonly range: LanguageServer.Range }>) =>
        locations.map(({ range: { start }, uri }) => `${uri.split("/").at(-1)}:${start.line}:${start.character}`)

      const { contents, range } = yield* ask("hover", "a.demo", "first + 1")
      Assert.includes(JSON.stringify(contents), "const first: 1")
      Assert.equals(range, { start: { line: 1, character: 9 }, end: { line: 1, character: 14 } })
      Assert.equals(places([yield* ask("definition", "main.ts", "first\n")].flat()), ["a.demo:0:0"])

      const everywhere = ["a.demo:0:0", "a.demo:1:9", "main.ts:0:9", "main.ts:1:17"]
      const context = { includeDeclaration: true }
      Assert.sameMembers(places(yield* ask("references", "a.demo", "first", { context })), everywhere)
      const { changes } = yield* ask("rename", "a.demo", "first", { newName: "renamed" })
      const edits = Object.entries<ReadonlyArray<{ readonly range: LanguageServer.Range }>>(changes)
      // An import keeps the old name on one side of `as`, or changes everywhere. Both are right.
      const renamed = edits.flatMap(([uri, edits]) => places(edits.map(({ range }) => ({ uri, range }))))
      Assert.containsAll(everywhere, renamed)
      Assert.containsAll(renamed, ["a.demo:0:0", "a.demo:1:9", "main.ts:0:9"])
    }))
})
