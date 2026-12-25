import { expect, layer } from "@effect/vitest"
import { Array, Effect, Layer, Ref } from "effect"
import { Span } from "effect-content-mapper"
import { TestClock } from "effect/testing"
import { Component } from "effect/ui"
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing"
import { Locator, TestHost } from "effect/ui/testing"
import { Address, CopyError } from "../src/Address.ts"
import { CodeEditor } from "../src/editors/CodeEditor.ts"
import { FacingPages } from "../src/editors/FacingPages.ts"
import { examples } from "../src/examples/index.ts"
import { Playground } from "../src/Playground.ts"
import type { GeneratedFile, Output, Project } from "../src/Project.ts"
import { Runner } from "../src/Runner.ts"

const sample: Project = { mapper: "export {}", fileName: "a.txt", text: "one\ntwo", options: "{}" }

const file = (name: string, text: string): GeneratedFile => ({ name, text, mappings: [] })

/** What the page shows for a mapper that copies the file. */
const copyOf = (text: string) => FacingPages({ text, generated: file("a.txt.ts", text), problems: [] })

const inside = (region: string) => Locator.inside(HtmlLocator.role("region", { name: region }))
const editorOf = (region: string) => Locator.className("editor").pipe(inside(region))
const problems = Locator.tag("li").pipe(inside("Problems"))
const copyLink = HtmlLocator.role("button", { name: "Copy link" })
const status = HtmlLocator.role("status")

/** Opens the page with a mapper that has this output, and an address bar and a clipboard that a test can read. */
const open = Effect.fnUntraced(function*(
  run: (project: Project) => Partial<Output>,
  { canCopy = true, project = sample }: { readonly project?: Project; readonly canCopy?: boolean } = {}
) {
  const address = yield* Ref.make<ReadonlyArray<Project>>([])
  const clipboard = yield* Ref.make<ReadonlyArray<Project>>([])
  const TestRunner = Layer.succeed(
    Runner,
    Runner.of({
      run: (given) => Effect.succeed({ files: [], problems: [], printed: [], ...run(given) })
    })
  )
  const TestAddress = Layer.succeed(
    Address,
    Address.of({
      replace: (given) => Ref.update(address, Array.append(given)),
      copy: (given) =>
        canCopy ? Ref.update(clipboard, Array.append(given)) : Effect.fail(new CopyError({ cause: "Not allowed" }))
    })
  )
  const play = yield* HtmlPlay.make(
    Playground.pipe(Component.provide(Layer.merge(TestRunner, TestAddress))),
    { project }
  )
  return { play, address: Ref.get(address), clipboard: Ref.get(clipboard) }
})

