import { NodeServices } from "@effect/platform-node"
import { describe, expect, it, layer } from "@effect/vitest"
import { Effect } from "effect"
import { ContentMapperClient, Diagnostic } from "effect-content-mapper"
import * as ContentMapperTest from "effect-content-mapper/ContentMapperTest"
import { fileURLToPath } from "node:url"
import { Env, EnvLive } from "../src/mapper.ts"

describe("transform", () => {
  it.effect("gives a name the type of its value", () =>
    Effect.gen(function*() {
      const project = yield* ContentMapperClient.open(Env, EnvLive)
      const output = yield* project.transform("# The server\nPORT=3000\nDEBUG=true\nAPI=https://example.com\nNAME=")
      expect(output.annotated).toBe(`import { Config } from "effect"
export const PORT = Config.Int("PORT")
             ^^^^ 1:0 PORT
export const DEBUG = Config.Boolean("DEBUG")
             ^^^^^ 2:0 DEBUG
export const API = Config.URL("API")
             ^^^ 3:0 API
export const NAME = Config.String("NAME")
             ^^^^ 4:0 NAME
`)
    }))

  it.effect("keeps a secret, whatever its value looks like", () =>
    Effect.gen(function*() {
      const project = yield* ContentMapperClient.open(Env, EnvLive, { options: { secrets: ["PIN"] } })
      const output = yield* project.transform("PIN=1234")
      expect(output.text).toContain(`export const PIN = Config.Redacted("PIN")`)
    }))

  it.effect("shows a line that it does not understand, and keeps the others", () =>
    Effect.gen(function*() {
      const project = yield* ContentMapperClient.open(Env, EnvLive)
      const output = yield* project.transform("PORT=3000\nwhat is this\nHOST=::1")
      expect(output.diagnostics).toStrictEqual([Diagnostic.make("Expected NAME=value", { start: 10, end: 22 })])
      expect(output.text).toContain("PORT")
      expect(output.text).toContain("HOST")
    }))
})

layer(NodeServices.layer, { excludeTestServices: true })("tsc", ({ effect }) => {
  effect("knows the types of what a .env file exports", () =>
    Effect.gen(function*() {
      const server = fileURLToPath(new URL("../src/server.ts", import.meta.url))
      const project = yield* ContentMapperTest.project({
        mappers: [{ mapper: Env, exec: ["node", server] }],
        files: {
          "app.env": "PORT=3000",
          "main.ts": `import { Effect } from "effect"
import { PORT } from "./app.env"
export const shout = Effect.map(PORT, (port) => port.toUpperCase())`
        }
      })
      const { errors } = yield* project.typecheck
      expect(errors).toStrictEqual([{
        file: "main.ts",
        line: 3,
        column: 54,
        code: "TS2339",
        message: "Property 'toUpperCase' does not exist on type 'number'."
      }])
    }), 60_000)
})
