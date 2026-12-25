import { NodeServices } from "@effect/platform-node"
import { it, layer } from "@effect/vitest"
import { Effect } from "effect"
import { ContentMapperClient } from "effect-content-mapper"
import * as ContentMapperTest from "effect-content-mapper/ContentMapperTest"
import { Assert } from "effect/testing"
import { fileURLToPath } from "node:url"
import { Env, EnvLive } from "../src/mapper.ts"

const transform = Effect.fnUntraced(function*(text: string, options?: typeof Env.options.Encoded) {
  const project = yield* ContentMapperClient.open(Env, EnvLive, { options })
  return yield* project.transform(text)
})

it.effect("picks a type from the example value", () =>
  Effect.gen(function*() {
    const source = `# The port
#in dev
PORT=3000
DEBUG = true

# Not about the address
\t
API=https://example.com
KEY=1234
NAME=
`
    const { annotated, diagnostics } = yield* transform(source, { secrets: ["KEY"] })
    Assert.equals(diagnostics, [])
    Assert.equals(
      annotated,
      `import { Config } from "effect"
/**
 * The port
 * in dev
 */
export const PORT = Config.Int("PORT")
             ^^^^ 2:0 PORT
export const DEBUG = Config.Boolean("DEBUG")
             ^^^^^ 3:0 DEBUG
export const API = Config.URL("API")
             ^^^ 7:0 API
export const KEY = Config.Redacted("KEY")
             ^^^ 8:0 KEY
export const NAME = Config.String("NAME")
             ^^^^ 9:0 NAME
`
    )
  }))

it.effect("survives names and comments that would break the generated code", () =>
  Effect.gen(function*() {
    const { text } = yield* transform("# ends here */ boom()\r\nConfig=1")
    Assert.equals(
      text,
      `import { Config as Config1 } from "effect"
/** ends here *\\/ boom() */
export const Config = Config1.Int("Config")
`
    )
  }))

it.effect("reports every bad line and keeps the good ones", () =>
  Effect.gen(function*() {
    const { diagnostics, text } = yield* transform("PORT=1\n  what is this\nMY-VAR=2\n# fine\nHOST=h")
    Assert.equals(diagnostics.map((_) => [_.message, _.span]), [
      ["Expected NAME=value", { start: 9, end: 21 }],
      ["Expected NAME=value", { start: 22, end: 30 }]
    ])
    Assert.equals(text.match(/(?<=export const )\w+/g), ["PORT", "HOST"])
  }))

layer(NodeServices.layer, { excludeTestServices: true })((it) => {
  it.effect("types imports in tsc", () =>
    Effect.gen(function*() {
      const server = fileURLToPath(new URL("../src/server.ts", import.meta.url))
      const { typecheck } = yield* ContentMapperTest.project({
        mappers: [{ mapper: Env, exec: ["node", server] }],
        files: {
          "app.env": "PORT=3000",
          "main.ts": `import { Effect } from "effect"
import { PORT } from "./app.env"
export const port = Effect.map(PORT, (port) => port.toUpperCase())`
        }
      })
      const { errors } = yield* typecheck
      Assert.equals(errors.map((_) => [_.file, _.line, _.message]), [
        ["main.ts", 3, "Property 'toUpperCase' does not exist on type 'number'."]
      ])
    }))
})
