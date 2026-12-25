import { NodeServices } from "@effect/platform-node"
import { layer } from "@effect/vitest"
import { Effect, FileSystem } from "effect"
import * as ContentMapperTest from "effect-content-mapper/ContentMapperTest"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { Assert } from "effect/testing"
import { fileURLToPath } from "node:url"

const path = (name: string) => fileURLToPath(new URL(name, import.meta.url))

layer(NodeServices.layer, { excludeTestServices: true })("README", (it) => {
  it.effect("has examples that compile and run", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const { exitCode } = yield* ChildProcessSpawner.ChildProcessSpawner
      const markdown = yield* fs.readFileString(path("../../README.md"))
      const blocks = (language: string) =>
        Array.from(markdown.matchAll(new RegExp(`\`\`\`${language}\\n([^]*?)\`\`\``, "g")), ([, code]) => code!)
      // The first line of an example is a comment with its file name.
      const examples = blocks("ts").map((code) => [/^\/\/ (\S+\.ts)\n/.exec(code)![1]!, code])
      const [manifest, tsconfig] = blocks("json").map((code) => JSON.parse(code))

      const { directory, typecheck, write } = yield* ContentMapperTest.project({
        // Node does not run TypeScript below `node_modules`.
        directory: path("../../.workspaces"),
        mappers: [],
        files: {
          ...Object.fromEntries(examples),
          "app.env": "PORT=3000\nAPI_KEY=abc",
          "app.ts": `import type { Effect } from "effect"
import { API_KEY, PORT } from "./app.env"
export const wrong: Effect.Effect<number, unknown> = PORT
export const right = API_KEY`,
          "vitest.config.ts": "export default {}"
        }
      })
      yield* fs.makeDirectory(`${directory}/node_modules`)
      yield* fs.symlink(path("../.."), `${directory}/node_modules/effect-content-mapper`)
      yield* write(
        `node_modules/${manifest.name}/package.json`,
        JSON.stringify({
          ...manifest,
          version: "0.0.0",
          typescript: {
            contentMapper: { ...manifest.typescript.contentMapper, exec: ["node", `${directory}/server.ts`] }
          }
        })
      )
      const { compilerOptions } = JSON.parse(yield* fs.readFileString(`${directory}/tsconfig.json`))
      yield* write(
        "tsconfig.json",
        JSON.stringify({
          ...tsconfig,
          compilerOptions: {
            ...compilerOptions,
            lib: ["es2024", "DOM"],
            types: ["node"],
            allowImportingTsExtensions: true
          }
        })
      )

      const errors = Effect.map(typecheck, ({ errors }) => errors.map((_) => `${_.file}:${_.line} ${_.message}`))
      const [wrongType = "", ...others] = yield* errors
      Assert.includes(
        wrongType,
        "app.ts:3 Type 'Config<string>' is not assignable to type 'Effect<number, unknown, never>'"
      )
      Assert.equals(others, [])
      yield* write("app.env", "PORT=3000\nwhat is this")
      Assert.equals(yield* errors, ["app.env:2 Expected NAME=value"])
      Assert.equals(yield* exitCode(ChildProcess.make("npx", ["vitest", "run", "--root", directory])), 0)
    }))
})
