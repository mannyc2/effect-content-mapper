/**
 * Sets of editor features, which TypeScript takes as bits.
 */
import { describe, expect, it } from "@effect/vitest"
import * as Features from "effect-content-mapper/Features"
import * as Array from "effect/Array"
import * as Record from "effect/Record"
import typescript from "typescript/schemas/contentmapper.schema.json" with { type: "json" }

describe("make", () => {
  it("knows all features that TypeScript has, by the same bits", () => {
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
    const published = Record.fromEntries(Array.map(
      Array.filter(typescript.definitions.SpanMapFeature.anyOf, ({ title }) => title !== undefined),
      ({ const: bits, title }) => [`${title}`, bits]
    ))
    expect({
      ...Record.fromIterableWith(names, (name) => [name, Features.make(name)]),
      None: Features.none,
      All: Features.all
    }).toStrictEqual(published)
  })

  it("combines features", () => {
    expect(Features.make("Hover", "Completion")).toBe(1 + 4)
  })
})

describe("except", () => {
  it("is everything else", () => {
    expect(Features.except("Hover", "Completion")).toBe(Features.all - 1 - 4)
  })
})

describe("intersection", () => {
  it("is what both allow", () => {
    expect(Features.intersection(Features.make("Hover", "Rename"), Features.make("Rename", "Completion"))).toBe(
      Features.make("Rename")
    )
  })
})

describe("navigation", () => {
  it("leads to other places and renames them", () => {
    expect(Features.navigation).toBe(Features.make(
      "Definition",
      "TypeDefinition",
      "Implementation",
      "References",
      "DocumentHighlights",
      "Rename",
      "CallHierarchy"
    ))
  })
})
