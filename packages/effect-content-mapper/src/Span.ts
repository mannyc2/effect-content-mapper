/**
 * Ranges in a file.
 */
import * as Schema from "effect/Schema"

/**
 * A half-open range of string indices, `[start, end)`.
 *
 * Most JavaScript parsers put `start` and `end` on their nodes, so a node can be passed wherever a `Span` is expected.
 */
export interface Span {
  readonly start: number
  readonly end: number
}

/** Accepts nonsense such as `NaN`, because an error must not get lost when the place it points at is wrong. */
export const Span: Schema.Codec<Span> = Schema.Struct({
  // @effect-diagnostics-next-line schemaNumber:off
  start: Schema.Number,
  // @effect-diagnostics-next-line schemaNumber:off
  end: Schema.Number
})

export const isSpan = Schema.is(Span)

export const make = (start: number, end: number): Span => ({ start, end })

/** An empty span, for generated code that belongs to a place rather than to text. */
export const at = (offset: number): Span => make(offset, offset)
