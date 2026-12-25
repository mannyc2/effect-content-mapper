/**
 * Generated code and what TypeScript is told about it. Most tests compare a drawing of both: the code, and below it a
 * marker under every piece that comes from the original file, with the line, the column and the text it comes from.
 */
import { describe, expect, it } from "@effect/vitest"
import * as Code from "effect-content-mapper/Code"
import * as Diagnostic from "effect-content-mapper/Diagnostic"
import * as Features from "effect-content-mapper/Features"
import * as Mapping from "effect-content-mapper/Mapping"
import { SourceFile } from "effect-content-mapper/SourceFile"
import * as Span from "effect-content-mapper/Span"
import * as Array from "effect/Array"
import * as Codegen from "effect/Codegen"
import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import * as SchemaRepresentation from "effect/SchemaRepresentation"

const render = (code: Code.Code, original: string) =>
  Code.render(code, new SourceFile({ path: "/a.txt", text: original }))

const draw = (code: Code.Code, original: string) =>
  Mapping.annotate(Result.getOrThrow(render(code, original)), new SourceFile({ path: "/a.txt", text: original }))

/** The features of every mapping. */
const featuresOf = (code: Code.Code) =>
  Array.map(Result.getOrThrow(render(code, "abc")).mappings, (mapping) => mapping.features)

const hiddenErrorsOf = (code: Code.Code) => Result.getOrThrow(render(code, "abc")).hiddenErrors

describe("make", () => {
  it("keeps text as it is", () => {
    expect(draw(Code.make`const a = ${"b"} + ${1}`, "")).toBe("const a = b + 1")
  })

  it("copies the part of the original file that a span points at", () => {
    expect(draw(Code.make`let ${Span.make(5, 9)} = 0`, "name=port")).toBe(`let port = 0
    ^^^^ 0:5 port`)
  })

  it("takes the node of a parser for a span", () => {
    const node = { type: "Identifier", start: 1, end: 3, name: "bc" }
    expect(draw(Code.make`${node}!`, "abcd")).toBe(`bc!
^^ 0:1 bc`)
  })

  it("keeps the mappings of code inside code", () => {
    const value = Code.make`${Span.make(2, 3)} + 1`
    expect(draw(Code.make`x = ${value};`, "a=b")).toBe(`x = b + 1;
    ^ 0:2 b`)
  })

  it("writes the items of a list one after the other", () => {
    expect(draw(Code.make`${["a", [Code.make`b`, "c"]]}`, "")).toBe("abc")
  })

  it("replaces half of a character, which TypeScript cannot read", () => {
    expect(draw(Code.make`"${"\ud83d"}"`, "")).toBe(`"\ufffd"`)
  })
})

describe("join", () => {
  it("puts a separator between pieces", () => {
    expect(draw(Code.join([Span.make(0, 1), "b", "c"], ", "), "a")).toBe(`a, b, c
^ 0:0 a`)
  })

  it("is empty when there are no pieces", () => {
    expect(draw(Code.join([], ", "), "")).toBe("")
  })
})

describe("atom", () => {
  it("stands for a part of the original as a whole", () => {
    expect(draw(Code.make`x: ${Code.atom("number", Span.make(0, 2))}`, "42")).toBe(`x: number
   ^^^^^^ 0:0 42 (atom)`)
  })

  it("is no copy, even if its text is the same", () => {
    expect(draw(Code.make`x: ${Code.atom("number", Span.make(0, 6))}`, "number")).toBe(`x: number
   ^^^^^^ 0:0 number (atom)`)
  })
})

describe("alias", () => {
  it("gives another name to something in the original", () => {
    expect(draw(Code.make`const ${Code.alias("userId", Span.make(0, 7))}`, "user-id")).toBe(`const userId
      ^^^^^^ 0:0 user-id (alias)`)
  })

  it("is a copy if the name stays the same", () => {
    expect(draw(Code.make`const ${Code.alias("user", Span.make(0, 4))}`, "user")).toBe(`const user
      ^^^^ 0:0 user`)
  })
})

