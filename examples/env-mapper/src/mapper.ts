/**
 * Gives the names in a `.env` file types, as Effect `Config`s:
 *
 * ```ts
 * import { PORT } from "./app.env"
 *
 * const port = yield* PORT // number
 * ```
 */
import { Array, Effect, Schema } from "effect"
import { Code, ContentMapper, Diagnostic, VirtualFile } from "effect-content-mapper"

export const Env = ContentMapper.make("env", {
  extensions: [".env"],
  options: Schema.Struct({
    /** Names whose values must not be printed. */
    secrets: Schema.optionalKey(Schema.Array(Schema.String))
  })
})

/** The `Config` that reads a value like this one. */
const configFor = (value: string) =>
  /^\d+$/.test(value) ? "Int" : /^(true|false)$/.test(value) ? "Boolean" : URL.canParse(value) ? "URL" : "String"

export const EnvLive = Env.toLayer({
  transform: Effect.fnUntraced(function*(file) {
    const { options } = yield* Env.Project
    const lines = file.matchAll(/^(?:(?<name>[A-Z][A-Z0-9_]*)=(?<value>.*)|(?<unknown>[^#\s].*))$/m)

    const constants = Array.map(lines, ({ groups: { name, value } }) => {
      if (name === undefined || value === undefined) return ""
      const config = options.secrets?.includes(name.text) === true ? "Redacted" : configFor(value.text)
      return Code.make`export const ${name} = Config.${config}("${name.text}")\n`
    })
    const problems = Array.flatMap(
      lines,
      ({ groups: { unknown } }) => unknown === undefined ? [] : [Diagnostic.make("Expected NAME=value", unknown)]
    )

    return VirtualFile.ts`import { Config } from "effect"\n${constants}`.pipe(
      VirtualFile.withDiagnostics(problems)
    )
  })
})
