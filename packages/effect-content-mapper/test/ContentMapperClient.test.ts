/**
 * Running a mapper in memory, as tests, bundlers and web pages do.
 */
import { describe, expect, it } from "@effect/vitest"
import * as Code from "effect-content-mapper/Code"
import * as ContentMapper from "effect-content-mapper/ContentMapper"
import * as ContentMapperClient from "effect-content-mapper/ContentMapperClient"
import * as Diagnostic from "effect-content-mapper/Diagnostic"
import * as Span from "effect-content-mapper/Span"
import * as VirtualFile from "effect-content-mapper/VirtualFile"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"

/** Names a constant after the file. */
const Greeting = ContentMapper.make("greeting", {
  extensions: [".greeting", ".hello"],
  options: Schema.Struct({ greeting: Schema.String })
})

const GreetingLive = Greeting.toLayer({
  transform: Effect.fnUntraced(function*(file) {
    const { options } = yield* Greeting.Project
    return VirtualFile.ts`export const ${Code.alias("name", Span.make(0, file.text.length))} = "${options.greeting}"`
  })
})

describe("open", () => {
  it.effect("transforms files as TypeScript would have them, with the options it is given", () =>
    Effect.gen(function*() {
      const project = yield* ContentMapperClient.open(Greeting, GreetingLive, { options: { greeting: "hi" } })
      const { annotated, diagnostics, extension, text } = yield* project.transform("Ada")
      expect({ diagnostics, extension, text }).toStrictEqual({
        text: `export const name = "hi"`,
        extension: ".ts",
        diagnostics: []
      })
      expect(annotated).toBe(`export const name = "hi"
             ^^^^ 0:0 Ada (alias)`)
    }))

  it.effect("says what is wrong with the options", () =>
    Effect.gen(function*() {
      const project = yield* ContentMapperClient.open(Greeting, GreetingLive)
      expect(project.optionDiagnostics).toStrictEqual([
        new Diagnostic.OptionDiagnostic({ message: "Missing key", path: ["greeting"] })
      ])
    }))

  it.effect("makes up a place for the project and its files", () =>
    Effect.gen(function*() {
      const Where = ContentMapper.make("where", { extensions: [".first", ".second"] })
      const handler = Where.toLayer({
        transform: (file) =>
          Effect.map(Where.Project, ({ configFile }) => VirtualFile.ts`${Option.getOrThrow(configFile)} ${file.path}`)
      })
      const project = yield* ContentMapperClient.open(Where, handler)
      expect((yield* project.transform("")).text).toBe("/project/tsconfig.json /project/src/file.first")
      expect((yield* project.transform("", "/a.second")).text).toBe("/project/tsconfig.json /a.second")
    }))

  it.effect("closes the project with the scope", () =>
    Effect.gen(function*() {
      const events: Array<string> = []
      const handler = Greeting.toLayer({
        project: Layer.effectDiscard(Effect.addFinalizer(() => Effect.sync(() => events.push("closed")))),
        transform: () => Effect.succeed(VirtualFile.ts``)
      })
      const open = ContentMapperClient.open(Greeting, handler, { options: { greeting: "hi" } })
      yield* Effect.scoped(Effect.andThen(open, Effect.sync(() => events.push("open"))))
      expect(events).toStrictEqual(["open", "closed"])
    }))
})
