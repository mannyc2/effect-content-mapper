/**
 * Finding and showing where generated code comes from.
 */
import { describe, expect, it } from "@effect/vitest"
import * as Code from "effect-content-mapper/Code"
import * as Mapping from "effect-content-mapper/Mapping"
import { SourceFile } from "effect-content-mapper/SourceFile"
import * as Span from "effect-content-mapper/Span"
import * as Option from "effect/Option"
import * as Result from "effect/Result"

const source = (text: string) => new SourceFile({ path: "/a.txt", text })
const render = (code: Code.Code, file: SourceFile) => Result.getOrThrow(Code.render(code, file))
const annotate = (code: Code.Code, original: string) =>
  Mapping.annotate(render(code, source(original)), source(original))

describe("originalOffset", () => {
  // let userId = 1234;
  // 0   4        13   17
  const code = Code.make`let ${Code.alias("userId", Span.make(0, 7))} = ${Span.make(10, 14)};`
  const { mappings } = render(code, source("user-id = 1234"))

  it("is the same character for a copy", () => {
    expect(Mapping.originalOffset(mappings, 15)).toStrictEqual(Option.some(12))
  })

  it("is the start of the original for a name", () => {
    expect(Mapping.originalOffset(mappings, 8)).toStrictEqual(Option.some(0))
  })

  it.each([
    ["before every mapping", 0],
    ["between two mappings", 11],
    ["right after a mapping", 17],
    ["after the end", 99]
  ])("is nothing %s", (_, offset) => {
    expect(Mapping.originalOffset(mappings, offset)).toStrictEqual(Option.none())
  })
})

describe("annotate", () => {
  it("counts lines and columns of the original from zero", () => {
    expect(annotate(Code.make`let ${Span.make(4, 5)} = 1`, "# a\nb")).toBe(`let b = 1
    ^ 1:0 b`)
  })

  it("puts markers below the line they belong to", () => {
    expect(annotate(Code.make`let ${Span.make(0, 1)} = 1\nlet ${Span.make(2, 3)} = 2\n`, "a b")).toBe(`let a = 1
    ^ 0:0 a
let b = 2
    ^ 0:2 b
`)
  })

  it("marks the first line of a piece with several, and shows its line breaks", () => {
    expect(annotate(Code.make`x = ${Span.make(0, 9)}`, "one\r\ntwo\n")).toBe(`x = one
    ^^^ 0:0 one\\r\\ntwo\\n
two
`)
  })

  it("marks an empty piece with one caret", () => {
    expect(annotate(Code.make`x = ${Span.at(1)}`, "a")).toBe(`x = 
    ^ 0:1 `)
  })
})
