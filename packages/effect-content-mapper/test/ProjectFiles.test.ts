/**
 * What TypeScript learns about the files and values that a mapper's output depends on. These tests use real files.
 */
import { NodeServices } from "@effect/platform-node"
import { describe, expect, layer } from "@effect/vitest"
import * as ContentMapper from "effect-content-mapper/ContentMapper"
import * as ContentMapperClient from "effect-content-mapper/ContentMapperClient"
import { ProjectFiles } from "effect-content-mapper/ProjectFiles"
import * as VirtualFile from "effect-content-mapper/VirtualFile"
import * as Array from "effect/Array"
import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Layer from "effect/Layer"
import * as Logger from "effect/Logger"
import * as Path from "effect/Path"

const Dynamic = ContentMapper.make("dynamic", { extensions: [".dynamic"], dynamicConfig: true })
const nothing = Effect.succeed(VirtualFile.ts``)

/** Opens a project whose layer runs an effect, and says what TypeScript is told about it. */
const open = <A, E>(
  setUp: Effect.Effect<A, E, ContentMapper.ProjectServices<"dynamic", true>>
) =>
  ContentMapperClient.open(
    Dynamic,
    Dynamic.toLayer({ project: Layer.effectDiscard(setUp), transform: () => nothing })
  ).pipe(
    Effect.map(({ configIdentity, watchedFiles }) => ({ configIdentity, watchedFiles })),
    Effect.scoped
  )

const read = (path: string) => Effect.flatMap(FileSystem.FileSystem, (fs) => fs.readFileString(path))
const write = (path: string, content: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.writeFileString(path, content))
const fingerprint = (value: string) => Effect.flatMap(ProjectFiles, (files) => files.fingerprint(value))
const watch = (path: string) => Effect.flatMap(ProjectFiles, (files) => files.watch(path))

/** A temporary folder with a file called `schema.sql`. */
const makeFolder = Effect.gen(function*() {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const folder = yield* fs.makeTempDirectoryScoped()
  const schema = path.join(folder, "schema.sql")
  yield* fs.writeFileString(schema, "create table users")
  return { folder, schema, missing: path.join(folder, "missing.sql") }
})

