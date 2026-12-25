/**
 * The messages TypeScript and a content mapper exchange, as JSON-RPC 2.0.
 *
 * TypeScript packs positions into tuples. The schemas here unpack them, so nothing else in this library has to know the
 * wire format. `typescript/schemas/contentmapper.schema.json` describes it.
 */
import * as Array from "effect/Array"
import * as Rpc from "effect/rpc/Rpc"
import * as RpcGroup from "effect/rpc/RpcGroup"
import * as Schema from "effect/Schema"
import * as SchemaTransformation from "effect/SchemaTransformation"
import * as String from "effect/String"
import * as Diagnostic from "./Diagnostic.ts"
import * as Features from "./Features.ts"
import type { HiddenErrors } from "./Mapping.ts"
import * as Span from "./Span.ts"
import { Extension } from "./VirtualFile.ts"

/** TypeScript 7.1 crashes at an empty message, and gives up on a mapper that sends half a character. */
const Message = Schema.String.pipe(Schema.decodeTo(
  Schema.String,
  SchemaTransformation.transform({
    decode: (message) => message,
    encode: (message) => String.toWellFormed(message) || "Unknown error"
  })
))

/** TypeScript writes a span as a start and a length. */
const spanOf = (start: number, length: number): Span.Span => Span.make(start, start + length)

const kinds = ["verbatim", "atom", "alias"] as const

/** `[generated start, generated length, original start, original length, kind, features]` */
export const Mapping = Schema.Tuple([
  Schema.Int,
  Schema.Int,
  Schema.Int,
  Schema.Int,
  Schema.Literals([0, 1, 2]).transform(kinds),
  Schema.optionalKey(Features.Features)
]).pipe(Schema.decodeTo(
  Schema.Struct({
    kind: Schema.Literals(kinds),
    generated: Span.Span,
    original: Span.Span,
    features: Schema.toType(Features.Features)
  }),
  SchemaTransformation.transform({
    decode: ([generated, generatedLength, original, originalLength, kind, features = Features.all]) => ({
      kind,
      generated: spanOf(generated, generatedLength),
      original: spanOf(original, originalLength),
      features
    }),
    encode: ({ features, generated, kind, original }) => {
      const mapping = [generated.start, Span.length(generated), original.start, Span.length(original), kind] as const
      // Left out when it says nothing, so that features of later versions of TypeScript are included too.
      return features === Features.all ? mapping : [...mapping, features] as const
    }
  })
))

/**
 * `[0, 0, start, end, 0]` hides the errors in a range of generated code. `[start, length, start, end, 1, index]` does
 * too, and reports a diagnostic at the first two when there is nothing to hide.
 */
const Directive = Schema.Tuple([
  Schema.Int,
  Schema.Int,
  Schema.Int,
  Schema.Int,
  Schema.Literals([0, 1]),
  Schema.optionalKey(Schema.Int)
])

const DiagnosticDirectives = Schema.Struct({
  unusedExpectDirectiveDiagnostics: Schema.Array(Schema.Struct({ code: Schema.Int, messageText: Message })),
  directives: Schema.Array(Directive)
}).pipe(Schema.decodeTo(
  Schema.Array(Schema.Struct({
    generated: Span.Span,
    unused: Schema.UndefinedOr(Schema.toType(Diagnostic.Diagnostic))
  })),
  SchemaTransformation.transform({
    decode: ({ directives, unusedExpectDirectiveDiagnostics }): ReadonlyArray<HiddenErrors> =>
      Array.map(directives, ([original, length, start, end, policy, index = 0]) => {
        const generated = Span.make(start, end)
        if (policy === 0) return { generated, unused: undefined }
        const { code, messageText } = Array.getUnsafe(unusedExpectDirectiveDiagnostics, index)
        return { generated, unused: Diagnostic.make(messageText, spanOf(original, length), { code }) }
      }),
    encode: (hiddenErrors) => {
      const diagnostics = Array.flatMap(hiddenErrors, ({ unused }) => unused === undefined ? [] : [unused])
      return {
        unusedExpectDirectiveDiagnostics: Array.map(
          diagnostics,
          ({ code, message }) => ({ code, messageText: message })
        ),
        directives: Array.map(
          hiddenErrors,
          ({ generated: { end, start }, unused }): typeof Directive.Type =>
            unused === undefined
              ? [0, 0, start, end, 0]
              : [unused.span.start, Span.length(unused.span), start, end, 1, diagnostics.indexOf(unused)]
        )
      }
    }
  })
))

