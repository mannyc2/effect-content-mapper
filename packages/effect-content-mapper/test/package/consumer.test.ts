/**
 * The package as npm installs it: packed, and in a project that knows nothing of this repository.
 */
import { NodeServices } from "@effect/platform-node"
import { expect, layer } from "@effect/vitest"
import * as Array from "effect/Array"
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Layer from "effect/Layer"
import * as ChildProcess from "effect/process/ChildProcess"
import { ChildProcessSpawner } from "effect/process/ChildProcessSpawner"
import * as Schema from "effect/Schema"
import * as Stream from "effect/Stream"
import * as String from "effect/String"
import * as Struct from "effect/Struct"
import { fileURLToPath } from "node:url"
import example from "../../../../examples/env-mapper/package.json" with { type: "json" }
import library from "../../package.json" with { type: "json" }

const pathOf = (path: string) => fileURLToPath(new URL(path, import.meta.url))

const encodeJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Json))

interface Finished {
  readonly exitCode: number
  readonly output: string
}

/** The project. It has the mapper of `examples/env-mapper` as a package of its own. */
class Consumer extends Context.Service<Consumer, {
  readonly write: (file: string, content: string) => Effect.Effect<void>
  /** Runs a module of the project, or of a package in it. */
  readonly node: (file: string, ...args: ReadonlyArray<string>) => Effect.Effect<Finished>
}>()("test/Consumer") {
  static readonly layer = Layer.effect(
    Consumer,
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const spawner = yield* ChildProcessSpawner
      const directory = yield* fs.makeTempDirectoryScoped({ prefix: "consumer-" })

      const write = (file: string, content: string) => Effect.orDie(fs.writeFileString(`${directory}/${file}`, content))
      const writeJson = (file: string, value: Schema.Json) =>
        Effect.flatMap(Effect.orDie(encodeJson(value)), (json) => write(file, json))
      const run = Effect.fnUntraced(
        function*(cwd: string, program: string, args: ReadonlyArray<string>) {
          const { all, exitCode } = yield* spawner.spawn(
            ChildProcess.make(program, args, { cwd, forceKillAfter: "5 seconds" })
          )
          const output = String.trim(yield* Stream.mkString(Stream.decodeText(all)))
          return { exitCode: yield* exitCode, output }
        },
        Effect.scoped,
        Effect.orDie
      )
      /** Runs a command that the rest needs. */
      const prepare = (cwd: string, program: string, ...args: ReadonlyArray<string>) =>
        Effect.flatMap(
          run(cwd, program, args),
          ({ exitCode, output }) => exitCode === 0 ? Effect.void : Effect.die(output)
        )

      yield* prepare(pathOf("../.."), "pnpm", "pack", "--out", `${directory}/library.tgz`)
      yield* fs.copy(pathOf("../../../../examples/env-mapper/src"), `${directory}/env-mapper/src`)
      yield* writeJson(
        "env-mapper/package.json",
        Struct.pick(example, ["name", "version", "type", "exports", "typescript"])
      )
      yield* writeJson("package.json", {
        type: "module",
        dependencies: {
          "@effect/platform-node": library.devDependencies["@effect/platform-node"],
          "@types/node": library.devDependencies["@types/node"],
          "effect": library.devDependencies.effect,
          "effect-content-mapper": "file:library.tgz",
          "env-content-mapper": "file:env-mapper",
          "typescript": library.devDependencies.typescript
        }
      })
      yield* writeJson("tsconfig.json", {
        compilerOptions: { module: "nodenext", target: "es2024", strict: true, noEmit: true, types: ["node"] },
        contentMappers: [{ package: "env-content-mapper" }],
        files: ["main.ts"]
      })
      yield* prepare(directory, "npm", "install", "--no-audit", "--no-fund")
      return Consumer.of({ write, node: (...args) => run(directory, "node", args) })
    })
  )
}

const tsc = "node_modules/typescript/lib/tsc.js"

layer(Layer.provideMerge(Consumer.layer, NodeServices.layer), { excludeTestServices: true })((it) => {
  it.effect("every public module loads, and no internal one does", () =>
    Effect.gen(function*() {
      const { node, write } = yield* Consumer
      const files = yield* Effect.flatMap(FileSystem.FileSystem, (fs) => fs.readDirectory(pathOf("../../src")))
      const modules = Array.map(
        Array.filter(files, String.endsWith(".ts")),
        (file) => `effect-content-mapper/${String.slice(file, 0, -3)}`
      )
      const specifiers = ["effect-content-mapper", ...modules, "effect-content-mapper/internal/lines"]
      yield* write(
        "load.js",
        `for (const specifier of ${yield* encodeJson(specifiers)}) {
          await import(specifier).catch((error) => console.log(specifier, error.code))
        }`
      )
      expect(yield* node("load.js")).toStrictEqual({
        exitCode: 0,
        output: "effect-content-mapper/internal/lines ERR_PACKAGE_PATH_NOT_EXPORTED"
      })
    }))

  it.effect("its types hold in a project that checks those of its dependencies", () =>
    Effect.gen(function*() {
      const { node, write } = yield* Consumer
      yield* write("main.ts", `export * from "./env-mapper/src/server.ts"\nexport * from "./env-mapper/src/cli.ts"`)
      expect(yield* node(tsc, "--allowImportingTsExtensions", "--runExternalCode")).toStrictEqual({
        exitCode: 0,
        output: ""
      })
    }))

  it.effect("TypeScript runs a mapper that was made with it", () =>
    Effect.gen(function*() {
      const { node, write } = yield* Consumer
      yield* write("app.env", "PORT=3000")
      yield* write("main.ts", `import { HOST, PORT } from "./app.env"\nexport { HOST, PORT }`)
      expect(yield* node(tsc, "--runExternalCode")).toStrictEqual({
        exitCode: 2,
        output: `main.ts(1,10): error TS2305: Module '"./app.env"' has no exported member 'HOST'.`
      })
    }))
})
