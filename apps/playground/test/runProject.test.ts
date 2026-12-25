import { describe, expect, it } from "@effect/vitest"
import { Array, Effect, String } from "effect"
import { Span } from "effect-content-mapper"
import type { Problem, Project } from "../src/Project.ts"
import { runProject } from "../src/runProject.ts"

/** A mapper for `.txt` files, with this body in its handler. */
const mapper = (handler: string) => `import { Effect } from "effect"
import { Code, ContentMapper, Diagnostic, Span, VirtualFile } from "effect-content-mapper"

export const Text = ContentMapper.make("text", { extensions: [".txt"] })
export const TextLive = Text.toLayer({ transform: (file) => ${handler} })
`

const run = (project: Partial<Project>) =>
  runProject({
    mapper: mapper("Effect.succeed(VirtualFile.ts``)"),
    fileName: "a.txt",
    text: "",
    options: "",
    ...project
  })

/** Problems, with the text that they are about. */
const problems = Effect.fnUntraced(function*(project: Partial<Project>) {
  const output = yield* run(project)
  return Array.map(
    output.problems,
    (
      { message, part, span }: Problem
    ) => [part, message, span && String.slice(project[part] ?? "", span.start, span.end)]
  )
})

it.effect("shows the generated code, and what each piece comes from", () =>
  Effect.gen(function*() {
    const { files } = yield* run({
      mapper: mapper("Effect.succeed(VirtualFile.ts`export const ${Span.make(0, 4)} = 1`)"),
      text: "size"
    })
    expect(files).toMatchObject([{
      name: "a.txt.ts",
      text: "export const size = 1",
      mappings: [{ kind: "verbatim", generated: Span.make(13, 17), original: Span.make(0, 4) }]
    }])
  }))

it.effect("numbers further files", () =>
  Effect.gen(function*() {
    const { files } = yield* run({
      mapper: mapper(
        "Effect.succeed(VirtualFile.withSupplemental(VirtualFile.ts`1`, [VirtualFile.tsx`2`, VirtualFile.ts`3`]))"
      )
    })
    expect(Array.map(files, ({ name, text }) => [name, text])).toStrictEqual([
      ["a.txt.ts", "1"],
      ["a.txt (2).tsx", "2"],
      ["a.txt (3).ts", "3"]
    ])
  }))

it.effect("collects what the mapper prints and logs", () =>
  Effect.gen(function*() {
    const { printed } = yield* run({
      mapper: mapper(`Effect.gen(function*() {
        console.log("lines", [1, 2])
        yield* Effect.logWarning("done", { in: "time" })
        return VirtualFile.ts\`\`
      })`)
    })
    expect(printed).toStrictEqual(["lines [1,2]", `done {"in":"time"}`])
  }))

describe("a problem", () => {
  it.effect("in the file is shown where the mapper says", () =>
    Effect.gen(function*() {
      const handler = `Effect.fail(Diagnostic.make("Not a number", Span.make(2, 5)))`
      expect(yield* problems({ mapper: mapper(handler), text: "a one" })).toStrictEqual([[
        "text",
        "Not a number",
        "one"
      ]])
    }))

  it.effect("with the syntax of the mapper is shown at the word", () =>
    Effect.gen(function*() {
      expect(yield* problems({ mapper: "const a = 1\nconst b = = 2" })).toStrictEqual([
        ["mapper", "Unexpected token", "="]
      ])
    }))

  it.effect("with the end of the mapper is shown at its last character", () =>
    Effect.gen(function*() {
      expect(yield* problems({ mapper: "const a = (1" })).toStrictEqual([[
        "mapper",
        `Unexpected token, expected ","`,
        "1"
      ]])
    }))

  it.effect("while the module loads is shown at its line", () =>
    Effect.gen(function*() {
      expect(yield* problems({ mapper: `const text: string = "a"\n\n  text.missing.name\n` })).toStrictEqual([
        ["mapper", "Cannot read properties of undefined (reading 'name')", "text.missing.name"]
      ])
    }))

  it.effect("while the mapper runs is shown at its line", () =>
    Effect.gen(function*() {
      const handler = `Effect.sync(() => {
        const [line]: ReadonlyArray<string> = []
        return VirtualFile.ts\`\${line.trim()}\`
      })`
      expect(yield* problems({ mapper: mapper(handler) })).toStrictEqual([
        ["mapper", "Cannot read properties of undefined (reading 'trim')", "return VirtualFile.ts`${line.trim()}`"]
      ])
    }))

  it.effect("with an import names what there is", () =>
    Effect.gen(function*() {
      const message = `"lodash" is not here. A mapper can import from effect and effect-content-mapper.`
      expect(yield* problems({ mapper: `import lodash from "lodash"\nlodash()` })).toStrictEqual([
        ["mapper", message, `import lodash from "lodash"`]
      ])
    }))

  it.effect.each([
    { what: "nothing", module: "", message: "This module has to export a mapper, which ContentMapper.make makes." },
    {
      what: "only a mapper",
      module: `import { ContentMapper } from "effect-content-mapper"
        export const Text = ContentMapper.make("text", { extensions: [".txt"] })`,
      message: "This module has to export its layer, which toLayer makes."
    }
  ])("with a module that exports $what is about all of it", ({ message, module }) =>
    Effect.gen(function*() {
      expect(yield* problems({ mapper: module })).toStrictEqual([["mapper", message, null]])
    }))

  it.effect("with the name of the file says which names there are", () =>
    Effect.gen(function*() {
      expect(yield* problems({ fileName: "a.md" })).toStrictEqual([
        ["text", "This mapper is for .txt files. Rename this one.", null]
      ])
    }))

  it.effect("with the options is shown there", () =>
    Effect.gen(function*() {
      const Sizes = `import { Effect, Schema } from "effect"
        import { ContentMapper, VirtualFile } from "effect-content-mapper"
        export const Text = ContentMapper.make("text", {
          extensions: [".txt"],
          options: Schema.Struct({ size: Schema.Number })
        })
        export const TextLive = Text.toLayer({ transform: () => Effect.succeed(VirtualFile.ts\`\`) })`
      expect(yield* problems({ mapper: Sizes, options: `{ "size": "1" }` })).toStrictEqual([
        ["options", "options.size: Expected number", null]
      ])
    }))

  it.effect("with JSON is shown at the options", () =>
    Effect.gen(function*() {
      expect(yield* problems({ options: `{ "size": }` })).toStrictEqual([
        ["options", `Unexpected token '}', "{ "size": }" is not valid JSON`, null]
      ])
    }))

  it.effect("with another file is one of the options, since there is none", () =>
    Effect.gen(function*() {
      const Reads = `import { Effect, FileSystem, Layer } from "effect"
        import { ContentMapper, VirtualFile } from "effect-content-mapper"
        export const Text = ContentMapper.make("text", { extensions: [".txt"], dynamicConfig: true })
        export const TextLive = Text.toLayer({
          project: Layer.effectDiscard(Effect.flatMap(FileSystem.FileSystem, (fs) => fs.readFileString("/a.json"))),
          transform: () => Effect.succeed(VirtualFile.ts\`\`)
        })`
      expect(yield* problems({ mapper: Reads })).toStrictEqual([
        ["options", "options: NotFound: FileSystem.readFile (/a.json): No such file or directory", null]
      ])
    }))
})
