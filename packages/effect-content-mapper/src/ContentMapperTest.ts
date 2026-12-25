/**
 * Tests content mappers with the real compiler.
 *
 * Most cases are quicker to test with `ContentMapperClient.open`, which runs a mapper in memory. This module is for the
 * rest: it is the only way to know what users will see.
 */
import * as Array from "effect/Array"
import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Path from "effect/Path"
import type { PlatformError } from "effect/PlatformError"
import * as ChildProcess from "effect/process/ChildProcess"
import { ChildProcessSpawner } from "effect/process/ChildProcessSpawner"
import * as Record from "effect/Record"
import * as Schema from "effect/Schema"
import type { Scope } from "effect/Scope"
import * as Stream from "effect/Stream"
import * as String from "effect/String"
import * as ContentMapper from "./ContentMapper.ts"
import { matches } from "./internal/matches.ts"

/** An error printed by `tsc`. */
export interface CompilerError {
  /** Relative to the project. Empty for errors without a place. */
  readonly file: string
  /** Both counted from one, as printed. */
  readonly line: number
  readonly column: number
  /** Such as `TS2322`, or `env1` for a mapper's own. */
  readonly code: string
  readonly message: string
}

/** What a run of the compiler had to say. */
export interface CompilerResult {
  readonly errors: ReadonlyArray<CompilerError>
  /** Everything it printed. */
  readonly output: string
  readonly exitCode: number
}

export interface Settings {
  readonly mappers: ReadonlyArray<{
    readonly mapper: ContentMapper.Any
    /** How to start it. Paths must be absolute. */
    readonly exec: Array.NonEmptyReadonlyArray<string>
    readonly options?: unknown
  }>
  /** The content of each file, by its path in the project. */
  readonly files: Record.ReadonlyRecord<string, string>
  /** Merged over strict defaults for ES modules. Written as in `tsconfig.json`, so enums are strings. */
  readonly compilerOptions?: Record.ReadonlyRecord<string, unknown>
  /** The compiler to run, before its arguments. Defaults to the installed `typescript`. */
  readonly command?: Array.NonEmptyReadonlyArray<string>
  /** The folder to create the project in. */
  readonly directory?: string
}

/** A project created by {@link project}. */
export interface Project {
  readonly directory: string
  /** Creates or replaces a file. Its path is relative to the project. */
  readonly write: (file: string, content: string) => Effect.Effect<void, PlatformError>
  /** The compiler with other arguments, such as `--watch`. */
  readonly compiler: (...args: ReadonlyArray<string>) => ChildProcess.StandardCommand
  /** Runs the compiler once. */
  readonly typecheck: Effect.Effect<CompilerResult, PlatformError>
}

/**
 * Creates a small project that uses mappers, in a temporary folder.
 *
 * The folder is below `directory`, which defaults to `node_modules/.cache` of the current folder. That way its files, and
 * the code generated for them, can import what the current package can. Choose another one to test `--watch`, which does
 * not look into `node_modules`.
 *
 * ```ts
 * const project = yield* ContentMapperTest.project({
 *   mappers: [{ mapper: Env, exec: ["node", server], options: { secrets: ["KEY"] } }],
 *   files: { "app.env": "PORT=3000", "main.ts": `import { PORT } from "./app.env"` }
 * })
 * const { errors } = yield* project.typecheck
 * ```
 */
export const project = Effect.fnUntraced(function*({
  command,
  compilerOptions,
  directory: parent = "node_modules/.cache/effect-content-mapper",
  files,
  mappers
}: Settings): Effect.fn.Return<
  Project,
  PlatformError,
  ChildProcessSpawner | FileSystem.FileSystem | Path.Path | Scope
> {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const spawner = yield* ChildProcessSpawner
  const [program, ...firstArgs] = command ?? ["node", yield* findCompiler]
  yield* fs.makeDirectory(parent, { recursive: true })
  const directory = yield* fs.makeTempDirectoryScoped({ directory: path.resolve(parent), prefix: "project-" })

  const write = Effect.fnUntraced(function*(file: string, content: string) {
    const target = path.join(directory, file)
    yield* fs.makeDirectory(path.dirname(target), { recursive: true })
    yield* fs.writeFileString(target, content)
  })
  const writeJson = (file: string, value: unknown) =>
    Effect.flatMap(Effect.orDie(encodeJson(value)), (json) => write(file, json))
  const compiler = (...args: ReadonlyArray<string>) =>
    ChildProcess.make(program, [...firstArgs, ...args, "--runExternalCode", "--pretty", "false"], {
      cwd: directory,
      forceKillAfter: "5 seconds"
    })

  yield* Effect.all([
    writeJson("package.json", { type: "module" }),
    writeJson("tsconfig.json", {
      compilerOptions: { ...defaultCompilerOptions, ...compilerOptions },
      contentMappers: Array.map(mappers, ({ mapper, options }) => ({ package: mapper.name, options })),
      include: ["."]
    }),
    ...Array.map(mappers, ({ exec, mapper }) =>
      writeJson(`node_modules/${mapper.name}/package.json`, {
        name: mapper.name,
        version: "0.0.0",
        typescript: { contentMapper: ContentMapper.manifest(mapper, exec) }
      })),
    ...Record.collect(files, write)
  ], { concurrency: 16 })

  return {
    directory,
    write,
    compiler,
    typecheck: Effect.gen(function*() {
      const { all, exitCode } = yield* spawner.spawn(compiler())
      const output = String.replaceAll(yield* Stream.mkString(Stream.decodeText(all)), "\r\n", "\n")
      return { errors: parseErrors(output), output, exitCode: yield* exitCode }
    }).pipe(Effect.scoped)
  }
})

const defaultCompilerOptions = {
  target: "es2024",
  module: "nodenext",
  strict: true,
  noEmit: true,
  skipLibCheck: true,
  types: []
}

const findCompiler = Effect.gen(function*() {
  const path = yield* Path.Path
  return yield* Effect.orDie(path.fromFileUrl(new URL("../lib/tsc.js", import.meta.resolve("typescript"))))
})

const encodeJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown, { space: 2 }))

const parseErrors = (output: string): ReadonlyArray<CompilerError> =>
  Array.map(
    matches(output, /^(?:(.+)\((\d+),(\d+)\): )?error (\S+): (.*(?:\n[ \t]+.*)*)$/gm),
    ([, file = "", line = "0", column = "0", code = "", message = ""]) => ({
      file,
      line: Number(line),
      column: Number(column),
      code,
      message
    })
  )