const FileDiagnostic = Schema.Struct({
  messageText: Message,
  start: Schema.Int,
  length: Schema.Int,
  code: Schema.Int
}).pipe(Schema.decodeTo(
  Schema.toType(Diagnostic.Diagnostic),
  SchemaTransformation.transform({
    decode: ({ code, length, messageText, start }) => Diagnostic.make(messageText, spanOf(start, length), { code }),
    encode: ({ code, message, span }) => ({ messageText: message, start: span.start, length: Span.length(span), code })
  })
))

const ProjectDiagnostic = Schema.Struct({
  path: Schema.Array(Schema.Union([Schema.String, Schema.Int])),
  messageText: Message,
  code: Schema.Int
}).pipe(Schema.decodeTo(
  Schema.toType(Diagnostic.OptionDiagnostic),
  SchemaTransformation.transform({
    decode: ({ code, messageText, path }) => new Diagnostic.OptionDiagnostic({ message: messageText, code, path }),
    encode: ({ code, message, path }) => ({ messageText: message, code, path })
  })
))

const generated = {
  text: Schema.String,
  extension: Extension,
  mappings: Schema.Array(Mapping),
  hiddenErrors: DiagnosticDirectives
}

/** A `VirtualFile.Rendered`. */
export const TransformResult = Schema.Struct({
  ...generated,
  diagnostics: Schema.Array(FileDiagnostic),
  supplemental: Schema.Array(Schema.Struct(generated).pipe(Schema.encodeKeys({ hiddenErrors: "diagnosticDirectives" })))
}).pipe(Schema.encodeKeys({ hiddenErrors: "diagnosticDirectives" }))

export const OpenProjectParams = Schema.Struct({
  /** Empty for a project without a configuration file. */
  configFileName: Schema.String,
  projectHandle: Schema.String,
  options: Schema.optionalKey(Schema.Unknown),
  compilerOptions: Schema.Record(Schema.String, Schema.Unknown)
})
export type OpenProjectParams = typeof OpenProjectParams.Type

export const OpenProjectResult = Schema.Struct({
  /** Empty for a mapper without `dynamicConfig`, and never empty for one with it. */
  configIdentity: Schema.String,
  watchedFiles: Schema.Array(Schema.String),
  optionDiagnostics: Schema.Array(ProjectDiagnostic)
})
export type OpenProjectResult = typeof OpenProjectResult.Type

/** The four requests TypeScript makes. */
export class Rpcs extends RpcGroup.make(
  Rpc.make("initialize", {
    payload: Schema.Struct({
      locale: Schema.OptionFromOptionalKey(Schema.String),
      // Not checked, so that a new encoding does not fail the handshake.
      positionEncodings: Schema.Array(Schema.String)
    }),
    success: Schema.Struct({ positionEncoding: Schema.Literals(["utf-8", "utf-16"]), diagnosticSource: Schema.String })
  }),
  Rpc.make("openProject", { payload: OpenProjectParams, success: OpenProjectResult }),
  Rpc.make("transform", {
    payload: Schema.Struct({ fileName: Schema.String, content: Schema.String, projectHandle: Schema.String }),
    success: TransformResult
  }),
  Rpc.make("closeProject", { payload: Schema.Struct({ projectHandle: Schema.String }), success: Schema.Null })
) {}
