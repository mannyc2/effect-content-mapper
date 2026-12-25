/**
 * What people see in a terminal, with each compiler that runs content mappers.
 */
import { NodeServices } from "@effect/platform-node"
import { describe, expect, layer } from "@effect/vitest"
import * as ContentMapperTest from "effect-content-mapper/ContentMapperTest"
import * as Array from "effect/Array"
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Layer from "effect/Layer"
import * as Path from "effect/Path"
import * as Record from "effect/Record"
import * as String from "effect/String"
import { fileURLToPath } from "node:url"
import { asProcess } from "./fixtures/asProcess.ts"
import * as Chatty from "./fixtures/chatty.ts"
import * as Cleanup from "./fixtures/cleanup.ts"
import * as Crash from "./fixtures/crash.ts"
import { page } from "./fixtures/page.ts"
import * as Slow from "./fixtures/slow.ts"

const inNodeModules = (path: string) => fileURLToPath(new URL(`../../../../node_modules/${path}`, import.meta.url))

const compilers: ReadonlyArray<[name: string, command: Array.NonEmptyReadonlyArray<string>]> = [
  ["tsc", ["node", inNodeModules("typescript/lib/tsc.js")]],
  ["tsrs", ["node", inNodeModules("tsrs/bin/tsrs")]],
  ["effect-tsgo tsc", ["node", inNodeModules("@effect/tsgo/dist/effect-tsgo.cjs"), "tsc"]],
  ["effect-tsgo tsrs", ["node", inNodeModules("@effect/tsgo/dist/effect-tsgo.cjs"), "tsrs"]]
]

/** The errors as they are printed, without the lines that explain them. */
const summarize = (result: ContentMapperTest.CompilerResult) =>
  Array.map(
    result.errors,
    ({ code, column, file, line, message }) => `${file}(${line},${column}): ${code}: ${String.split(message, "\n")[0]}`
  )

interface PageCase {
  readonly file: string
  readonly text: string
  readonly errors: ReadonlyArray<string>
}

/** What every compiler should do, with a file each. */
const pages: ReadonlyArray<[behaviour: string, PageCase]> = [
  ["shows an error in code that is copied where it is in the page", {
    file: "script.page",
    text: `<script>\n  const total: number = "1"\n</script>`,
    errors: ["script.page(2,9): TS2322: Type 'string' is not assignable to type 'number'."]
  }],
  ["shows an error about a whole value at its start", {
    file: "value.page",
    text: "<p>{{ 1 + 1 }}</p>",
    errors: ["value.page(1,7): TS2322: Type 'number' is not assignable to type 'string'."]
  }],
  ["calls a name what the page calls it", {
    file: "alias.page",
    text: "{{ user-name }}",
    errors: ["alias.page(1,4): TS2304: Cannot find name 'user-name'."]
  }],
  ["counts characters like an editor", {
    file: "unicode.page",
    text: "é😀{{ missing }}",
    errors: ["unicode.page(1,7): TS2304: Cannot find name 'missing'."]
  }],
  ["hides errors that the page ignores", {
    file: "ignore.page",
    text: "{{! missing }}",
    errors: []
  }],
  ["hides errors that the page expects", {
    file: "expect.page",
    text: "{{? missing }}",
    errors: []
  }],
  ["shows where the page expects an error for nothing", {
    file: "unused.page",
    text: `<p>{{? "fine" }}</p>`,
    errors: ["unused.page(1,4): page1: There is no error to expect"]
  }],
  ["knows what a page exports", {
    file: "main.ts",
    text: `import { title } from "./title.page"\nexport const size: number = title`,
    errors: ["main.ts(2,14): TS2322: Type 'string' is not assignable to type 'number'."]
  }]
]

