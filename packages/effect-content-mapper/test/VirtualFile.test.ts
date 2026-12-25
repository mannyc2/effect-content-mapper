/**
 * What a transform returns, and what it becomes for TypeScript.
 */
import { describe, expect, it } from "@effect/vitest"
import * as Code from "effect-content-mapper/Code"
import * as Diagnostic from "effect-content-mapper/Diagnostic"
import { SourceFile } from "effect-content-mapper/SourceFile"
import * as Span from "effect-content-mapper/Span"
import * as VirtualFile from "effect-content-mapper/VirtualFile"
import * as Array from "effect/Array"
import * as Result from "effect/Result"

const file = new SourceFile({ path: "/a.txt", text: "abc" })
const render = (output: VirtualFile.VirtualFile) => Result.getOrThrow(VirtualFile.render(output, file))
/** The text of every file besides the main one. */
const supplementalOf = (output: VirtualFile.VirtualFile) => Array.map(render(output).supplemental, ({ text }) => text)

describe("make", () => {
  it("creates a file that TypeScript parses by its extension", () => {
    const { extension, text } = render(VirtualFile.make(".mts", Code.make`export {}`))
    expect({ extension, text }).toStrictEqual({ extension: ".mts", text: "export {}" })
  })

  it("is ts for TypeScript", () => {
    const { extension, text } = render(VirtualFile.ts`let ${Span.make(0, 1)}`)
    expect({ extension, text }).toStrictEqual({ extension: ".ts", text: "let a" })
  })

  it("is tsx for TypeScript with JSX", () => {
    const { extension, text } = render(VirtualFile.tsx`<p>{${Span.make(0, 1)}}</p>`)
    expect({ extension, text }).toStrictEqual({ extension: ".tsx", text: "<p>{a}</p>" })
  })
})

describe("withDiagnostics", () => {
  const first = Diagnostic.make("first", Span.make(0, 1))
  const second = Diagnostic.make("second", Span.make(1, 2))

  it("adds to the diagnostics that a file has", () => {
    const output = VirtualFile.ts``.pipe(
      VirtualFile.withDiagnostics([first]),
      VirtualFile.withDiagnostics([second])
    )
    expect(render(output).diagnostics).toStrictEqual([first, second])
  })

  it("keeps the code", () => {
    expect(render(VirtualFile.withDiagnostics(VirtualFile.ts`export {}`, [first])).text).toBe("export {}")
  })

  it("moves a place after the end of the file to its end, because TypeScript refuses it", () => {
    const output = VirtualFile.withDiagnostics(VirtualFile.ts``, [Diagnostic.make("Expected }", Span.make(5, 6))])
    expect(render(output).diagnostics).toStrictEqual([Diagnostic.make("Expected }", Span.make(3, 3))])
  })
})

describe("withSupplemental", () => {
  const script = VirtualFile.ts`script`
  const style = VirtualFile.make(".json", Code.make`{}`)

  it("adds to the files that a file has", () => {
    const output = VirtualFile.ts`page`.pipe(
      VirtualFile.withSupplemental([script]),
      VirtualFile.withSupplemental([style])
    )
    expect(supplementalOf(output)).toStrictEqual(["script", "{}"])
  })

  it("puts files of those files next to them, because TypeScript has only one level", () => {
    const component = VirtualFile.withSupplemental(VirtualFile.ts`component`, [script])
    const output = VirtualFile.withSupplemental(VirtualFile.ts`page`, [component, style])
    expect(supplementalOf(output)).toStrictEqual(["component", "script", "{}"])
  })

  it("reports their diagnostics together with those of the main file", () => {
    const first = Diagnostic.make("in the page", Span.make(0, 1))
    const second = Diagnostic.make("in the script", Span.make(1, 2))
    const output = VirtualFile.ts`page`.pipe(
      VirtualFile.withDiagnostics([first]),
      VirtualFile.withSupplemental([VirtualFile.withDiagnostics(script, [second])])
    )
    expect(render(output).diagnostics).toStrictEqual([first, second])
  })
})

describe("render", () => {
  const message = "The span [2, 9) is not inside /a.txt, or cuts a character in half"
  const wrong = VirtualFile.ts`${Span.make(2, 9)}`

  it("fails for a mistake in the code", () => {
    expect(VirtualFile.render(wrong, file)).toStrictEqual(Result.fail(new Code.RenderError({ message })))
  })

  it("fails for a mistake in the code of a supplemental file", () => {
    const output = VirtualFile.withSupplemental(VirtualFile.ts`page`, [wrong])
    expect(VirtualFile.render(output, file)).toStrictEqual(Result.fail(new Code.RenderError({ message })))
  })
})
