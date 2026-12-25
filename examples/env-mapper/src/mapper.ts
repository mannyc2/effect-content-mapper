/**
 * Types `.env` files as Effect `Config` values.
 *
 * ```ts
 * import { PORT } from "./app.env"
 *
 * const port = yield* PORT // number
 * ```
 */
import { Codegen, Effect, Schema } from "effect"
import { Code, ContentMapper, Diagnostic, VirtualFile } from "effect-content-mapper"

export const Env = ContentMapper.make("env", {
  extensions: [".env"],
  options: Schema.Struct({
    /** Names that hold secrets. Their values are read as `Redacted`. */
    secrets: Schema.optionalKey(Schema.Array(Schema.String))
  })
})

/** A name with its example value and the comments right above it, or something that has no meaning here. */
const line = /^(?<comments>(?:[ \t]*#.*\r?\n)*)[ \t]*(?:(?<name>[A-Za-z_]\w*)[ \t]*=(?<value>.*)|(?<junk>[^\s#].*))$/m

/** The `Config` constructor that fits an example value. */
const typeOf = (value: string) =>
  /^\d+$/.test(value) ? "Int" : /^(true|false)$/.test(value) ? "Boolean" : URL.canParse(value) ? "URL" : "String"

export const EnvLive = Env.toLayer({
  transform: Effect.fnUntraced(function*(file) {
    const { options } = yield* Env.Project
    const Config = Codegen.importNamed("effect", "Config")
    const lines = file.matchAll(line)

    const names = lines.flatMap(({ groups: { name } }) => name?.text ?? [])
    const constants = lines.flatMap(({ groups: { comments, name, value } }) => {
      if (name === undefined || value === undefined) return []
      const type = options.secrets?.includes(name.text) === true ? "Redacted" : typeOf(value.text.trim())
      const description = Array.from(comments?.text.matchAll(/# ?(.*)/g) ?? [], ([, text]) => text!)
      return [Code.make`${Codegen.docComment(description)}export const ${name} = ${Config}.${type}("${name.text}")\n`]
    })
    const problems = lines.flatMap(({ groups: { junk } }) =>
      junk === undefined ? [] : [new Diagnostic.Diagnostic({ message: "Expected NAME=value", span: junk })]
    )

    // The module knows which names are taken, so a variable called `Config` does not hide the import.
    const code = Code.make`${constants}`.inModule(new Codegen.Module(names))
    return VirtualFile.make(".ts", code).withDiagnostics(problems)
  })
})
