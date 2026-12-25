/**
 * Errors a mapper reports to the person editing the file.
 *
 * TypeScript discards the message of a failed request and prints "the content mapper process failed". Everything in
 * this module exists so that does not happen: these errors travel in the channels TypeScript does show.
 */
import * as Array from "effect/Array"
import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import * as Span from "./Span.ts"

/** Shown after the mapper's name, as in `error dotenv1`. */
const Code = Schema.Int.check(Schema.isInt32()).pipe(Schema.withConstructorDefault(Effect.succeed(1)))

/**
 * Something in an original file that the mapper cannot parse. Fail a transform with one, or with a non-empty array of
 * them.
 *
 * TypeScript treats it as a syntax error: it is printed at its place in the original file, and the file is not type
 * checked. Do not use it for type errors. Generate code that has the type error instead, and map it.
 */
export class Diagnostic extends Schema.TaggedError<Diagnostic, { readonly brand: unique symbol }>()("Diagnostic", {
  message: Schema.String,
  code: Code,
  /** Moved inside the file if it is not, as for parsers that report errors after the last character. */
  span: Span.Span
}) {}

/**
 * Creates a {@link Diagnostic}. It is an error too, so a transform can end with it.
 *
 * ```ts
 * return yield* Diagnostic.make("Expected KEY=value", span)
 * ```
 */
export const make = (message: string, { end, start }: Span.Span, options?: { readonly code?: number }): Diagnostic =>
  new Diagnostic({ message, span: Span.make(start, end), ...options })

/**
 * Something wrong with the mapper's configuration in `tsconfig.json`. Fail a project layer with one to point at an
 * option.
 *
 * Options that do not match the mapper's `Schema` are reported this way without any code.
 */
export class OptionDiagnostic
  extends Schema.TaggedError<OptionDiagnostic, { readonly brand: unique symbol }>()("OptionDiagnostic", {
    message: Schema.String,
    code: Code,
    /** Property names and array indices, starting from `options`. An empty path points at the mapper's entry. */
    path: Schema.Array(Schema.Union([Schema.String, Schema.Natural])).pipe(
      Schema.withConstructorDefault(Effect.succeed([]))
    )
  })
{
  /** As shown outside of an editor: `options.secrets.0: Expected string`. */
  override toString(): string {
    return `${Array.join(["options", ...Array.map(this.path, (_) => `${_}`)], ".")}: ${this.message}`
  }
}
