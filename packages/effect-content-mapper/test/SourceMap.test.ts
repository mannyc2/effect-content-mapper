/**
 * Reading and writing the `mappings` of source maps, as ECMA-426 defines them.
 */
import { describe, expect, it } from "@effect/vitest"
import standard from "@tc39/source-map-tests/interpreting/source-map-spec.json" with { type: "json" }
import * as SourceMap from "effect-content-mapper/SourceMap"
import * as Array from "effect/Array"
import * as Effect from "effect/Effect"
import { EncodingError } from "effect/encoding/EncodingError"
import * as Option from "effect/Option"
import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import * as String from "effect/String"

const decode = (mappings: string) => Result.getOrThrow(SourceMap.decode(mappings))

/** The largest number there is room for. */
const most = 2 ** 31 - 1

describe("the standard's own tests", () => {
  const SourceMapFile = Schema.fromJsonString(Schema.Struct({
    mappings: Schema.String,
    names: Schema.Array(Schema.String),
    sources: Schema.Array(Schema.NullOr(Schema.String))
  }))

  /** Those about `mappings`. The others are about the JSON around it. */
  const cases = Array.flatMap(
    standard.tests,
    ({ name, sourceMapFile, sourceMapIsValid, testActions }) =>
      /^((in)?valid)?(vlq|mapping|basic)/i.test(name) && !String.endsWith(name, "OutOfBounds")
        ? Array.map(Option.toArray(Schema.decodeOption(SourceMapFile)(sourceMapFile.content)), (file) => ({
          ...file,
          name,
          isValid: sourceMapIsValid,
          lookups: Array.flatMap(
            [...testActions],
            (action) => "generatedLine" in action ? [action] : []
          )
        }))
        : []
  )

  it.each(Array.filter(cases, ({ isValid }) => !isValid))("refuse $name", ({ mappings }) => {
    expect(Result.isFailure(SourceMap.decode(mappings))).toBe(true)
  })

  it.each(Array.filter(cases, ({ isValid }) => isValid))("accept $name", ({ mappings }) => {
    expect(Result.isSuccess(SourceMap.decode(mappings))).toBe(true)
  })

  it.each(Array.filter(cases, ({ lookups }) => lookups.length > 0))("find places in $name", (file) => {
    for (
      const { generatedColumn, generatedLine, mappedName, originalColumn, originalLine, originalSource } of file.lookups
    ) {
      const segment = Option.getOrUndefined(
        Array.findLast(decode(file.mappings), ({ column, line }) => line === generatedLine && column <= generatedColumn)
      )
      expect([
        file.sources[segment?.source ?? -1] ?? null,
        segment?.originalLine ?? null,
        segment?.originalColumn ?? null,
        file.names[segment?.name ?? -1] ?? null
      ]).toStrictEqual([originalSource, originalLine, originalColumn, mappedName])
    }
  })
})

describe("decode and encode", () => {
  it.each<[string, string, ReadonlyArray<SourceMap.Segment>]>([
    ["an empty source map", "", []],
    ["code that comes from nowhere", "I", [{ line: 0, column: 4 }]],
    ["a place in the original", "ICEG", [{ line: 0, column: 4, source: 1, originalLine: 2, originalColumn: 3 }]],
    ["another name in the original", "ICEGK", [
      { line: 0, column: 4, source: 1, originalLine: 2, originalColumn: 3, name: 5 }
    ]],
    ["lines without anything", ";;C", [{ line: 2, column: 1 }]],
    ["the distance to the segment before, which can be negative", "IAKQ,KAAN", [
      { line: 0, column: 4, source: 0, originalLine: 5, originalColumn: 8 },
      { line: 0, column: 9, source: 0, originalLine: 5, originalColumn: 2 }
    ]],
    ["a column that starts over in each line, unlike all others", "IAKQ;IACA", [
      { line: 0, column: 4, source: 0, originalLine: 5, originalColumn: 8 },
      { line: 1, column: 4, source: 0, originalLine: 6, originalColumn: 8 }
    ]],
    ["the largest number of one digit, and the smallest of two", "e;gB", [
      { line: 0, column: 15 },
      { line: 1, column: 16 }
    ]],
    ["the largest number", "+/////D", [{ line: 0, column: most }]]
  ])("agree on %s", (_, mappings, segments) => {
    expect(decode(mappings)).toStrictEqual(segments)
    expect(SourceMap.encode(segments)).toBe(mappings)
  })

  const Place = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: most }))
  const Original = { source: Place, originalLine: Place, originalColumn: Place }
  const Segments = Schema.Array(Schema.Union([
    Schema.Struct({ line: Schema.Literals([0, 1, 2, 9]), column: Place }),
    Schema.Struct({ line: Schema.Literals([0, 1, 2, 9]), column: Place, ...Original }),
    Schema.Struct({ line: Schema.Literals([0, 1, 2, 9]), column: Place, ...Original, name: Place })
  ]))

  it.prop("lose nothing but the order", { segments: Segments }, ({ segments }) => {
    const decoded = decode(SourceMap.encode(segments))
    expect(decoded).toHaveLength(segments.length)
    expect(decoded).toEqual(expect.arrayContaining([...segments]))
  })
})

