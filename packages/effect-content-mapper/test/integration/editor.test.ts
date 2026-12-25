/**
 * What an editor shows inside of a mapped file, through TypeScript's language server.
 */
import { NodeServices } from "@effect/platform-node"
import { expect, layer } from "@effect/vitest"
import * as ContentMapperTest from "effect-content-mapper/ContentMapperTest"
import * as Array from "effect/Array"
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Order from "effect/Order"
import * as Record from "effect/Record"
import * as Schema from "effect/Schema"
import * as String from "effect/String"
import { fileURLToPath } from "node:url"
import * as LanguageServer from "./fixtures/LanguageServer.ts"
import { page } from "./fixtures/page.ts"

const files = {
  "home.page": `<script>
export const title = "Home"
</script>
<h1>{{ title }}</h1>
<p>{{ user-name }}</p>`,
  "draft.page": `<script>const title = "Draft"</script>{{ }}`,
  "main.ts": `import { title } from "./home.page"
export const upper = title.toUpperCase()`
}

const { Range } = LanguageServer
const Locations = Schema.Array(Schema.Struct({ uri: Schema.String, range: Range }))

/** Such as `3:7-12` for a part of the fourth line. Everything counts from zero. */
const show = ({ end, start }: typeof Range.Type) => `${start.line}:${start.character}-${end.character}`

const showAll = (locations: typeof Locations.Type) =>
  Array.map(locations, ({ range, uri }) => `${String.replace(uri, /.*[/]/, "")} ${show(range)}`)

class Editor extends Context.Service<Editor, Effect.Success<ReturnType<typeof LanguageServer.start>>>()("test/Editor") {
  static readonly layer = Layer.effect(
    Editor,
    Effect.gen(function*() {
      const { directory } = yield* ContentMapperTest.project({ mappers: [page()], files })
      const tsc = fileURLToPath(new URL("../lib/tsc.js", import.meta.resolve("typescript")))
      return yield* LanguageServer.start(["node", tsc], directory, files)
    })
  )
}

layer(Layer.provide(Editor.layer, NodeServices.layer), { excludeTestServices: true })("an editor", (it) => {
  it.effect("shows the type of a name", () =>
    Effect.gen(function*() {
      const ask = yield* Editor
      const Hover = Schema.Struct({ contents: Schema.Struct({ value: Schema.String }), range: Range })
      const { contents, range } = yield* ask("hover", "home.page", "title }}", Hover)
      expect(contents.value).toContain(`const title: "Home"`)
      expect(show(range)).toBe("3:7-12")
    }))

  it.effect("goes from another file to where a page defines something", () =>
    Effect.gen(function*() {
      const ask = yield* Editor
      const definitions = yield* ask("definition", "main.ts", "title.", Locations)
      expect(showAll(definitions)).toStrictEqual(["home.page 1:13-18"])
    }))

  it.effect("finds everything that uses a name", () =>
    Effect.gen(function*() {
      const ask = yield* Editor
      const context = { includeDeclaration: true }
      const references = yield* ask("references", "home.page", "title =", Locations, { context })
      expect(Array.sort(showAll(references), Order.String)).toStrictEqual([
        "home.page 1:13-18",
        "home.page 3:7-12",
        "main.ts 0:9-14",
        "main.ts 1:21-26"
      ])
    }))

  it.effect("renames something in all files", () =>
    Effect.gen(function*() {
      const ask = yield* Editor
      const Edits = Schema.Struct({
        changes: Schema.Record(Schema.String, Schema.Array(Schema.Struct({ range: Range })))
      })
      const { changes } = yield* ask("rename", "home.page", "title =", Edits, { newName: "heading" })
      const places = Array.flatten(
        Record.collect(changes, (uri, edits) => Array.map(edits, ({ range }) => ({ uri, range })))
      )
      expect(showAll(places)).toEqual(
        expect.arrayContaining(["home.page 1:13-18", "home.page 3:7-12", "main.ts 0:9-14"])
      )
    }))

  it.effect("completes an expression that is still empty", () =>
    Effect.gen(function*() {
      const ask = yield* Editor
      const Completions = Schema.Struct({ items: Schema.Array(Schema.Struct({ label: Schema.String })) })
      const { items } = yield* ask("completion", "draft.page", "}}", Completions)
      expect(Array.map(items, ({ label }) => label)).toContain("title")
    }))

  it.effect("underlines an error, and calls a name what the page calls it", () =>
    Effect.gen(function*() {
      const ask = yield* Editor
      const Report = Schema.Struct({ items: Schema.Array(Schema.Struct({ message: Schema.String, range: Range })) })
      const { items } = yield* ask("diagnostic", "home.page", "", Report)
      expect(Array.map(items, ({ message, range }) => `${show(range)} ${message}`)).toStrictEqual([
        "4:6-15 Cannot find name 'user-name'."
      ])
    }))
})
