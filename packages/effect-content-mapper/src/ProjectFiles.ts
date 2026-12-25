/**
 * Configuration a mapper finds for itself, such as a schema file or the version of an installed package.
 *
 * TypeScript caches what a mapper generates, across edits and across builds. When output depends on more than the file
 * and the options in `tsconfig.json`, TypeScript has to be told, or it serves stale types. For a mapper with
 * `dynamicConfig: true` that happens by itself: every file its project layer reads through Effect's `FileSystem` is
 * watched, and its content becomes part of the project's identity.
 */
import * as Array from "effect/Array"
import * as Context from "effect/Context"
import * as Digest from "effect/crypto/Digest"
import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Order from "effect/Order"
import * as Path from "effect/Path"
import * as Schema from "effect/Schema"

/**
 * Adds to what identifies a project, for dependencies that are not read through `FileSystem`.
 *
 * Only the project layer of a mapper with `dynamicConfig: true` can use it. TypeScript rejects the answer of any other
 * mapper, so using it elsewhere is a type error here.
 */
export class ProjectFiles extends Context.Service<ProjectFiles, {
  /**
   * Watches a file and makes its content part of the project's identity. Use it for files something else reads, such as
   * a configuration module loaded with `import()`. The file does not have to exist yet.
   */
  readonly watch: (path: string) => Effect.Effect<void>
  /**
   * Makes a value part of the project's identity, such as a compiler's version or a hash of a database schema. The
   * value must be JSON.
   */
  readonly fingerprint: (value: Schema.Json) => Effect.Effect<void>
}>()("effect-content-mapper/ProjectFiles") {}

/**
 * Finds out what a project depends on.
 *
 * @internal
 */
export interface Tracker {
  /** Remembers what is read through it, whether or not the read succeeds. */
  readonly services: Context.Context<never>
  /** Ends tracking. TypeScript only accepts dependencies while a project opens, so later reads log a warning. */
  readonly finish: Effect.Effect<{
    /** Changes when a watched file or a fingerprint does. Empty for a project that depends on nothing. */
    readonly configIdentity: string
    /** Absolute paths, sorted. */
    readonly watchedFiles: ReadonlyArray<string>
  }>
}

/** @internal */
export const untracked: Tracker = {
  services: Context.empty(),
  finish: Effect.succeed({ configIdentity: "", watchedFiles: [] })
}

/** @internal */
export const track: Effect.Effect<Tracker, never, FileSystem.FileSystem | Path.Path | Digest.Digest> = Effect.gen(
  function*() {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const digest = yield* Digest.Digest
    const files = new Set<string>()
    const fingerprints: Array<Schema.Json> = []
    let finished = false

    const watch = (file: string) =>
      Effect.suspend(() => {
        const absolute = path.resolve(file)
        const isLate = finished && !files.has(absolute)
        files.add(absolute)
        return isLate
          ? Effect.logWarning(
            `${absolute} was read during a transform. TypeScript does not watch it, so changes to it are missed. ` +
              "Read it in the project layer instead."
          )
          : Effect.void
      })

    return {
      services: Context.make(FileSystem.FileSystem, watchedFileSystem(fs, watch)).pipe(
        Context.add(ProjectFiles, {
          watch,
          fingerprint: (value) =>
            Effect.sync(() => {
              fingerprints.push(value)
            })
        })
      ),
      finish: Effect.gen(function*() {
        finished = true
        const watchedFiles = Array.sort(files, Order.String)
        const contents = yield* Effect.forEach(watchedFiles, (file) => describe(fs, digest, file), { concurrency: 16 })
        const json = yield* Effect.orDie(encodeJson([contents, fingerprints]))
        return { configIdentity: yield* digest.digestHex(Digest.sha256, encoder.encode(json)), watchedFiles }
      })
    }
  }
)

/** `make` derives the remaining methods, such as `readFileString` and `glob`, from these. */
const watchedFileSystem = (fs: FileSystem.FileSystem, watch: (path: string) => Effect.Effect<void>) => {
  const watched =
    <Args extends ReadonlyArray<unknown>, A, E, R>(read: (path: string, ...args: Args) => Effect.Effect<A, E, R>) =>
    (path: string, ...args: Args) => Effect.andThen(watch(path), read(path, ...args))
  return FileSystem.make({
    ...fs,
    access: watched(fs.access),
    lstat: watched(fs.lstat),
    open: watched(fs.open),
    readDirectory: watched(fs.readDirectory),
    readDirectoryEntries: watched(fs.readDirectoryEntries),
    readFile: watched(fs.readFile),
    readLink: watched(fs.readLink),
    realPath: watched(fs.realPath),
    stat: watched(fs.stat)
  })
}

/** A file is identified by its content, a directory by its entries, and a missing path by being missing. */
const describe = (fs: FileSystem.FileSystem, digest: Digest.Digest["Service"], path: string) =>
  fs.readFile(path).pipe(
    Effect.flatMap((content) => digest.digestHex(Digest.sha256, content)),
    Effect.catch(() => Effect.map(fs.readDirectory(path), Array.sort(Order.String))),
    Effect.orElseSucceed(() => null),
    Effect.map((content) => [path, content] as const)
  )

const encoder = new TextEncoder()
const encodeJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Json))
