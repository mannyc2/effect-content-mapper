/**
 * A small language for web pages, which has a use for everything a mapper can express:
 *
 * ```
 * <script>                      TypeScript for the whole page
 *   const userName = "Ada"
 * </script>
 *
 * <p>{{ user-name }}</p>        a value, which must be a string. Names may have dashes.
 * <p>{{! userName.age }}</p>    the same, without type errors
 * <p>{{? userName.age }}</p>    the same, which must have a type error
 * ```
 */
import { Array, Context, Effect, FileSystem, Layer, Record, Schema, String } from "effect"
import { Code, ContentMapper, Diagnostic, Features, type SourceFile, Span, VirtualFile } from "effect-content-mapper"

export const Page = ContentMapper.make("page", {
  extensions: [".page"],
  options: Schema.Struct({
    /** A JSON file with variables that all pages know, and their types: `{ "version": "string" }`. */
    globals: Schema.optionalKey(Schema.String)
  }),
  dynamicConfig: true
})

const GlobalsJson = Schema.fromJsonString(Schema.Record(Schema.String, Schema.String))

/** Declarations of the variables that all pages know. */
class Globals extends Context.Service<Globals, ReadonlyArray<string>>()("page/Globals") {
  static readonly layer = Layer.effect(
    Globals,
    Effect.gen(function*() {
      const { options, resolve } = yield* Page.Project
      if (options.globals === undefined) return []
      const fs = yield* FileSystem.FileSystem
      const json = yield* fs.readFileString(resolve(options.globals))
      const globals = yield* Schema.decodeEffect(GlobalsJson)(json)
      return Record.collect(globals, (name, type) => `declare const ${name}: ${type}\n`)
    })
  )
}

/** A script, or a tag with a value. Without its end, the tag is a mistake. */
const parts = /<script>(?<script>[^]*?)<\/script>|(?<tag>\{\{[!?]?)\s*(?<value>(?:(?!\s*\}\}).)*)\s*(?<end>\}\})?/

/** Copies a value character by character, except for names such as `user-name`, which become `userName`. */
const copyValue = (file: SourceFile.SourceFile, value: Span.Span) => [
  // A value that is still empty has a place too, so that an editor can complete it.
  Span.at(value.start),
  Array.map(
    file.matchAll(/(?<dashed>[a-z]\w*(?:-[a-z]\w*)+)|[^]/, value),
    ({ groups: { dashed }, ...character }) =>
      dashed === undefined ? character : Code.alias(String.camelCase(dashed.text), dashed)
  )
]

export const PageLive = Page.toLayer({
  project: Globals.layer,
  transform: Effect.fnUntraced(function*(file) {
    const globals = yield* Globals

    const code = Array.map(file.matchAll(parts), ({ groups: { end, script, tag, value } }) => {
      if (script !== undefined) return Code.make`${script}\n`
      if (tag === undefined || value === undefined || end === undefined) return ""
      // `text` stands for the whole value, so that is where TypeScript says that it is not a string. Editors should look
      // at the value itself.
      const text = Code.atom("text", value).pipe(Code.withFeatures(Features.none))
      const check = Code.make`${text} = ${copyValue(file, value)};\n`
      if (tag.text === "{{!") return Code.ignoreErrors(check)
      if (tag.text === "{{?") return Code.expectErrors(check, Diagnostic.make("There is no error to expect", tag))
      return check
    })
    const problems = Array.flatMap(
      file.matchAll(parts),
      ({ groups: { end, tag } }) => tag !== undefined && end === undefined ? [Diagnostic.make("Expected }}", tag)] : []
    )

    return VirtualFile.ts`${globals}declare let text: string\n${code}export {}`.pipe(
      VirtualFile.withDiagnostics(problems)
    )
  })
})
