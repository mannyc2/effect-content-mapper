/**
 * Tests content mappers with the real compiler.
 *
 * Most cases are quicker to test with `ContentMapperClient.open`, which runs a mapper in memory. This module is for the
 * rest: it is the only way to know what users will see.
 */
import type { NonEmptyReadonlyArray } from "effect/Array"
import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Path from "effect/Path"
import * as ChildProcess from "effect/process/ChildProcess"
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner"
import * as Record from "effect/Record"
import * as Schema from "effect/Schema"
import * as Stream from "effect/Stream"
import * as ContentMapper from "./ContentMapper.ts"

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

const parseErrors = (output: string): ReadonlyArray<CompilerError> =>
  Array.from(
    output.matchAll(/^(?:(.+)\((\d+),(\d+)\): )?error (\S+): (.*(?:\n[ \t]+.*)*)$/gm),
    ([, file = "", line = "0", column = "0", code = "", message = ""]) => ({
      file,
      line: Number(line),
      column: Number(column),
      code,
      message
    })
  )

const encodeJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown, { space: 2 }))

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
}: {
  readonly mappers: ReadonlyArray<{
    readonly mapper: ContentMapper.Any
    /** How to start it. Paths must be absolute. */
    readonly exec: NonEmptyReadonlyArray<string>
    readonly options?: unknown
  }>
  readonly files: Record.ReadonlyRecord<string, string>
  /** Merged over strict defaults for ES modules. Written as in `tsconfig.json`, so enums are strings. */
  readonly compilerOptions?: Record.ReadonlyRecord<string, unknown>
  /** The compiler to run, before its arguments. Defaults to the installed `typescript`. */
  readonly command?: NonEmptyReadonlyArray<string>
  readonly directory?: string
}) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const tsc = yield* path.fromFileUrl(new URL("../lib/tsc.js", import.meta.resolve("typescript")))
  const [program, ...firstArgs] = command ?? ["node", tsc]
  yield* fs.makeDirectory(parent, { recursive: true })
  const directory = yield* fs.makeTempDirectoryScoped({ directory: path.resolve(parent), prefix: "project-" })

  /** Creates or replaces a file. Its path is relative to the project. */
  const write = Effect.fnUntraced(function*(file: string, content: string) {
    const target = path.join(directory, file)
    yield* fs.makeDirectory(path.dirname(target), { recursive: true })
    yield* fs.writeFileString(target, content)
  })
  const writeJson = (file: string, value: unknown) =>
    Effect.flatMap(Effect.orDie(encodeJson(value)), (json) => write(file, json))

  /** The compiler with other arguments, such as `--watch`. */
  const compiler = (...args: ReadonlyArray<string>) =>
    ChildProcess.make(program, [...firstArgs, ...args, "--runExternalCode", "--pretty", "false"], { cwd: directory })

  yield* writeJson("package.json", { type: "module" })
  yield* Effect.forEach(mappers, ({ exec, mapper }) =>
    writeJson(`node_modules/${mapper.name}/package.json`, {
      name: mapper.name,
      version: "0.0.0",
      typescript: { contentMapper: ContentMapper.manifest(mapper, exec) }
    }), { concurrency: "unbounded" })
  yield* writeJson("tsconfig.json", {
    compilerOptions: {
      target: "es2024",
      module: "nodenext",
      strict: true,
      noEmit: true,
      skipLibCheck: true,
      types: [],
      ...compilerOptions
    },
    contentMappers: mappers.map(({ mapper, options }) => ({ package: mapper.name, options })),
    include: ["."]
  })
  yield* Effect.forEach(Record.toEntries(files), ([file, content]) => write(file, content), {
    concurrency: "unbounded"
  })

  return {
    directory,
    write,
    compiler,
    typecheck: Effect.gen(function*() {
      const { all, exitCode } = yield* spawner.spawn(compiler())
      const output = yield* Stream.mkString(Stream.decodeText(all))
      return { errors: parseErrors(output), output, exitCode: yield* exitCode }
    }).pipe(Effect.scoped)
  }
})
