/**
 * Errors that a mapper reports, in a file and in `tsconfig.json`.
 */
import { describe, expect, it } from "@effect/vitest"
import * as Diagnostic from "effect-content-mapper/Diagnostic"
import * as Span from "effect-content-mapper/Span"
import * as Effect from "effect/Effect"

describe("make", () => {
  it("gives a diagnostic the code 1, as in `error env1`", () => {
    expect(Diagnostic.make("Expected NAME=value", Span.make(0, 4)).code).toBe(1)
  })

  it("takes another code", () => {
    expect(Diagnostic.make("Expected NAME=value", Span.make(0, 4), { code: 7 }).code).toBe(7)
  })

  it("keeps only the range of a parser's node", () => {
    const node = { type: "Identifier", start: 0, end: 4, parent: { type: "Program" } }
    expect(Diagnostic.make("Unknown name", node).span).toStrictEqual({ start: 0, end: 4 })
  })

  it("refuses a code that TypeScript has no room for", () => {
    expect(() => Diagnostic.make("", Span.at(0), { code: 2 ** 31 })).toThrow("Schema validation failed")
  })
})

it.effect("both can be caught by their tags", () =>
  Effect.gen(function*() {
    const inFile = Effect.fail(Diagnostic.make("Expected }}", Span.at(0))).pipe(
      Effect.catchTag("Diagnostic", ({ message }) => Effect.succeed(message))
    )
    expect(yield* inFile).toBe("Expected }}")
    const inConfig = Effect.fail(new Diagnostic.OptionDiagnostic({ message: "Too small" })).pipe(
      Effect.catchTag("OptionDiagnostic", ({ message }) => Effect.succeed(message))
    )
    expect(yield* inConfig).toBe("Too small")
  }))

describe("OptionDiagnostic", () => {
  it("names the option it is about", () => {
    const diagnostic = new Diagnostic.OptionDiagnostic({ message: "Expected string", path: ["secrets", 0] })
    expect(diagnostic.toString()).toBe("options.secrets.0: Expected string")
  })

  it("is about all options unless it names one", () => {
    const diagnostic = new Diagnostic.OptionDiagnostic({ message: "No license" })
    expect(diagnostic.toString()).toBe("options: No license")
  })
})