describe("neighbouring pieces", () => {
  it("become one if both copy what follows in the original, so that a selection can cover them", () => {
    expect(draw(Code.make`${Span.make(0, 2)}${Span.make(2, 4)}`, "abcd")).toBe(`abcd
^^^^ 0:0 abcd`)
  })

  it("stay apart if something was left out between them", () => {
    expect(draw(Code.make`${Span.make(0, 1)}${Span.make(2, 3)}`, "abc")).toBe(`ac
^ 0:0 a
 ^ 0:2 c`)
  })

  it("stay apart if something was put between them", () => {
    expect(draw(Code.make`${Span.make(0, 1)}+${Span.make(1, 2)}`, "ab")).toBe(`a+b
^ 0:0 a
  ^ 0:1 b`)
  })

  it("stay apart if the first is a name", () => {
    expect(draw(Code.make`${Code.alias("A", Span.make(0, 1))}${Span.make(1, 2)}`, "ab")).toBe(
      `Ab
^ 0:0 a (alias)
 ^ 0:1 b`
    )
  })

  it("stay apart if one stands for a place", () => {
    expect(draw(Code.make`${Code.atom("x=", Span.at(0))}${Span.make(0, 1)}`, "a")).toBe(
      `x=a
^^ 0:0  (atom)
  ^ 0:0 a`
    )
  })

  it("stay apart if the second is a name", () => {
    expect(draw(Code.make`${Span.make(0, 1)}${Code.alias("B", Span.make(1, 2))}`, "ab")).toBe(`aB
^ 0:0 a
 ^ 0:1 b (alias)`)
  })

  it("stay apart if editors may use them for different things", () => {
    const second = Code.withFeatures(Code.make`${Span.make(1, 2)}`, Features.none)
    expect(draw(Code.make`${Span.make(0, 1)}${second}`, "ab")).toBe(`ab
^ 0:0 a
 ^ 0:1 b`)
  })
})

describe("an empty copy", () => {
  const name = Code.alias("aB", Span.make(1, 4))

  it("is kept on its own, because that is where completion goes", () => {
    expect(draw(Code.make`f(${Span.at(1)})`, "()")).toBe(`f()
  ^ 0:1 `)
  })

  it("is dropped before a name, which it would hide", () => {
    expect(draw(Code.make`${Span.at(1)}${name}`, "(a-b)")).toBe(`aB
^^ 0:1 a-b (alias)`)
  })

  it("is dropped after a name, about which it says nothing new", () => {
    expect(draw(Code.make`${name}${Span.at(4)}`, "(a-b)")).toBe(`aB
^^ 0:1 a-b (alias)`)
  })
})

describe("withFeatures", () => {
  it("allows everything unless it is limited", () => {
    expect(featuresOf(Code.make`${Span.make(0, 1)}`)).toStrictEqual([Features.all])
  })

  it("limits every piece inside", () => {
    const code = Code.make`${Span.make(0, 1)}+${Code.atom("b", Span.make(1, 2))}`
    const hover = Features.make("Hover")
    expect(featuresOf(code.pipe(Code.withFeatures(hover)))).toStrictEqual([hover, hover])
  })

  it("leaves what both limits allow, when one is inside the other", () => {
    const code = Code.make`${Span.make(0, 1)}`.pipe(
      Code.withFeatures(Features.make("Hover", "Rename")),
      Code.withFeatures(Features.navigation)
    )
    expect(featuresOf(code)).toStrictEqual([Features.make("Rename")])
  })

  it("limits code whose errors are hidden too", () => {
    const code = Code.ignoreErrors(Code.make`${Span.make(0, 1)}`)
    expect(featuresOf(Code.withFeatures(code, Features.none))).toStrictEqual([Features.none])
  })
})

describe("hidden errors", () => {
  const unused = Diagnostic.make("Nothing is wrong here", Span.make(0, 1))

  it("cover the code that ignoreErrors was given", () => {
    const code = Code.make`a = ${Code.ignoreErrors(Code.make`bad`)};`
    expect(hiddenErrorsOf(code)).toStrictEqual([{ generated: Span.make(4, 7), unused: undefined }])
  })

  it("come with what expectErrors reports when there is nothing to hide", () => {
    const code = Code.make`a = ${Code.make`bad`.pipe(Code.expectErrors(unused))};`
    expect(hiddenErrorsOf(code)).toStrictEqual([{ generated: Span.make(4, 7), unused }])
  })

  it("inside of others are part of them, because TypeScript refuses to nest them", () => {
    const code = Code.make`a${Code.expectErrors(Code.make`b`, unused)}c`
    expect(hiddenErrorsOf(Code.ignoreErrors(code))).toStrictEqual([{ generated: Span.make(0, 3), unused: undefined }])
  })

  it("leave the mappings alone", () => {
    expect(draw(Code.make`(${Code.ignoreErrors(Code.make`${Span.make(1, 2)}`)})`, "abc")).toBe(`(b)
 ^ 0:1 b`)
  })
})

