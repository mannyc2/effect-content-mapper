/**
 * The built page in Chrome: the worker, the editors, and what only a browser has. All else is tested without one.
 */
import { Chromium } from "@effect-browser/chromium"
import { NodeServices } from "@effect/platform-node"
import { expect, layer } from "@effect/vitest"
import { Context, Effect, Equal, FileSystem, Layer, Schema, Stream, String } from "effect"
import { type Browser, Locator, Page, type PageError } from "effect-browser"
import { build, preview } from "vite"

/** Where the built page is. */
class Site extends Context.Service<Site, string>()("test/Site") {
  static readonly layer = Layer.effect(
    Site,
    Effect.gen(function*() {
      const outDir = yield* Effect.flatMap(FileSystem.FileSystem, (fs) => fs.makeTempDirectoryScoped())
      const config = {
        root: `${import.meta.dirname}/..`,
        logLevel: "error",
        build: { outDir, emptyOutDir: true }
      } as const
      yield* Effect.promise(() => build(config))
      const server = yield* Effect.acquireRelease(
        Effect.promise(() => preview({ ...config, preview: { port: 0 } })),
        (started) => Effect.promise(() => started.close())
      )
      return server.resolvedUrls?.local[0] ?? ""
    })
  )
}

const original = Locator.role("textbox", { name: "File" })
const generated = Locator.role("textbox", { name: "Generated code" })
const mapper = Locator.role("textbox", { name: "mapper.ts" })
const problems = Page.textOf(Locator.role("region", { name: "Problems" }))

/** Waits until something in the page is so. */
const expectSoon = Effect.fnUntraced(function*<A, E>(read: Effect.Effect<A, E, Page.Page>, expected: A) {
  yield* Page.follow(read).pipe(
    Stream.takeUntil((found) => Equal.equals(found, expected)),
    Stream.runDrain,
    Effect.timeoutOption("10 seconds")
  )
  expect(yield* read).toStrictEqual(expected)
})

/** The texts of all elements with a class. */
const textsOf = (className: string) =>
  Page.evaluate(
    Schema.Array(Schema.String),
    (name) => Array.from(document.querySelectorAll<HTMLElement>(`span.${name}`), (piece) => piece.innerText),
    className
  )

/** Opens the page, and waits for the first piece that it points at. */
const open = Effect.fnUntraced(function*(hash: string, first: string) {
  yield* Page.goto(`${yield* Site}${hash}`)
  yield* expectSoon(textsOf("pointed"), [first, first])
})

const Chrome = Layer.merge(Site.layer, Chromium.layer).pipe(Layer.provideMerge(NodeServices.layer))

