import { describe, it } from "@effect/vitest"
import { Cause, Codegen, Schema, SchemaRepresentation } from "effect"
import { Code, ContentMapperClient, Features, SourceFile, Span } from "effect-content-mapper"
import { Assert } from "effect/testing"
import * as Arbitrary from "../support/arbitrary.ts"

const source = (text: string) => new SourceFile.SourceFile({ path: "/a.txt", text })
const render = (code: Code.Code, text: string) => ({ ...code.render(source(text)), extension: ".ts" as const })
/** Generated code with its mappings drawn underneath, which reads better than offsets. */
const draw = (code: Code.Code, text: string) =>
  ContentMapperClient.annotate(render(code, text), source(text)).split("\n")
const refuses = (thunk: () => unknown, message: string) =>
  Assert.includes(Assert.throws(thunk, Cause.IllegalArgumentError).message, message)

describe("make", () => {
  it("copies spans, and maps atoms and aliases to theirs", () => {
    const code = Code.make`const ${Code.alias("userId", Span.make(0, 7))} = ${Span.make(9, 11)} as ${
      Code.atom("number", Span.make(9, 11))
    }`
    Assert.equals(draw(code, "user-id: 42"), [
      "const userId = 42 as number",
      "      ^^^^^^ 0:0 user-id (alias)",
      "               ^^ 0:9 42",
      "                     ^^^^^^ 0:9 42 (atom)"
    ])
  })

  it("takes parser nodes, numbers, nested arrays and other code", () => {
    const node = { type: "Identifier", start: 1, end: 3, name: "bc" }
    Assert.equals(draw(Code.make`${[1, [node, Code.make`,`]]}!`, "abcd"), ["1bc,!", " ^^ 0:1 bc"])
  })

  it("does not hold on to parser nodes, which may be large", () => {
    const code = Code.make`${Object.assign(Span.make(0, 1), { parent: "everything else" })}`
    Assert.notIncludes(JSON.stringify(code), "everything else")
  })
})

describe("join", () => {
  it("puts separators between pieces only", () => {
    Assert.equals(draw(Code.join(["a", Span.make(0, 1), "c"], ", "), "b"), ["a, b, c", "   ^ 0:0 b"])
    Assert.equals(draw(Code.join([], ", "), ""), [""])
  })
})

describe("render", () => {
  it.prop("gives every piece the place and meaning it has on its own", { example: Arbitrary.pieces }, ({ example }) => {
    const { file } = example
    const pieces = example.pieces.map((piece) => Arbitrary.build(file, piece))
    const output = Code.join(pieces.map((_) => _.code), "").render(file)
    Assert.equals(output.text, pieces.map((_) => _.text).join(""))
    Assert.equals(
      Array.from({ length: output.text.length }, (_, index) => {
        const mapping = output.mappings.find(({ generated }) => generated.start <= index && index < generated.end)
        return mapping && {
          kind: mapping.kind,
          features: mapping.features,
          original: mapping.kind === "verbatim"
            ? mapping.original.start + index - mapping.generated.start
            : mapping.original
        }
      }),
      pieces.flatMap(({ features, kind, span, text }) =>
        Array.from(
          { length: text.length },
          (_, index) =>
            kind === "text" ? undefined : { kind, features, original: kind === "verbatim" ? span.start + index : span }
        )
      )
    )
    let end = 0
    Assert.equals(
      output.diagnosticDirectives,
      pieces.flatMap(({ errors, text, unused }) => {
        const generated = Span.make(end, end += text.length)
        return errors === "report" ? [] : [{ generated, unused }]
      })
    )
  })

  // The checks in `tsc/internal/spanmap/spanmap.go`. TypeScript rejects a whole response over one mistake.
  it.prop("only makes mappings TypeScript accepts", { example: Arbitrary.pieces }, ({ example: { file, pieces } }) => {
    const { mappings, text } = Arbitrary.assemble(file, pieces).render(file)
    let end = 0
    for (const { generated, kind, original } of mappings) {
      Assert.isTrue(end <= generated.start && generated.start <= generated.end && generated.end <= text.length)
      Assert.isTrue(0 <= original.start && original.start <= original.end && original.end <= file.text.length)
      if (kind === "verbatim") Assert.equals(text.slice(generated.start, generated.end), file.slice(original))
      end = generated.end
    }
  })

  it("joins neighbouring copies, so that a selection can cross the seam", () => {
    Assert.equals(draw(Code.make`${Span.make(0, 2)}${Span.make(2, 4)}${Span.make(1, 2)}`, "abcd"), [
      "abcdb",
      "^^^^ 0:0 abcd",
      "    ^ 0:1 b"
    ])
    // Not when something comes between them, or when they are not of the same kind or for the same features.
    Assert.equals(draw(Code.make`${Span.make(0, 1)}+${Span.make(1, 2)}`, "ab"), ["a+b", "^ 0:0 a", "  ^ 0:1 b"])
    const alias = Code.alias("B", Span.make(1, 2))
    Assert.equals(draw(Code.make`${Span.make(0, 1)}${alias}`, "ab"), ["aB", "^ 0:0 a", " ^ 0:1 b (alias)"])
    const hover = Code.make`${Span.make(1, 2)}`.withFeatures(Features.make("Hover"))
    Assert.equals(draw(Code.make`${Span.make(0, 1)}${hover}`, "ab"), ["ab", "^ 0:0 a", " ^ 0:1 b"])
  })

  it("drops empty copies that a neighbour covers, because they would hide its name, and keeps the others", () => {
    const name = Code.alias("xY", Span.make(1, 4))
    const covered = ["xY", "^^ 0:1 x-y (alias)"]
    Assert.equals(draw(Code.make`${Span.at(1)}${name}`, "(x-y)"), covered)
    Assert.equals(draw(Code.make`${name}${Span.at(4)}`, "(x-y)"), covered)
    // Where completion goes in an expression that has not been written yet.
    Assert.equals(draw(Code.make`f(${Span.at(1)})`, "()"), ["f()", "  ^ 0:1 "])
    Assert.equals(draw(Code.make`${Span.at(0)}${name}`, "(x-y)"), ["xY", "^ 0:0 ", "^^ 0:1 x-y (alias)"])
  })

  it("replaces half characters in every piece, because no mapping may start or end inside a character", () => {
    const [half = "", otherHalf = ""] = "😀".split("")
    const { mappings, text } = render(Code.make`${half}${Code.alias(otherHalf, Span.make(0, 1))}${otherHalf}`, "a")
    Assert.equals(text, "\ufffd\ufffd\ufffd")
    Assert.equals(mappings.map((_) => _.generated), [Span.make(1, 2)])
  })

  it("refuses spans that are not part of the file", () => {
    const { text } = source("abc😀")
    for (const [start, end] of [[0, 6], [2, 1], [-1, 1], [0.5, 1], [NaN, 1], [0, 4], [4, 5]] as const) {
      refuses(
        () => render(Code.atom("x", Span.make(start, end)), text),
        `The span [${start}, ${end}) is not inside /a.txt`
      )
    }
  })
})