describe.each(compilers)("%s", (_, command) => {
  /** The errors in all pages, by file. */
  class Errors extends Context.Service<Errors, { readonly [file: string]: ReadonlyArray<string> }>()("test/Errors") {
    static readonly layer = Layer.effect(
      Errors,
      Effect.gen(function*() {
        const { typecheck } = yield* ContentMapperTest.project({
          command,
          mappers: [page()],
          files: {
            "title.page": `<script>export const title = "Home"</script>`,
            ...Record.fromIterableWith(pages, ([, { file, text }]) => [file, text])
          }
        })
        return Array.groupBy(summarize(yield* typecheck), (error) => String.split(error, "(")[0])
      })
    )
  }

  layer(Layer.provide(Errors.layer, NodeServices.layer), { excludeTestServices: true })((it) => {
    it.effect.each(pages)("%s", ([, { errors, file }]) =>
      Effect.gen(function*() {
        expect((yield* Errors)[file] ?? []).toStrictEqual(errors)
      }))
  })

  layer(NodeServices.layer, { excludeTestServices: true })((it) => {
    it.effect("shows what is wrong with a page before anything else", () =>
      Effect.gen(function*() {
        const { typecheck } = yield* ContentMapperTest.project({
          command,
          mappers: [page()],
          files: { "broken.page": "<p>{{ title</p>", "main.ts": `const size: number = "1"` }
        })
        const result = yield* typecheck
        expect(summarize(result)).toStrictEqual(["broken.page(1,4): page1: Expected }}"])
        expect(result.exitCode).not.toBe(0)
      }))

    it.effect("shows a wrong option in tsconfig.json", () =>
      Effect.gen(function*() {
        const { directory, typecheck } = yield* ContentMapperTest.project({
          command,
          mappers: [{ ...page(), options: { globals: 1 } }],
          files: { "a.page": "{{ missing }}" }
        })
        const fs = yield* FileSystem.FileSystem
        const path = yield* Path.Path
        const config = yield* fs.readFileString(path.join(directory, "tsconfig.json"))
        const before = String.split(String.split(config, `"globals": 1`)[0], "\n")
        expect(summarize(yield* typecheck)).toStrictEqual([
          `tsconfig.json(${before.length},20): page1: Expected string`
        ])
      }))
  })
})

layer(NodeServices.layer, { excludeTestServices: true })((it) => {
  describe("a mapper", () => {
    it.effect("that crashes is to blame, and not the files that import from it", () =>
      Effect.gen(function*() {
        const { typecheck } = yield* ContentMapperTest.project({
          mappers: [asProcess(Crash)],
          files: { "a.crash": "", "main.ts": `import a from "./a.crash"\nexport default a.anything` }
        })
        expect(summarize(yield* typecheck)).toStrictEqual(["a.crash(1,1): crash0: The mapper crashed: Oh no"])
      }))

    it.effect("may take longer to start than TypeScript allows", () =>
      Effect.gen(function*() {
        const { typecheck } = yield* ContentMapperTest.project({
          mappers: [asProcess(Slow)],
          files: { "a.slow": `const size: number = "1"` }
        })
        expect(summarize(yield* typecheck)).toStrictEqual([
          "a.slow(1,7): TS2322: Type 'string' is not assignable to type 'number'."
        ])
      }), 30_000)

    it.effect("may print", () =>
      Effect.gen(function*() {
        const { typecheck } = yield* ContentMapperTest.project({
          mappers: [asProcess(Chatty)],
          files: { "a.chatty": "const size: number = 1" }
        })
        const { exitCode, output } = yield* typecheck
        expect({ exitCode, output }).toStrictEqual({ exitCode: 0, output: "" })
      }))

    it.effect("can finish its work before the compiler ends it", () =>
      Effect.gen(function*() {
        const { directory, typecheck } = yield* ContentMapperTest.project({
          mappers: [asProcess(Cleanup)],
          files: { "a.cleanup": "" }
        })
        yield* typecheck
        const fs = yield* FileSystem.FileSystem
        expect(yield* fs.readDirectory(directory)).toContain("cleaned-up")
      }))
  })

  describe("effect-tsgo", () => {
    it.effect("shows Effect's own diagnostics inside of a page", () =>
      Effect.gen(function*() {
        const { typecheck } = yield* ContentMapperTest.project({
          command: ["node", inNodeModules("@effect/tsgo/dist/effect-tsgo.cjs"), "tsc"],
          compilerOptions: { plugins: [{ name: "@effect/language-service" }] },
          mappers: [page()],
          files: { "a.page": `<script>\n  import { Effect } from "effect"\n  Effect.log("lost")\n</script>` }
        })
        const [error] = summarize(yield* typecheck)
        expect(`${error}`).toMatch(/^a\.page\(3,3\): .*effect\(floatingEffect\)$/)
      }))
  })
})
