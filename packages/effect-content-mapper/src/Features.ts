/**
 * Which editor features may use a mapping.
 *
 * One piece of original text often appears several times in the generated code. Limiting each copy to the features it is
 * good for lets one answer hover and another answer go-to-definition. Diagnostics always use every mapping.
 */
import * as Schema from "effect/Schema"

/** In the order of TypeScript's `SpanMapFeature`, where each has the next bit. */
const names = [
  "Hover",
  "SignatureHelp",
  "Completion",
  "Definition",
  "TypeDefinition",
  "Implementation",
  "References",
  "DocumentHighlights",
  "Rename",
  "CallHierarchy",
  "CodeActions",
  "Formatting",
  "InlayHints",
  "SemanticTokens",
  "FoldingRanges",
  "SelectionRanges",
  "LinkedEditing",
  "AutoInsert",
  "DocumentSymbols",
  "CodeLens"
] as const

export type Feature = typeof names[number]

/** A set of features, stored as the bitmask TypeScript expects. */
export const Features = Schema.Int.pipe(Schema.brand("effect-content-mapper/Features"))
export type Features = typeof Features.Type

export const make = (...features: ReadonlyArray<Feature>): Features =>
  Features.make(features.reduce((mask, feature) => mask | 1 << names.indexOf(feature), 0))

/** What a mapping gets when nothing else is said. */
export const all: Features = make(...names)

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
