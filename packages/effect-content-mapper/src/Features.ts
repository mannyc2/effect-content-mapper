/**
 * Which editor features may use a mapping.
 *
 * One piece of original text often appears several times in the generated code. Limiting each copy to the features it is
 * good for lets one answer hover and another answer go-to-definition. Diagnostics always use every mapping.
 */
import * as Array from "effect/Array"
import * as Schema from "effect/Schema"
import * as Struct from "effect/Struct"

/** The bits TypeScript gives them, in `SpanMapFeature`. */
const bits = {
  Hover: 1 << 0,
  SignatureHelp: 1 << 1,
  Completion: 1 << 2,
  Definition: 1 << 3,
  TypeDefinition: 1 << 4,
  Implementation: 1 << 5,
  References: 1 << 6,
  DocumentHighlights: 1 << 7,
  Rename: 1 << 8,
  CallHierarchy: 1 << 9,
  CodeActions: 1 << 10,
  Formatting: 1 << 11,
  InlayHints: 1 << 12,
  SemanticTokens: 1 << 13,
  FoldingRanges: 1 << 14,
  SelectionRanges: 1 << 15,
  LinkedEditing: 1 << 16,
  AutoInsert: 1 << 17,
  DocumentSymbols: 1 << 18,
  CodeLens: 1 << 19
} as const

export type Feature = keyof typeof bits

/** A set of features, as a bit mask. */
export const Features = Schema.Int.pipe(Schema.brand("effect-content-mapper/Features"))
export type Features = typeof Features.Type

export const make = (...features: ReadonlyArray<Feature>): Features =>
  Features.make(Array.reduce(features, 0, (mask, feature) => mask | bits[feature]))

/** What a mapping gets when nothing else is said. */
export const all: Features = make(...Struct.keys(bits))

/** The mapping still places diagnostics. */
export const none: Features = make()

/**
 * Features that lead somewhere.
 *
 * Use it for a second copy of an identifier that exists only to link usages, so it adds nothing to hover or completion.
 */
export const navigation: Features = make(
  "Definition",
  "TypeDefinition",
  "Implementation",
  "References",
  "DocumentHighlights",
  "Rename",
  "CallHierarchy"
)

export const except = (...features: ReadonlyArray<Feature>): Features => Features.make(all & ~make(...features))

export const intersection = (self: Features, that: Features): Features => Features.make(self & that)