describe("decode", () => {
  it("puts segments in the order of the generated code", () => {
    expect(decode("K,F")).toStrictEqual([{ line: 0, column: 3 }, { line: 0, column: 5 }])
  })

  it("takes any number of zeros at the end of a number", () => {
    expect(decode(`i${String.repeat("g", 300)}A`)).toStrictEqual([{ line: 0, column: 1 }])
  })

  it.each([
    ["is empty", "A,,A"],
    ["is missing after a comma", "A,"],
    ["is missing before a comma", ",A"],
    ["has two numbers", "AA"],
    ["has three numbers", "AAA"],
    ["has six numbers", "AAAAAA"],
    ["has a number that does not end", "g"],
    ["has a letter that does not count", "A!"],
    ["has a letter outside of ASCII", "é"],
    ["starts before the line", "D"],
    ["starts before the original file", "AAAD"],
    ["starts after the largest number", "ggggggE"],
    ["starts at a number that is too large on its own", "gggggggggB"],
    ["adds up to more than the largest number", "+/////D,C"]
  ])("refuses a segment that %s", (_, mappings) => {
    expect(Result.isFailure(SourceMap.decode(mappings))).toBe(true)
  })

  it("says which segment is wrong, and where", () => {
    expect(SourceMap.decode("AAAA;AAAA,AA,AAAA")).toStrictEqual(Result.fail(
      new EncodingError({
        module: "SourceMap",
        kind: "Decode",
        input: "AAAA;AAAA,AA,AAAA",
        message: `Invalid segment "AA" at 10`
      })
    ))
  })

  it("does not read on into a source map from before", () => {
    decode("AAAA,AAAA;AAAA")
    expect(decode("C")).toStrictEqual([{ line: 0, column: 1 }])
  })
})

describe("encode", () => {
  it("puts segments in the order of the generated code", () => {
    expect(SourceMap.encode([{ line: 1, column: 2 }, { line: 0, column: 5 }, { line: 1, column: 1 }])).toBe("K;C,C")
  })
})

describe("a large source map", () => {
  // Those that fit into one megabyte are read and written in memory that is there already.
  it.each([2 ** 20 - 38, 2 ** 20 - 37, 2 ** 20 - 36, 2 ** 20, 2 ** 21])("with %i lines is like any other", (line) => {
    const mappings = `${String.repeat(";", line)}A,${String.repeat("+/////D", 5)}`
    const segments = [
      { line, column: 0 },
      { line, column: most, source: most, originalLine: most, originalColumn: most, name: most }
    ]
    expect(decode(mappings)).toStrictEqual(segments)
    expect(SourceMap.encode(segments) === mappings).toBe(true)
  })
})

describe("Mappings", () => {
  const Json = Schema.fromJsonString(Schema.Struct({ mappings: SourceMap.Mappings }))
  const value = { mappings: [{ line: 1, column: 0, source: 0, originalLine: 0, originalColumn: 1 }] }

  it.effect("reads segments from the JSON around them", () =>
    Effect.gen(function*() {
      expect(yield* Schema.decodeEffect(Json)(`{"mappings":";AAAC"}`)).toStrictEqual(value)
    }))

  it.effect("writes segments into the JSON around them", () =>
    Effect.gen(function*() {
      expect(yield* Schema.encodeEffect(Json)(value)).toBe(`{"mappings":";AAAC"}`)
    }))

  it.effect("says where a wrong segment is", () =>
    Effect.gen(function*() {
      const error = yield* Effect.flip(Schema.decodeEffect(Json)(`{"mappings":"A,AA"}`))
      expect(error.message).toBe(`Invalid segment "AA" at 2\n  at ["mappings"]`)
    }))

  it.effect("refuses to write anything but segments", () =>
    Effect.gen(function*() {
      const error = yield* Effect.flip(Schema.encodeUnknownEffect(Json)({ mappings: "A" }))
      expect(error.message).toContain(`at ["mappings"]`)
    }))
})
