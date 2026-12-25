import { describe, it } from "@effect/vitest"
import { SourceFile, Span } from "effect-content-mapper"
import { Assert } from "effect/testing"
import * as Arbitrary from "../support/arbitrary.ts"

const source = (text: string) => new SourceFile.SourceFile({ path: "/a.txt", text })
/** Every offset, apart from the one inside of a line ending. */
const offsets = (file: SourceFile.SourceFile) =>
  Array.from({ length: file.text.length + 1 }, (_, offset) => offset)
    .filter((offset) => file.text.slice(offset - 1, offset + 1) !== "\r\n")

describe("positions", () => {
  it("count lines from zero, and end them like editors do", () => {
    const file = source("one\r\ntwo\nthree\rfour")
    const places = ["one", "two", "ree", "four"].map((text) => file.positionAt(file.text.indexOf(text)))
    Assert.equals(places, [
      { line: 0, character: 0 },
      { line: 1, character: 0 },
      { line: 2, character: 2 },
      { line: 3, character: 0 }
    ])
  })

  it.prop("convert to offsets and back", { file: Arbitrary.file }, ({ file }) => {
    for (const offset of offsets(file)) Assert.equals(file.offsetAt(file.positionAt(offset)), offset)
  })

  it.prop("agree with splitting the text into lines", { file: Arbitrary.file }, ({ file }) => {
    for (const offset of offsets(file)) {
      const lines = file.text.slice(0, offset).split(/\r\n|\n|\r/)
      Assert.equals(file.positionAt(offset), { line: lines.length - 1, character: lines.at(-1)!.length })
    }
  })

  it("become the end of the line or file when they are past it", () => {
    const file = source("ab\r\ncd")
    Assert.equals(file.offsetAt({ line: 0, character: 99 }), 2)
    Assert.equals(file.offsetAt({ line: 1, character: 99 }), 6)
    Assert.equals(file.offsetAt({ line: 99, character: 1 }), 6)
  })
})

describe("fromUtf8Offset", () => {
  it.prop("agrees with TextEncoder", { file: Arbitrary.file }, ({ file }) => {
    const encoder = new TextEncoder()
    for (const offset of offsets(file)) {
      if (file.clamp(Span.at(offset)).start !== offset) continue
      Assert.equals(file.fromUtf8Offset(encoder.encode(file.text.slice(0, offset)).length), offset)
    }
  })

  it("moves an offset inside a character to its start, and one after the end to the end", () => {
    const file = source("a😀")
    Assert.equals([0, 1, 2, 3, 4, 5, 99].map((_) => file.fromUtf8Offset(_)), [0, 1, 1, 1, 1, 3, 3])
  })
})

describe("clamp", () => {
  it.prop(
    "always returns a span TypeScript accepts, and leaves those alone",
    { file: Arbitrary.file, wild: Span.Span },
    ({ file, wild }) => {
      const span = file.clamp(wild)
      Assert.isTrue(0 <= span.start && span.start <= span.end && span.end <= file.text.length)
      const parts = [file.text.slice(0, span.start), file.slice(span), file.text.slice(span.end)]
      // Cutting a character in half makes two that were not there.
      Assert.equals(parts.reduce((sum, part) => sum + [...part].length, 0), [...file.text].length)
      Assert.equals(file.clamp(span), span)
    }
  )

  it("moves as little as possible", () => {
    const file = source("😀b")
    const clamp = (start: number, end: number) => Object.values(file.clamp(Span.make(start, end)))
    Assert.equals(
      [clamp(9, 10), clamp(-3, 2), clamp(2, 1), clamp(1, 3), clamp(NaN, NaN), clamp(2.9, 3)],
      [[3, 3], [0, 2], [2, 2], [0, 3], [0, 0], [2, 3]]
    )
  })
})

describe("matchAll", () => {
  const file = source("A=1\n#x\nB=2")

  it("gives matches and their groups a place", () => {
    const [first, comment, last] = file.matchAll(/^(?:#(?<comment>.*)|(?<name>\w+)=(?<value>\w+))$/m)
    Assert.equals(first?.text, "A=1")
    Assert.equals(comment?.groups, {
      comment: { start: 5, end: 6, text: "x" },
      name: undefined,
      value: undefined
    })
    Assert.equals(last, {
      start: 7,
      end: 10,
      text: "B=2",
      groups: { comment: undefined, name: { start: 7, end: 8, text: "B" }, value: { start: 9, end: 10, text: "2" } }
    })
  })

  it("can be limited to a part of the file", () => {
    Assert.equals(file.matchAll(/\w/gi, Span.make(5, 8)), [
      { start: 5, end: 6, text: "x", groups: {} },
      { start: 7, end: 8, text: "B", groups: {} }
    ])
  })
})
