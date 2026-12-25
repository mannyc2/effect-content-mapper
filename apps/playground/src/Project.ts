/**
 * What someone writes in the page, and what their mapper makes of it.
 */
import { Schema } from "effect"
import { Protocol, Span } from "effect-content-mapper"

/** All four parts are text, because any of them may be wrong while someone writes it. */
export const Project = Schema.Struct({
  /** A TypeScript module that exports a mapper and its layer. */
  mapper: Schema.String,
  fileName: Schema.String,
  text: Schema.String,
  /** The mapper's `options` in `tsconfig.json`, as JSON. */
  options: Schema.String
})
export type Project = typeof Project.Type

/** Something that is wrong with one of the parts. */
export const Problem = Schema.Struct({
  part: Schema.Literals(["mapper", "text", "options"]),
  message: Schema.String,
  /** Nothing if it is about the part as a whole. */
  span: Schema.NullOr(Span.Span)
})
export type Problem = typeof Problem.Type

export const GeneratedFile = Schema.Struct({
  name: Schema.String,
  text: Schema.String,
  mappings: Schema.Array(Schema.toType(Protocol.Mapping))
})
export type GeneratedFile = typeof GeneratedFile.Type

export const Output = Schema.Struct({
  files: Schema.Array(GeneratedFile),
  problems: Schema.Array(Problem),
  /** What the mapper logged and printed. */
  printed: Schema.Array(Schema.String)
})
export type Output = typeof Output.Type
