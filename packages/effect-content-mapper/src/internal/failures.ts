/**
 * Turns whatever went wrong in a mapper into diagnostics, because TypeScript shows nothing else.
 */
import * as Array from "effect/Array"
import * as Cause from "effect/Cause"
import * as Effect from "effect/Effect"
import * as ErrorReporter from "effect/ErrorReporter"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import * as SchemaIssue from "effect/SchemaIssue"
import { Diagnostic, OptionDiagnostic } from "../Diagnostic.ts"
import type { SourceFile } from "../SourceFile.ts"
import * as Span from "../Span.ts"

/** Shows a failed transform in the file. */
export const inFile = (
  cause: Cause.Cause<Diagnostic | Array.NonEmptyReadonlyArray<Diagnostic>>,
  file: SourceFile
): Effect.Effect<ReadonlyArray<Diagnostic>> =>
  report(`Could not transform ${file.path}`, cause).pipe(
    Effect.as(diagnose(
      cause,
      Array.ensure,
      (message) => new Diagnostic({ message, code: 0, span: Span.at(0) })
    ))
  )

/** Shows a project that could not open in its `tsconfig.json`. */
export const inConfig = (
  cause: Cause.Cause<unknown>,
  configFileName: string
): Effect.Effect<ReadonlyArray<OptionDiagnostic>> =>
  report(`Could not open ${configFileName}`, cause).pipe(
    Effect.as(diagnose(
      cause,
      optionDiagnostics,
      (message) => new OptionDiagnostic({ message, code: 0 })
    ))
  )

/** A crash would be logged and reported by `RpcServer`, if it got to see it. */
const report = (what: string, cause: Cause.Cause<unknown>) =>
  Cause.hasDies(cause)
    ? Effect.andThen(Effect.logError(what, cause), ErrorReporter.report(cause))
    : Effect.void

const diagnose = <E, D>(
  cause: Cause.Cause<E>,
  onFailure: (error: E) => ReadonlyArray<D>,
  onCrash: (message: string) => D
): ReadonlyArray<D> =>
  Array.flatMap(cause.reasons, (reason) =>
    Cause.isFailReason(reason)
      ? onFailure(reason.error)
      : Array.map(messages(Cause.fromReasons([reason])), (message) =>
        onCrash(
          `The mapper crashed: ${message}\nSet TS_CONTENT_MAPPER_DEBUG=1 and run tsc again for the full trace.`
        )))

const messages = (cause: Cause.Cause<unknown>) => Array.map(Cause.prettyErrors(cause), (error) => error.message)

const isOptionDiagnostic = Schema.is(OptionDiagnostic)
const formatIssue = SchemaIssue.makeFormatterStandardSchemaV1()

const optionDiagnostics = (error: unknown): ReadonlyArray<OptionDiagnostic> => {
  if (isOptionDiagnostic(error)) return [error]
  if (!Schema.isSchemaError(error)) {
    return Array.map(messages(Cause.fail(error)), (message) => new OptionDiagnostic({ message }))
  }
  return Array.map(formatIssue(error.issue).issues, ({ message, path = [] }) =>
    // The type of a path allows for symbols, which JSON does not have.
    new OptionDiagnostic({ message, path: Array.filter(path, Predicate.or(Predicate.isString, Predicate.isNumber)) }))
}