describe("inModule", () => {
  const Config = Codegen.importNamed("effect", "Config")

  it("puts the imports that the code uses in front", () => {
    const code = Code.make`export const port = ${Config}.Int("PORT")`.pipe(Code.inModule(new Codegen.Module()))
    expect(draw(code, "")).toBe(`import { Config } from "effect"
export const port = Config.Int("PORT")`)
  })

  it("renames an import that would hide a name from the file", () => {
    const code = Code.make`export const ${Span.make(0, 6)} = ${Config}.Int("Config")`
    expect(draw(Code.inModule(code, new Codegen.Module(["Config"])), "Config=1")).toBe(
      `import { Config as Config1 } from "effect"
export const Config = Config1.Int("Config")
             ^^^^^^ 0:0 Config`
    )
  })

  it("puts what the module declares in front, such as Effect schemas", () => {
    const module = new Codegen.Module()
    const { representation } = SchemaRepresentation.toRepresentation(Schema.Struct({ id: Schema.Int }).ast)
    const User = Option.getOrThrow(Option.fromNullishOr(module.addSchemas({ User: representation }).get("User")))
    expect(draw(Code.inModule(Code.make`export default Schema.Array(${User})`, module), "")).toBe(
      `import * as Schema from "effect/Schema"
export type User = { readonly "id": number }
export const User = Schema.Struct({ "id": Schema.Int })
export default Schema.Array(User)`
    )
  })

  it("puts what the module has besides at the end", () => {
    const module = new Codegen.Module()
    module.add(Codegen.code`export {}`)
    expect(draw(Code.inModule(Code.make`main()`, module), "")).toBe("main()\nexport {}")
  })

  it("finds imports in code whose errors are hidden", () => {
    const code = Code.ignoreErrors(Code.make`${Config}`).pipe(Code.inModule(new Codegen.Module()))
    expect(draw(code, "")).toBe(`import { Config } from "effect"\nConfig`)
  })

  it("leaves code alone that another module has written", () => {
    const inner = Code.make`${Config}\n`.pipe(Code.inModule(new Codegen.Module()))
    const outer = Code.make`${inner}${Codegen.importNamed("effect", "Schema")}`
    expect(draw(Code.inModule(outer, new Codegen.Module()), "")).toBe(`import { Schema } from "effect"
import { Config } from "effect"
Config
Schema`)
  })
})

describe("render", () => {
  it.each([
    ["ends after the file", 0, 4],
    ["starts before the file", -1, 1],
    ["ends before it starts", 2, 1],
    ["is not at a character", 0.5, 1],
    ["is not a number", NaN, 1]
  ])("fails for a span that %s", (_, start, end) => {
    const message = `The span [${start}, ${end}) is not inside /a.txt, or cuts a character in half`
    expect(render(Code.make`${Span.make(start, end)}`, "abc")).toStrictEqual(
      Result.fail(new Code.RenderError({ message }))
    )
  })

  it("fails for a span that cuts a character in half", () => {
    const message = "The span [0, 1) is not inside /a.txt, or cuts a character in half"
    expect(render(Code.atom("smile", Span.make(0, 1)), "😀")).toStrictEqual(
      Result.fail(new Code.RenderError({ message }))
    )
  })

  it.effect("fails with an error that can be caught by its tag", () =>
    Effect.gen(function*() {
      const message = yield* Effect.fromResult(render(Code.make`${Span.at(9)}`, "abc")).pipe(
        Effect.map(({ text }) => text),
        Effect.catchTag("RenderError", (error) => Effect.succeed(error.message))
      )
      expect(message).toContain("The span [9, 9)")
    }))

  it("fails for an import that no module has written", () => {
    const message = "Code from effect/Codegen needs Code.inModule around it"
    expect(render(Code.make`${Codegen.importNamed("effect", "Config")}`, "")).toStrictEqual(
      Result.fail(new Code.RenderError({ message }))
    )
  })
})

it("cannot be used in a plain template, where it would lose its mappings", () => {
  expect(() => Code.make`a`.toString()).toThrow(
    "Code cannot be converted to a string. Use it inside a Code.make template."
  )
})