layer(TestHost.layer(), { buildPerTest: true })((it) => {
  it.effect("shows a file next to the code that is generated for it", () =>
    Effect.gen(function*() {
      const { play } = yield* open(() => ({ files: [file("a.txt.ts", "ONE")] }))
      yield* play.expectMount(
        FacingPages({ text: "one\ntwo", generated: file("a.txt.ts", "ONE"), problems: [] })
      )
    }))

  it.effect("runs the mapper again once someone stops typing", () =>
    Effect.gen(function*() {
      const { play } = yield* open(({ text }) => ({ files: [file("a.txt.ts", text)] }))
      yield* play.mounted(FacingPages, "o")
      yield* TestClock.adjust("100 millis")
      yield* play.mounted(FacingPages, "on")
      yield* TestClock.adjust("100 millis")
      yield* play.expectMount(copyOf("one\ntwo"))
      yield* TestClock.adjust("50 millis")
      yield* play.expectMount(copyOf("on"))
    }))

  it.effect("runs the mapper with everything that can be changed", () =>
    Effect.gen(function*() {
      const { play } = yield* open(({ fileName, mapper, options, text }) => ({
        printed: [mapper, fileName, text, options]
      }))
      yield* play.mounted(editorOf("mapper.ts"), CodeEditor, "export const a = 1")
      yield* play.type(HtmlLocator.label("Name of the file"), "b.txt")
      yield* play.mounted(FacingPages, "three")
      yield* play.mounted(editorOf("Options"), CodeEditor, "[]")
      yield* TestClock.adjust("150 millis")
      yield* play.expect(Locator.tag("pre")).toHaveText("export const a = 1 b.txt three []")
    }))

  it.effect("lists problems with their places, and gives them to the editors", () =>
    Effect.gen(function*() {
      const inFile = { part: "text", message: "Not a number", span: Span.make(4, 7) } as const
      const inMapper = { part: "mapper", message: "Unexpected token", span: Span.make(7, 8) } as const
      const inOptions = { part: "options", message: "Not JSON", span: null } as const
      const { play } = yield* open(() => ({ problems: [inFile, inMapper, inOptions] }))
      yield* play.expect(problems).toHaveCount(3)
      yield* play.expect(Locator.text("a.txt:2:1 Not a number")).toExist()
      yield* play.expect(Locator.text("mapper.ts:1:8 Unexpected token")).toExist()
      yield* play.expect(Locator.text("options Not JSON")).toExist()
      yield* play.expectMount(FacingPages({ text: "one\ntwo", generated: null, problems: [inFile] }))
      yield* play.expectMount(
        editorOf("mapper.ts"),
        CodeEditor({ label: "mapper.ts", language: "typescript", text: "export {}", problems: [inMapper] })
      )
      yield* play.expectMount(
        editorOf("Options"),
        CodeEditor({ label: "Options", language: "json", text: "{}", problems: [inOptions] })
      )
    }))

  it.effect("says when there are no problems", () =>
    Effect.gen(function*() {
      const { play } = yield* open(() => ({}))
      yield* play.expect(problems).toBeAbsent()
      yield* play.expect(Locator.text("None").pipe(inside("Problems"))).toExist()
      yield* play.expect(HtmlLocator.role("region", { name: "Printed" })).toBeAbsent()
    }))

  it.effect("lets someone choose between several generated files", () =>
    Effect.gen(function*() {
      const [first, second] = [file("a.txt.ts", "1"), file("a.txt (2).ts", "2")]
      const { play } = yield* open(() => ({ files: [first, second] }))
      yield* play.expectMount(FacingPages({ text: "one\ntwo", generated: first, problems: [] }))
      yield* play.change(HtmlLocator.role("combobox", { name: "What TypeScript reads" }), "1")
      yield* play.expectMount(FacingPages({ text: "one\ntwo", generated: second, problems: [] }))
    }))

  it.effect("puts what someone wrote into the address, and nothing before", () =>
    Effect.gen(function*() {
      const { address, play } = yield* open(() => ({}))
      yield* TestClock.adjust("1 minute")
      yield* play.expect(status).toExist()
      expect(yield* address).toStrictEqual([])

      yield* play.mounted(FacingPages, "three")
      yield* TestClock.adjust("499 millis")
      yield* play.expect(status).toExist()
      expect(yield* address).toStrictEqual([])

      yield* TestClock.adjust("1 millis")
      yield* play.expect(status).toExist()
      expect(yield* address).toStrictEqual([{ ...sample, text: "three" }])
    }))

  it.effect("copies a link to what is there right now", () =>
    Effect.gen(function*() {
      const { clipboard, play } = yield* open(() => ({}))
      yield* play.mounted(FacingPages, "three")
      yield* play.click(copyLink)
      yield* play.expect(status).toHaveText("Link copied")
      expect(yield* clipboard).toStrictEqual([{ ...sample, text: "three" }])

      yield* play.mounted(FacingPages, "four")
      yield* play.expect(status).toHaveText("")
    }))

  it.effect("says where the link is if it cannot be copied", () =>
    Effect.gen(function*() {
      const { play } = yield* open(() => ({}), { canCopy: false })
      yield* play.click(copyLink)
      yield* play.expect(status).toHaveText("Copy the link from the address bar")
    }))

  it.effect("links to the examples, and says which one is open", () =>
    Effect.gen(function*() {
      const [first, second] = examples
      const { play } = yield* open(() => ({}), { project: first.project })
      yield* play.expect(HtmlLocator.role("link", { name: first.title })).toHaveAttributes({
        href: `#${first.id}`,
        "aria-current": "page"
      })
      yield* play.expect(HtmlLocator.role("link", { name: second?.title })).toHaveAttribute("aria-current", false)
    }))
})
