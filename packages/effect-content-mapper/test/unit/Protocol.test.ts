import { describe, it } from "@effect/vitest"
import { Arbitrary, Effect, JsonSchema, Schema, SchemaRepresentation } from "effect"
import { Code, Diagnostic, Features, Protocol, SourceFile, Span, VirtualFile } from "effect-content-mapper"
import { Assert } from "effect/testing"
import typescript from "typescript/schemas/contentmapper.schema.json" with { type: "json" }
import * as Example from "../support/arbitrary.ts"

const { MappedOutput, OpenProjectParams, TransformResult } = typescript.definitions
const definitions = {
  ...typescript.definitions,
  // Merged, because the two parts of its `allOf` would each reject the keys of the other once they are closed.
  TransformResult: {
    ...MappedOutput,
    properties: { ...MappedOutput.properties, ...TransformResult.allOf[1]!.properties }
  },
  // The published schema does not say what this is.
  OpenProjectParams: {
    ...OpenProjectParams,
    properties: { ...OpenProjectParams.properties, compilerOptions: { type: "object" } }
  }
}

const output = Arbitrary.map(Example.pieces, ({ file, pieces }) => Example.assemble(file, pieces).render(file))
/** Empty messages and half characters are the only things that change on the way. */
const isPlain = (value: unknown) => !/\\ud|"message":""/.test(JSON.stringify(value))

/** Part of the schema TypeScript publishes, optionally without room for keys it does not mention. */
const official = (schema: JsonSchema.JsonSchema, additionalProperties: boolean) => {
  const { ast } = SchemaRepresentation.fromJsonSchemaDocument(
    JsonSchema.fromSchemaDraft07({ definitions, ...schema }),
    {
      // The only pattern says that a mapper's name is not blank, which TypeScript explains well enough.
      patterns: "ignore",
      onEnter: ({ if: _, then: _then, ...definition }) =>
        "properties" in definition ? { ...definition, additionalProperties } : definition
    }
  )
  return Schema.make<Schema.Codec<unknown>>(ast)
}

const methods = Object.entries(typescript["x-methods"])

describe("Rpcs", () => {
  it("has the methods TypeScript calls", () => {
    Assert.sameMembers([...Protocol.Rpcs.requests.keys()], methods.map(([method]) => method))
  })

  for (const [method, { params, result }] of methods) {
    const rpc = Protocol.Rpcs.requests.get(method)!
    const payload: Schema.Codec<unknown, unknown> = rpc.payloadSchema
    const success: Schema.Codec<unknown, unknown> = rpc.successSchema

    it.effect.prop(
      `${method} accepts every request the published schema allows`,
      { request: official(params, true) },
      ({ request }) => Schema.decodeUnknownEffect(payload)(request)
    )

    it.effect(`${method} refuses a request without parameters`, () => Effect.flip(Schema.decodeEffect(payload)({})))

    it.effect.prop(
      `${method} only sends answers the published schema allows, and loses nothing`,
      { answer: Arbitrary.filter(method === "transform" ? output : Arbitrary.schema(success), isPlain) },
      Effect.fnUntraced(function*({ answer }) {
        const json = JSON.parse(JSON.stringify(yield* Schema.encodeEffect(success)(answer)))
        yield* Schema.decodeUnknownEffect(official(result, false), { onExcessProperty: "error" })(json)
        Assert.equals(yield* Schema.decodeUnknownEffect(success)(json), answer)
      })
    )
  }
})

it.effect("never sends a message that TypeScript cannot read or that makes it crash", () =>
  Effect.gen(function*() {
    const send = Effect.fnUntraced(function*(message: string) {
      const problem = new Diagnostic.Diagnostic({ message, span: Span.at(0) })
      const file = VirtualFile.make(".ts", Code.make``.expectErrors(problem)).withDiagnostics([problem])
      const { diagnosticDirectives, diagnostics } = yield* Schema.encodeEffect(Protocol.TransformResult)(
        file.render(new SourceFile.SourceFile({ path: "/a", text: "" }))
      )
      const { optionDiagnostics } = yield* Schema.encodeEffect(Protocol.OpenProjectResult)({
        configIdentity: "",
        watchedFiles: [],
        optionDiagnostics: [new Diagnostic.OptionDiagnostic({ message })]
      })
      const all = [...diagnosticDirectives.unusedExpectDirectiveDiagnostics, ...diagnostics, ...optionDiagnostics]
      return all.map((_) => _.messageText)
    })
    Assert.equals(yield* send("cut 😀".slice(0, -1)), ["cut \ufffd", "cut \ufffd", "cut \ufffd"])
    Assert.equals(yield* send(""), ["Unknown error", "Unknown error", "Unknown error"])
  }))

it("knows every kind of file TypeScript does", () => {
  Assert.equals<ReadonlyArray<string>>(Protocol.Extension.literals, MappedOutput.properties.extension.enum)
})

describe("Features", () => {
  it("has the bits TypeScript gives them", () => {
    const named = definitions.SpanMapFeature.anyOf.flatMap((_) => _.title === undefined ? [] : [_])
    for (const { const: bit, title } of named) {
      const features = title === "All"
        ? Features.all
        : title === "None"
        ? Features.none
        : Features.make(title as Features.Feature)
      Assert.equals(features, bit, title)
    }
  })

  it("can be described by what they leave out", () => {
    Assert.equals(Features.except("Hover", "Rename"), Features.all - Features.make("Hover", "Rename"))
  })
})