describe("withFeatures", () => {
  it("leaves what every limit around a mapping allows", () => {
    const code = Code.make`a${Span.make(0, 1)}`
      .withFeatures(Features.make("Hover", "Rename"))
      .withFeatures(Features.navigation)
    Assert.equals(render(code, "b").mappings.map((_) => _.features), [Features.make("Rename")])
  })
})

describe("ignoreErrors", () => {
  it("cannot be nested, which TypeScript would reject", () => {
    refuses(() => Code.make`a${Code.make`b`.ignoreErrors()}`.ignoreErrors(), "cannot be nested")
  })
})

describe("inModule", () => {
  const Config = Codegen.importNamed("effect", "Config")

  it("adds imports and renames those that clash with a name from the file", () => {
    const code = Code.make`export const ${Span.make(0, 6)} = ${Config}.Int("Config")`.inModule(
      new Codegen.Module(["Config"])
    )
    Assert.equals(draw(code, "Config=1"), [
      `import { Config as Config1 } from "effect"`,
      `export const Config = Config1.Int("Config")`,
      `             ^^^^^^ 0:0 Config`
    ])
  })

  it("finds every kind of fragment, at any depth", () => {
    const nested = Code.make`${[[Code.make`${Config}`.withFeatures(Features.none).ignoreErrors()]]} ${Codegen
      .code`${Config}.Int`} ${Codegen.deferred((render) => `${render(Config)}.URL`)}`
    Assert.equals(draw(nested.inModule(new Codegen.Module()), ""), [
      `import { Config } from "effect"`,
      "Config Config.Int Config.URL"
    ])
  })

  it("puts what the module declares, such as Effect schemas, in front", () => {
    const module = new Codegen.Module()
    const { references, representation } = SchemaRepresentation.toRepresentation(Schema.Struct({ id: Schema.Int }).ast)
    const User = module.addSchemas({ User: representation }, { references }).get("User")!
    const lines = draw(Code.make`export const ${Span.make(0, 5)} = Schema.Array(${User})`.inModule(module), "users")
    Assert.contains(lines, `import * as Schema from "effect/Schema"`)
    Assert.includes(lines.join("\n"), "export const User = Schema.Struct(")
    Assert.equals(lines.slice(-2), ["export const users = Schema.Array(User)", "             ^^^^^ 0:0 users"])
  })

  it("puts the rest of the module at the end, and keeps nested modules apart", () => {
    const inner = Code.make`${Config}\n`.inModule(new Codegen.Module())
    const outer = Code.make`${inner}${Config}`.inModule(new Codegen.Module(["Config"]).add("// end"))
    Assert.equals(draw(outer, ""), [
      `import { Config as Config1 } from "effect"`,
      `import { Config } from "effect"`,
      "Config",
      "Config1",
      "// end"
    ])
  })

  it("is required by code with a fragment", () => {
    refuses(() => render(Code.make`${Config}`, ""), "needs inModule around it")
  })
})

describe("ContentMapperClient.annotate", () => {
  it.prop("marks every mapping, whatever the line endings are", { example: Arbitrary.pieces }, ({ example }) => {
    const { file, pieces } = example
    const output = Arbitrary.assemble(file, pieces).render(file)
    const lines = ContentMapperClient.annotate(output, file).split("\n")
    Assert.equals(lines.length, output.text.split(/\r\n|\n|\r/).length + output.mappings.length)
  })

  it("marks the first line of a piece, and shows line breaks of the original", () => {
    Assert.equals(draw(Code.make`(${Span.make(0, 6)}, ${Code.atom("x\ny", Span.make(1, 5))})`, "a\r\nb\rc"), [
      "(a",
      " ^ 0:0 a\\r\\nb\\rc",
      "b",
      "c, x",
      "   ^ 0:1 \\r\\nb\\r (atom)",
      "y)"
    ])
  })
})

describe("toString", () => {
  it("throws, because a string has no mappings", () => {
    refuses(() => `${Code.make`a`}`, "Use it inside a Code.make template")
  })
})
