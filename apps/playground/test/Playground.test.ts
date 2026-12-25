import { layer } from "@effect/vitest"
import { Effect } from "effect"
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing"
import { TestHost } from "effect/ui/testing"
import { Playground } from "../src/Playground.ts"

const source = HtmlLocator.role("textbox", { name: "app.env" })
const secrets = HtmlLocator.role("textbox", { name: "Names that hold secrets" })
const code = HtmlLocator.label("Generated code")
const errors = HtmlLocator.label("Errors")

layer(TestHost.layer(), { buildPerTest: true })("Playground", (it) => {
  it.effect("runs the mapper on what is typed", () =>
    Effect.gen(function*() {
      const play = yield* HtmlPlay.make(Playground, {})
      yield* play.expect(code).toHaveText(/export const PORT = Config\.Int\("PORT"\)/)
      yield* play.expect(code).toHaveText(/export const API_KEY = Config\.Redacted\("API_KEY"\)/)

      yield* play.type(source, "RETRIES=3")
      yield* play.type(secrets, "")
      yield* play.expect(code).toHaveText(/export const RETRIES = Config\.Int\("RETRIES"\) \^{7} 0:0 RETRIES/)
      yield* play.click(HtmlLocator.role("checkbox"))
      yield* play.expect(code).toHaveText(/^[^^]*$/)
    }))

  it.effect("shows errors with their place", () =>
    Effect.gen(function*() {
      const play = yield* HtmlPlay.make(Playground, {})
      yield* play.expect(errors).toBeAbsent()
      yield* play.type(source, "PORT=3000\n  what is this")
      yield* play.expect(errors).toHaveText("app.env(2,3): Expected NAME=value")
    }))
})
