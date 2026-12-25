/**
 * What goes over the wire. Expected messages are JSON as TypeScript reads and writes it.
 */
import { describe, expect, it } from "@effect/vitest"
import * as Diagnostic from "effect-content-mapper/Diagnostic"
import * as Features from "effect-content-mapper/Features"
import type { HiddenErrors, Mapping } from "effect-content-mapper/Mapping"
import * as Protocol from "effect-content-mapper/Protocol"
import * as Span from "effect-content-mapper/Span"
import type { Rendered } from "effect-content-mapper/VirtualFile"
import { Extension } from "effect-content-mapper/VirtualFile"
import * as Array from "effect/Array"
import * as Effect from "effect/Effect"
import * as Order from "effect/Order"
import * as Record from "effect/Record"
import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import typescript from "typescript/schemas/contentmapper.schema.json" with { type: "json" }

/** A file without anything special about it. */
const plain: Rendered = {
  text: "export const userId = 42",
  extension: ".ts",
  mappings: [],
  hiddenErrors: [],
  diagnostics: [],
  supplemental: []
}

const mappingOf = (kind: Mapping["kind"], features = Features.all): Mapping => ({
  kind,
  generated: Span.make(13, 19),
  original: Span.make(0, 7),
  features
})

const send = Schema.encodeEffect(Protocol.TransformResult)
const receive = Schema.decodeEffect(Protocol.TransformResult)

describe("a transformed file", () => {
  it.effect("has all of its parts, also when they are empty", () =>
    Effect.gen(function*() {
      expect(yield* send(plain)).toStrictEqual({
        text: "export const userId = 42",
        extension: ".ts",
        mappings: [],
        diagnosticDirectives: { unusedExpectDirectiveDiagnostics: [], directives: [] },
        diagnostics: [],
        supplemental: []
      })
    }))

  it.effect("has supplemental files with the parts of generated code", () =>
    Effect.gen(function*() {
      const { supplemental } = yield* send({
        ...plain,
        supplemental: [{ text: "<p/>", extension: ".tsx", mappings: [], hiddenErrors: [] }]
      })
      expect(supplemental).toStrictEqual([{
        text: "<p/>",
        extension: ".tsx",
        mappings: [],
        diagnosticDirectives: { unusedExpectDirectiveDiagnostics: [], directives: [] }
      }])
    }))

  it("can have any extension that TypeScript knows", () => {
    expect(Extension.literals).toStrictEqual(typescript.definitions.MappedOutput.properties.extension.enum)
  })
})

describe("a mapping", () => {
  it.effect.each<[Mapping, typeof Protocol.Mapping.Encoded]>([
    [mappingOf("verbatim"), [13, 6, 0, 7, 0]],
    [mappingOf("atom"), [13, 6, 0, 7, 1]],
    [mappingOf("alias"), [13, 6, 0, 7, 2]]
  ])("is a tuple of starts, lengths and a kind: %j", ([mapping, tuple]) =>
    Effect.gen(function*() {
      const sent = yield* send({ ...plain, mappings: [mapping] })
      expect(sent.mappings).toStrictEqual([tuple])
      expect((yield* receive(sent)).mappings).toStrictEqual([mapping])
    }))

  it.effect("names its features when it does not have all", () =>
    Effect.gen(function*() {
      const limited = mappingOf("alias", Features.make("Hover", "Definition"))
      const sent = yield* send({ ...plain, mappings: [limited] })
      expect(sent.mappings).toStrictEqual([[13, 6, 0, 7, 2, 9]])
      expect((yield* receive(sent)).mappings).toStrictEqual([limited])
    }))
})

describe("hidden errors", () => {
  it.effect("are a range of generated code", () =>
    Effect.gen(function*() {
      const hiddenErrors = [{ generated: Span.make(4, 9), unused: undefined }]
      const sent = yield* send({ ...plain, hiddenErrors })
      expect(sent.diagnosticDirectives).toStrictEqual({
        unusedExpectDirectiveDiagnostics: [],
        directives: [[0, 0, 4, 9, 0]]
      })
      expect((yield* receive(sent)).hiddenErrors).toStrictEqual(hiddenErrors)
    }))

  it.effect("point at the diagnostic for when there are none, which is listed apart", () =>
    Effect.gen(function*() {
      const hiddenErrors: ReadonlyArray<HiddenErrors> = [
        { generated: Span.make(0, 3), unused: Diagnostic.make("Unused first", Span.make(100, 110), { code: 7 }) },
        { generated: Span.make(4, 5), unused: undefined },
        { generated: Span.make(6, 9), unused: Diagnostic.make("Unused second", Span.make(200, 210), { code: 8 }) }
      ]
      const sent = yield* send({ ...plain, hiddenErrors })
      expect(sent.diagnosticDirectives).toStrictEqual({
        unusedExpectDirectiveDiagnostics: [
          { code: 7, messageText: "Unused first" },
          { code: 8, messageText: "Unused second" }
        ],
        directives: [[100, 10, 0, 3, 1, 0], [0, 0, 4, 5, 0], [200, 10, 6, 9, 1, 1]]
      })
      expect((yield* receive(sent)).hiddenErrors).toStrictEqual(hiddenErrors)
    }))
})

describe("a diagnostic", () => {
  it.effect("has a start and a length", () =>
    Effect.gen(function*() {
      const diagnostics = [Diagnostic.make("Expected NAME=value", Span.make(4, 9), { code: 3 })]
      const sent = yield* send({ ...plain, diagnostics })
      expect(sent.diagnostics).toStrictEqual([{ messageText: "Expected NAME=value", start: 4, length: 5, code: 3 }])
      expect((yield* receive(sent)).diagnostics).toStrictEqual(diagnostics)
    }))

  it.effect.each<[string, string, string]>([
    ["is never empty, at which TypeScript 7.1 crashes", "", "Unknown error"],
    ["has no half characters, which TypeScript cannot read", "cut \ud83d", "cut \ufffd"]
  ])("%s", ([, message, expected]) =>
    Effect.gen(function*() {
      const sent = yield* send({ ...plain, diagnostics: [Diagnostic.make(message, Span.at(0))] })
      expect(sent.diagnostics[0]?.messageText).toBe(expected)
    }))
})

describe("an opened project", () => {
  it.effect("says which option is wrong", () =>
    Effect.gen(function*() {
      const project = {
        configIdentity: "abc",
        watchedFiles: ["/names.json"],
        optionDiagnostics: [new Diagnostic.OptionDiagnostic({ message: "Expected string", path: ["list", 0], code: 2 })]
      }
      const sent = yield* Schema.encodeEffect(Protocol.OpenProjectResult)(project)
      expect(sent).toStrictEqual({
        configIdentity: "abc",
        watchedFiles: ["/names.json"],
        optionDiagnostics: [{ messageText: "Expected string", path: ["list", 0], code: 2 }]
      })
      expect(yield* Schema.decodeEffect(Protocol.OpenProjectResult)(sent)).toStrictEqual(project)
    }))
})

describe("requests", () => {
  it("are those that TypeScript makes", () => {
    expect(Array.sort(Protocol.Rpcs.requests.keys(), Order.String)).toStrictEqual(
      Array.sort(Record.keys(typescript["x-methods"]), Order.String)
    )
  })

  it.each([...Protocol.Rpcs.requests])("need their parameters: %s", (_, { payloadSchema }) => {
    const payload: Schema.Decoder<unknown> = payloadSchema
    expect(Result.isFailure(Schema.decodeResult(payload)({}))).toBe(true)
  })
})
