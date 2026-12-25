/**
 * The messages TypeScript and a content mapper exchange, as JSON-RPC 2.0.
 *
 * TypeScript packs positions into tuples. The schemas here unpack them, so nothing else in this library has to know the
 * wire format. `typescript/schemas/contentmapper.schema.json` describes it.
 */
import * as Rpc from "effect/rpc/Rpc"
import * as RpcGroup from "effect/rpc/RpcGroup"
import * as Schema from "effect/Schema"
import * as SchemaTransformation from "effect/SchemaTransformation"
import { Diagnostic, OptionDiagnostic } from "./Diagnostic.ts"
import * as Features from "./Features.ts"
import * as Span from "./Span.ts"

/** TypeScript 7.1 crashes at an empty message, and gives up on a mapper that sends half a character. */
const Message = Schema.String.pipe(Schema.decodeTo(
  Schema.String,
  SchemaTransformation.transform({
    decode: (message) => message,
    encode: (message) => message.toWellFormed() || "Unknown error"
  })
))

/** How TypeScript parses generated code. */
export const Extension = Schema.Literals([".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".mts", ".cts", ".json"])
export type Extension = typeof Extension.Type

const kinds = ["verbatim", "atom", "alias"] as const

/** A piece of generated code, and the part of the original file behind it. */
export interface Mapping {
  /** Verbatim text is the same on both sides, an atom stands for a part as a whole, and an alias renames it. */
  readonly kind: typeof kinds[number]
  readonly generated: Span.Span
  readonly original: Span.Span
  readonly features: Features.Features
}

export const Mapping = Schema.Tuple([
  Schema.Int,
  Schema.Int,
  Schema.Int,
  Schema.Int,
  Schema.Literals([0, 1, 2]),
  Schema.optionalKey(Schema.Int)
]).pipe(Schema.decodeTo(
  Schema.Struct({
    kind: Schema.Literals(kinds),
    generated: Span.Span,
    original: Span.Span,
    features: Features.Features
  }),
  SchemaTransformation.transform({
    decode: ([generated, generatedLength, original, originalLength, kind, features = Features.all]) => ({
      kind: kinds[kind],
      generated: Span.make(generated, generated + generatedLength),
      original: Span.make(original, original + originalLength),
      features
    }),
    encode: ({ features, generated, kind, original }) => {
      const segment = [
        generated.start,
        generated.end - generated.start,
        original.start,
        original.end - original.start,
        kinds.indexOf(kind) as 0 | 1 | 2
      ] as const
      // Left out when it says nothing, so that features of later versions of TypeScript are included too.
      return features === Features.all ? segment : [...segment, features] as const
    }
  })
))

/** Generated code whose type errors are hidden. */
export interface Directive {
  readonly generated: Span.Span
  /** Reported when there were no errors to hide. */
  readonly unused: Diagnostic | undefined
}

const Directives = Schema.Struct({
  unusedExpectDirectiveDiagnostics: Schema.Array(Schema.Struct({ code: Schema.Int, messageText: Message })),
  directives: Schema.Array(Schema.Tuple([
    Schema.Int,
    Schema.Int,
    Schema.Int,
    Schema.Int,
    Schema.Literals([0, 1]),
    Schema.optionalKey(Schema.Int)
  ]))
}).pipe(Schema.decodeTo(
  Schema.Array(Schema.Struct({ generated: Span.Span, unused: Schema.UndefinedOr(Schema.toType(Diagnostic)) })),
  SchemaTransformation.transform({
    decode: ({ directives, unusedExpectDirectiveDiagnostics }): ReadonlyArray<Directive> =>
      directives.map(([original, originalLength, start, end, policy, index = 0]) => {
        const generated = Span.make(start, end)
        if (policy === 0) return { generated, unused: undefined }
        const { code, messageText } = unusedExpectDirectiveDiagnostics[index]!
        const span = Span.make(original, original + originalLength)
        return { generated, unused: new Diagnostic({ message: messageText, code, span }) }
      }),
    encode: (directives) => {
      const diagnostics = directives.flatMap(({ unused }) => unused ?? [])
      return {
        unusedExpectDirectiveDiagnostics: diagnostics.map(({ code, message }) => ({ code, messageText: message })),
        directives: directives.map(({ generated: { end, start }, unused }) =>
          unused === undefined
            ? [0, 0, start, end, 0] as const
            : [
              unused.span.start,
              unused.span.end - unused.span.start,
              start,
              end,
              1,
              diagnostics.indexOf(unused)
            ] as const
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
  Diagnostic,
  SchemaTransformation.transform({
    decode: ({ code, length, messageText, start }) => ({
      _tag: "Diagnostic" as const,
      message: messageText,
      code,
      span: Span.make(start, start + length)
    }),
    encode: ({ code, message, span }) => ({
      messageText: message,
      start: span.start,
      length: span.end - span.start,
      code
    })
  })
))

const ProjectDiagnostic = Schema.Struct({
  path: Schema.Array(Schema.Union([Schema.String, Schema.Int])),
  messageText: Message,
  code: Schema.Int
}).pipe(Schema.decodeTo(
  OptionDiagnostic,
  SchemaTransformation.transform({
    decode: ({ code, messageText, path }) => ({ _tag: "OptionDiagnostic" as const, message: messageText, code, path }),
    encode: ({ code, message, path }) => ({ messageText: message, code, path })
  })
))

const output = {
  text: Schema.String,
  extension: Extension,
  mappings: Schema.Array(Mapping),
  diagnosticDirectives: Directives
}

/** Generated code. */
export const MappedOutput = Schema.Struct(output)
export type MappedOutput = typeof MappedOutput.Type

export const TransformResult = Schema.Struct({
  ...output,
  diagnostics: Schema.Array(FileDiagnostic),
  supplemental: Schema.Array(MappedOutput)
})
export type TransformResult = typeof TransformResult.Type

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
