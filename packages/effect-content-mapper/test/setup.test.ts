import { expect, it } from "@effect/vitest"
import * as Diagnostic from "effect-content-mapper/Diagnostic"
import * as Span from "effect-content-mapper/Span"
import * as Result from "effect/Result"

const unknownName = Diagnostic.make("Unknown name", Span.make(0, 4))

it("compares what errors say, wherever they are", () => {
  const missingValue = Diagnostic.make("Missing value", Span.make(0, 4))
  expect(unknownName).not.toStrictEqual(missingValue)
  expect([unknownName]).not.toStrictEqual([missingValue])
  expect(Result.fail(unknownName)).not.toStrictEqual(Result.fail(missingValue))
})

it("compares the other properties of errors", () => {
  expect(unknownName).toStrictEqual(Diagnostic.make("Unknown name", Span.make(0, 4)))
  expect(unknownName).not.toStrictEqual(Diagnostic.make("Unknown name", Span.make(0, 5)))
})