layer(NodeServices.layer)((it) => {
  describe("the files that TypeScript watches", () => {
    it.effect("are those that the project layer reads", () =>
      Effect.gen(function*() {
        const { schema } = yield* makeFolder
        expect((yield* open(read(schema))).watchedFiles).toStrictEqual([schema])
      }))

    it.effect("are listed once, and in order", () =>
      Effect.gen(function*() {
        const { missing, schema } = yield* makeFolder
        const reading = Effect.all([read(schema), Effect.ignore(read(missing)), read(schema)])
        expect((yield* open(reading)).watchedFiles).toStrictEqual([missing, schema])
      }))

    it.effect("include one that is missing, so that TypeScript notices when it appears", () =>
      Effect.gen(function*() {
        const { missing } = yield* makeFolder
        expect((yield* open(read(missing))).watchedFiles).toStrictEqual([missing])
      }))

    it.effect("include one that something else reads", () =>
      Effect.gen(function*() {
        const { schema } = yield* makeFolder
        expect((yield* open(watch(schema))).watchedFiles).toStrictEqual([schema])
      }))

    it.effect("have absolute paths", () =>
      Effect.gen(function*() {
        const path = yield* Path.Path
        expect((yield* open(watch("schema.sql"))).watchedFiles).toStrictEqual([path.resolve("schema.sql")])
      }))
  })

  describe("the identity of a project", () => {
    it.effect("is the same as long as nothing changes", () =>
      Effect.gen(function*() {
        const { schema } = yield* makeFolder
        const before = yield* open(read(schema))
        expect(before.configIdentity).toMatch(/^[0-9a-f]{64}$/)
        expect((yield* open(read(schema))).configIdentity).toBe(before.configIdentity)
      }))

    it.effect("changes with the content of a file", () =>
      Effect.gen(function*() {
        const { schema } = yield* makeFolder
        const before = yield* open(read(schema))
        yield* write(schema, "create table orders")
        expect((yield* open(read(schema))).configIdentity).not.toBe(before.configIdentity)
      }))

    it.effect("changes when a file appears", () =>
      Effect.gen(function*() {
        const { missing } = yield* makeFolder
        const before = yield* open(watch(missing))
        yield* write(missing, "")
        expect((yield* open(watch(missing))).configIdentity).not.toBe(before.configIdentity)
      }))

    it.effect("changes with the names in a folder", () =>
      Effect.gen(function*() {
        const { folder, missing } = yield* makeFolder
        const list = Effect.flatMap(FileSystem.FileSystem, (fs) => fs.readDirectory(folder))
        const before = yield* open(list)
        yield* write(missing, "")
        expect((yield* open(list)).configIdentity).not.toBe(before.configIdentity)
      }))

    it.effect("changes with a value that is made part of it", () =>
      Effect.gen(function*() {
        const before = yield* open(fingerprint("version 1"))
        expect((yield* open(fingerprint("version 1"))).configIdentity).toBe(before.configIdentity)
        expect((yield* open(fingerprint("version 2"))).configIdentity).not.toBe(before.configIdentity)
      }))

    it.effect("is marked when the project cannot open, so that TypeScript does not keep what it got", () =>
      Effect.gen(function*() {
        const { missing } = yield* makeFolder
        expect((yield* open(read(missing))).configIdentity).toMatch(/^failed:[0-9a-f]{64}$/)
      }))

    it.effect("is there even when the mapper cannot start", () =>
      Effect.gen(function*() {
        const project = yield* ContentMapperClient.open(Dynamic, Dynamic.toLayer(Effect.fail("There is no license")))
        expect(project.configIdentity).toBe("failed:unknown")
      }))
  })

  describe("a mapper without dynamicConfig", () => {
    const Static = ContentMapper.make("static", { extensions: [".static"] })

    it.effect("tells TypeScript nothing, because it would refuse that", () =>
      Effect.gen(function*() {
        const { configIdentity, watchedFiles } = yield* ContentMapperClient.open(
          Static,
          Static.toLayer({ transform: () => nothing })
        )
        expect({ configIdentity, watchedFiles }).toStrictEqual({ configIdentity: "", watchedFiles: [] })
      }))

    it.effect("does not do so when it cannot start either", () =>
      Effect.gen(function*() {
        const { configIdentity, watchedFiles } = yield* ContentMapperClient.open(
          Static,
          Static.toLayer(Effect.fail("There is no license"))
        )
        expect({ configIdentity, watchedFiles }).toStrictEqual({ configIdentity: "", watchedFiles: [] })
      }))
  })

  describe("a file that a transform reads", () => {
    /** What is logged when a project layer reads one file, and its transforms another. */
    const warnings = Effect.fnUntraced(function*(early: string, late: string) {
      const logs: Array<unknown> = []
      const logger = Logger.make(({ message }) => logs.push(message))
      const handler = Dynamic.toLayer({
        project: Layer.effectDiscard(read(early)),
        transform: () => Effect.andThen(Effect.orDie(read(late)), nothing)
      })
      yield* ContentMapperClient.open(Dynamic, handler).pipe(
        Effect.flatMap((project) => Effect.andThen(project.transform(""), project.transform(""))),
        Effect.provideService(Logger.CurrentLoggers, new Set([logger]))
      )
      return Array.flatten(Array.map(logs, Array.ensure))
    })

    it.effect("is worth a warning, but only one, because TypeScript cannot watch it any more", () =>
      Effect.gen(function*() {
        const { missing, schema } = yield* makeFolder
        yield* write(missing, "")
        expect(yield* warnings(schema, missing)).toStrictEqual([
          `${missing} was read during a transform. TypeScript does not watch it, so changes to it are missed. ` +
          "Read it in the project layer instead."
        ])
      }))

    it.effect("is fine if the project layer has read it too", () =>
      Effect.gen(function*() {
        const { schema } = yield* makeFolder
        expect(yield* warnings(schema, schema)).toStrictEqual([])
      }))
  })
})
