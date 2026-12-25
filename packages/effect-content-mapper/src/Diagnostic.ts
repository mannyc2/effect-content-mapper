/**
 * Errors a mapper reports to the person editing the file.
 *
 * TypeScript discards the message of a failed request and prints "the content mapper process failed". Everything in
 * this module exists so that does not happen: these errors travel in the channels TypeScript does show.
 */
import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import * as Span from "./Span.ts"

const fields = {
  message: Schema.String,
  /** Shown after the mapper's name, as in `error dotenv1`. */
  code: Schema.Int.check(Schema.isInt32()).pipe(Schema.withConstructorDefault(Effect.succeed(1)))
}

/**
 * Something in an original file that the mapper cannot parse. Fail a transform with one, or with a non-empty array of
 * them.
 *
 * ```ts
 * return yield* new Diagnostic.Diagnostic({ message: "Expected KEY=value", span })
 * ```
 *
 * TypeScript treats it as a syntax error: it is printed at its place in the original file, and the file is not type
 * checked. Do not use it for type errors. Generate code that has the type error instead, and map it.
 */
export class Diagnostic extends Schema.TaggedError<Diagnostic, { readonly brand: unique symbol }>()("Diagnostic", {
  ...fields,
  /** Moved inside the file if it is not, as for parsers that report errors after the last character. */
  span: Span.Span
}) {}

/**
 * Something wrong with the mapper's configuration in `tsconfig.json`. Fail a project layer with one to point at an
 * option.
 *
 * Options that do not match the mapper's `Schema` are reported this way without any code.
 */
export class OptionDiagnostic
  extends Schema.TaggedError<OptionDiagnostic, { readonly brand: unique symbol }>()("OptionDiagnostic", {
    ...fields,
    /** Property names and array indices, starting from `options`. An empty path points at the mapper's entry. */
    path: Schema.Array(Schema.Union([Schema.String, Schema.Natural])).pipe(
      Schema.withConstructorDefault(Effect.succeed([]))
    )
  })
{
  /** As shown outside of an editor: `options.secrets.0: Expected string`. */
  override toString(): string {
    return `${["options", ...this.path].join(".")}: ${this.message}`
  }
}