layer(Chrome, { excludeTestServices: true, timeout: "60 seconds" })((it) => {
  /** Runs in a tab of its own, which waits for nothing by itself. */
  const test = (
    name: string,
    run: Effect.Effect<void, PageError.PageError | Schema.SchemaError, Page.Page | Browser.Browser | Site>
  ) =>
    it.effect(name, () => run.pipe(Effect.provideService(Page.Ready, Effect.void), Effect.provide(Page.layer)), 30_000)

  test(
    "draws a thread from a word to what became of it",
    Effect.gen(function*() {
      yield* open("#queries", "findUser")
      yield* Page.hover(Locator.text("user_name"))
      yield* expectSoon(textsOf("pointed"), ["user_name", "userName"])
      /** How far the ends of the thread are from the words. */
      const distances = Page.evaluate(Schema.Array(Schema.Finite), () => {
        const [from, to] = document.querySelectorAll("span.pointed")
        const thread = document.querySelector<SVGPathElement>("path.pointed")
        const box = thread?.ownerSVGElement?.getBoundingClientRect()
        if (!from || !to || !thread || !box) return []
        const start = box.x + thread.getPointAtLength(0).x
        const end = box.x + thread.getPointAtLength(thread.getTotalLength()).x
        return [
          Math.round(start - from.getBoundingClientRect().right),
          Math.round(end - to.getBoundingClientRect().left)
        ]
      })
      yield* expectSoon(distances, [0, 0])
    })
  )

  test(
    "points from the generated code too, and with the keyboard",
    Effect.gen(function*() {
      yield* open("#queries", "findUser")
      yield* Page.hover(Locator.text("userId"))
      yield* expectSoon(textsOf("pointed"), ["user_id", "userId"])
      yield* Page.click(original)
      yield* Page.press("Control+Home")
      yield* expectSoon(textsOf("pointed"), [])
      yield* Page.press("ArrowDown")
      yield* Page.press("End")
      yield* expectSoon(textsOf("pointed"), ["user_name", "userName"])
    })
  )

  test(
    "has the mapper on a dark ground, also after the build",
    Effect.gen(function*() {
      yield* open("#env", "PORT")
      const grounds = yield* Page.evaluate(
        Schema.Array(Schema.String),
        () =>
          Array.from(document.querySelectorAll("html, .workbench"), (part) => getComputedStyle(part).backgroundColor)
      )
      expect(grounds).toStrictEqual(["rgb(243, 247, 246)", "rgb(13, 37, 48)"])
    })
  )

  test(
    "shows what someone types, and what is wrong with it",
    Effect.gen(function*() {
      yield* open("#env", "PORT")
      yield* Page.click(original)
      yield* Page.press("Control+End")
      yield* Page.type("RETRIES=3\nwhat is this")
      yield* expectSoon(problems, "Problems app.env:7:1 Expected NAME=value")
      yield* expectSoon(textsOf("cm-lintRange-error"), ["what is this"])
      expect(yield* Page.textOf(generated)).toContain(`export const RETRIES = Config.Int("RETRIES")`)
    })
  )

  test(
    "shows a mistake in the mapper, next to the code from before",
    Effect.gen(function*() {
      yield* open("#env", "PORT")
      yield* Page.click(mapper)
      yield* Page.press("Control+Home")
      yield* Page.type("const = 1;")
      yield* expectSoon(problems, "Problems mapper.ts:1:7 Unexpected token")
      yield* expectSoon(textsOf("cm-lintRange-error"), ["="])
      expect(yield* Page.textOf(generated)).toContain("export const PORT")
    })
  )

  test(
    "stops a mapper that never ends, and runs the next one",
    Effect.gen(function*() {
      yield* open("#env", "PORT")
      yield* Page.click(mapper)
      yield* Page.press("Control+End")
      yield* Page.type("while (true) {}")
      yield* expectSoon(problems, "Problems mapper.ts This mapper did not finish within five seconds.")
      yield* Page.press("Home")
      yield* Page.type("// ")
      yield* expectSoon(problems, "Problems None")
    })
  )

  test(
    "keeps what someone wrote for a reload, and for going back from an example",
    Effect.gen(function*() {
      const read = Page.textOf(original)
      yield* open("#env", "PORT")
      yield* Page.fill(original, "SIZE=1")
      yield* expectSoon(Effect.map(Page.url, String.includes("#project=")), true)
      yield* Page.reload
      yield* expectSoon(read, "SIZE=1")
      yield* Page.click(Locator.role("link", { name: "Messages" }))
      yield* expectSoon(textsOf("pointed"), ["greeting", "greeting"])
      yield* Page.back
      yield* expectSoon(read, "SIZE=1")
    })
  )

  test(
    "copies a link that opens the same project",
    Effect.gen(function*() {
      yield* Page.send("Browser.grantPermissions", { permissions: ["clipboardReadWrite", "clipboardSanitizedWrite"] })
      yield* open("#env", "PORT")
      yield* Page.fill(original, "SIZE=1")
      yield* Page.click(Locator.role("button", { name: "Copy link" }))
      yield* Page.waitFor(Locator.text("Link copied"))
      const link = yield* Page.evaluate(Schema.String, () => navigator.clipboard.readText())
      yield* Effect.gen(function*() {
        yield* Page.goto(link)
        yield* expectSoon(Page.textOf(original), "SIZE=1")
      }).pipe(Effect.provide(Page.layer))
    })
  )
})
