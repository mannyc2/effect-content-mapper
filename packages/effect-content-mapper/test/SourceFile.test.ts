/**
 * Places in an original file, however a parser counts them.
 */
import { describe, expect, it } from "@effect/vitest"
import { SourceFile } from "effect-content-mapper/SourceFile"
import * as Span from "effect-content-mapper/Span"
import * as Array from "effect/Array"
import * as Schema from "effect/Schema"
import * as String from "effect/String"

const source = (text: string) => new SourceFile({ path: "/a.txt", text })

describe("matchAll", () => {
  it("says where a match and its groups are", () => {
    expect(source("A=1\nB=22").matchAll(/(?<name>\w)=(?<value>\d+)/)).toStrictEqual([
      {
        start: 0,
        end: 3,
        text: "A=1",
        groups: { name: { start: 0, end: 1, text: "A" }, value: { start: 2, end: 3, text: "1" } }
      },
      {
        start: 4,
        end: 8,
        text: "B=22",
        groups: { name: { start: 4, end: 5, text: "B" }, value: { start: 6, end: 8, text: "22" } }
      }
    ])
  })

  it("leaves out a group that did not take part", () => {
    const [match] = source("b").matchAll(/(?<first>a)|(?<second>b)/)
    expect(match?.groups).toStrictEqual({ first: undefined, second: { start: 0, end: 1, text: "b" } })
  })

  it("keeps the flags of the pattern", () => {
    expect(Array.map(source("a\nA").matchAll(/^a$/gim), ({ start }) => start)).toStrictEqual([0, 2])
  })

  it("looks only at the part it is given, and still says where that is in the file", () => {
    expect(source("a b c").matchAll(/^\w/, Span.make(2, 5))).toStrictEqual([
      { start: 2, end: 3, text: "b", groups: {} }
    ])
  })
})

describe("lines and characters", () => {
  // Three kinds of line endings, as editors count them.
  const text = "one\ntwo\r\nthree\rfour"

  it.each([
    ["o", 0, { line: 0, character: 0 }],
    ["w", 5, { line: 1, character: 1 }],
    ["h", 10, { line: 2, character: 1 }],
    ["f", 15, { line: 3, character: 0 }],
    ["", 19, { line: 3, character: 4 }]
  ])("of '%s' lead there and back", (piece, offset, position) => {
    expect(String.slice(text, offset, offset + piece.length)).toBe(piece)
    expect(source(text).positionAt(offset)).toStrictEqual(position)
    expect(source(text).offsetAt(position)).toBe(offset)
  })

  it.each([
    ["of a line", { line: 0, character: 99 }, 3],
    ["of a line with two characters for its ending", { line: 1, character: 99 }, 7],
    ["of the last line", { line: 3, character: 99 }, 19],
    ["of the file", { line: 99, character: 0 }, 19]
  ])("past the end %s become that end", (_, position, offset) => {
    expect(source(text).offsetAt(position)).toBe(offset)
  })
})

describe("fromUtf8Offset", () => {
  // Characters of one, two, three and four bytes. The last takes two places in a string.
  const text = "aé日😀!"

  it.each([
    [0, 0, "a"],
    [1, 1, "é"],
    [3, 2, "日"],
    [6, 3, "😀"],
    [10, 5, "!"],
    [11, 6, ""]
  ])("turns byte %i into index %i", (byte, index, character) => {
    expect(source(text).fromUtf8Offset(byte)).toBe(index)
    expect(String.slice(text, index, index + character.length)).toBe(character)
  })

  it.each([[4, 2], [5, 2], [7, 3], [9, 3]])("turns byte %i inside of a character into its index %i", (byte, index) => {
    expect(source(text).fromUtf8Offset(byte)).toBe(index)
  })

  it("turns a byte after the end into the end", () => {
    expect(source(text).fromUtf8Offset(99)).toBe(6)
  })
})

describe("clamp", () => {
  const file = source("😀bc")

  it.each([
    ["leaves a span inside the file alone", Span.make(2, 3), Span.make(2, 3)],
    ["cuts off what is after the end", Span.make(3, 9), Span.make(3, 4)],
    ["moves a span after the end to the end", Span.make(7, 9), Span.make(4, 4)],
    ["moves a span before the start to the start", Span.make(-3, -1), Span.make(0, 0)],
    ["empties a span that ends before it starts", Span.make(3, 2), Span.make(3, 3)],
    ["does not start or end inside a character", Span.make(1, 1), Span.make(0, 0)],
    ["rounds down", Span.make(2.9, 3.9), Span.make(2, 3)],
    ["takes what is not a number for the start", Span.make(NaN, NaN), Span.make(0, 0)]
  ])("%s", (_, span, expected) => {
    expect(file.clamp(span)).toStrictEqual(expected)
  })

  it("does not take the last character of one unit for half of another", () => {
    expect(source("\uffff").clamp(Span.at(1))).toStrictEqual(Span.at(1))
  })

  it.prop(
    "always gives a span that is inside the file",
    { text: Schema.String, span: Span.Span },
    ({ span, text }) => {
      const { end, start } = source(text).clamp(span)
      expect(start).toBeGreaterThanOrEqual(0)
      expect(end).toBeGreaterThanOrEqual(start)
      expect(end).toBeLessThanOrEqual(text.length)
    }
  )
})
