import { describe, it } from "@effect/vitest"
import {
  Cause,
  Context,
  Deferred,
  Effect,
  ErrorReporter,
  Exit,
  Fiber,
  FileSystem,
  Layer,
  Logger,
  Metric,
  Option,
  Path,
  Request,
  RequestResolver,
  Schema
} from "effect"
import {
  type ContentMapper,
  ContentMapperClient,
  ContentMapperServer,
  Diagnostic,
  ProjectFiles,
  Protocol,
  Span,
  VirtualFile
} from "effect-content-mapper"
import { RpcTest } from "effect/rpc"
import { Assert, TestClock } from "effect/testing"
import { Copy, CopyLive, everything, Names, NamesLive } from "../fixtures/mappers.ts"
import * as Memory from "../support/memory.ts"

type CopyHandler<E = never> = Layer.Layer<ContentMapper.Handler<"copy">, E>

/** What TypeScript gets for one file, from a project that is open just for it. */
const transform = <E>(handler: CopyHandler<E>, text = "", settings?: ContentMapperClient.Settings<typeof Copy>) =>
  Effect.flatMap(ContentMapperClient.open(Copy, handler, settings), (project) => project.transform(text))

/** Talks to a mapper like TypeScript does, for cases with more than one project. */
const connect = Effect.fnUntraced(function*<E>(handler: CopyHandler<E>) {
  const handlers = yield* Layer.build(ContentMapperServer.layerHandlers(Copy, handler))
  const client = yield* RpcTest.makeClient(Protocol.Rpcs, { disableFatalDefects: true }).pipe(
    Effect.provideContext(handlers)
  )
  return {
    initialize: client.initialize({ locale: Option.none(), positionEncodings: ["utf-16"] }),
    open: (projectHandle: string, options?: typeof Copy.options.Encoded) =>
      client.openProject({
        configFileName: `/${projectHandle}/tsconfig.json`,
        projectHandle,
        compilerOptions: {},
        options
      }),
    transform: (projectHandle: string) =>
      Effect.map(client.transform({ fileName: "/a.copy", content: "", projectHandle }), (_) => _.text),
    close: (projectHandle: string) => client.closeProject({ projectHandle })
  }
})

const succeed = () => Effect.succeed(VirtualFile.ts``)
const diagnostic = (message: string, start: number, end: number, code = 1) =>
  new Diagnostic.Diagnostic({ message, span: Span.make(start, end), code })

/** Collects what would be logged and reported. */
const listen = () => {
  const logs: Array<string> = []
  const reports: Array<string> = []
  const layer = Layer.mergeAll(
    Logger.layer([Logger.make(({ cause, message }) => logs.push(`${message}\n${Cause.pretty(cause)}`))]),
    ErrorReporter.layer([ErrorReporter.make(({ error }) => reports.push(error.message))])
  )
  return { logs, reports, layer }
}

describe("transform", () => {
  it.effect("runs a mapper with its decoded options", () =>
    Effect.gen(function*() {
      const { annotated } = yield* transform(CopyLive, "let a", { options: { prefix: "/* hi */ " } })
      Assert.equals(annotated, "/* hi */ let a\n         ^^^^^ 0:0 let a")
    }))

  it.effect("shows typed failures inside the file, and spares files that import it", () =>
    Effect.gen(function*() {
      const problems = [diagnostic("a", 0, 2, 7), diagnostic("b", 9, 12), diagnostic("c", NaN, 1)] as const
      const output = yield* transform(Copy.toLayer({ transform: () => Effect.fail(problems) }), "😀b")
      Assert.equals(output.diagnostics, [diagnostic("a", 0, 2, 7), diagnostic("b", 3, 3), diagnostic("c", 0, 0)])
      Assert.equals(output.text, "declare const _default: any\nexport default _default\n")
      const single = yield* transform(Copy.toLayer({ transform: () => Effect.fail(problems[0]) }), "😀b")
      Assert.equals(single.diagnostics, [problems[0]])
    }))

  it.effect("shows a crash, and logs and reports it with its trace", () =>
    Effect.gen(function*() {
      const { layer, logs, reports } = listen()
      const crash = Copy.toLayer({
        transform: () => {
          throw new TypeError("x is not a function")
        }
      })
      const { diagnostics } = yield* Effect.provide(transform(crash), layer)
      Assert.equals(diagnostics.map((_) => [_.code, _.message.split("\n")]), [[0, [
        "The mapper crashed: x is not a function",
        "Set TS_CONTENT_MAPPER_DEBUG=1 and run tsc again for the full trace."
      ]]])
      Assert.equals(logs.length, 1)
      Assert.match(logs[0]!, /^Could not transform \/project\/src\/file\.copy\nTypeError: x is not a function\n +at /)
      Assert.equals(reports, ["x is not a function"])
    }))

  it.effect("does not log or report what is wrong with the file", () =>
    Effect.gen(function*() {
      const { layer, logs, reports } = listen()
      const failing = Copy.toLayer({ transform: () => Effect.fail(diagnostic("typo", 0, 0)) })
      yield* Effect.provide(transform(failing), layer)
      Assert.equals([logs, reports], [[], []])
    }))

  it.effect("shows a mapping outside the file as a crash", () =>
    Effect.gen(function*() {
      const wrong = Copy.toLayer({ transform: () => Effect.succeed(VirtualFile.ts`${Span.make(0, 99)}`) })
      const { diagnostics } = yield* transform(wrong, "abc")
      Assert.includes(
        diagnostics[0]!.message,
        "The mapper crashed: The span [0, 99) is not inside /project/src/file.copy"
      )
    }))

  it.effect("returns partial code, supplemental files, and the errors of them all", () =>
    Effect.gen(function*() {
      const nested = VirtualFile.ts`nested`.withDiagnostics([diagnostic("nested", 0, 0)])
      const extra = VirtualFile.tsx`<div/>`.withDiagnostics([diagnostic("extra", 1, 9)]).withSupplemental([nested])
      const { diagnostics, supplemental, text } = yield* transform(
        Copy.toLayer({
          transform: (file) =>
            Effect.succeed(
              VirtualFile.ts`export const ok = ${everything(file)}`
                .withDiagnostics([diagnostic("main", 0, 1)])
                .withSupplemental([extra])
            )
        }),
        "1"
      )
      Assert.equals(text, "export const ok = 1")
      Assert.equals(supplemental.map((_) => [_.extension, _.text]), [[".tsx", "<div/>"], [".ts", "nested"]])
      Assert.equals(diagnostics, [diagnostic("main", 0, 1), diagnostic("extra", 1, 1), diagnostic("nested", 0, 0)])
    }))

  it.effect("runs many at once, and closes what each opened when it ends", () =>
    Effect.gen(function*() {
      const open = new Set<string>()
      const project = yield* ContentMapperClient.open(
        Copy,
        Copy.toLayer({
          transform: Effect.fnUntraced(function*({ text }) {
            yield* Effect.acquireRelease(Effect.sync(() => open.add(text)), () => Effect.sync(() => open.delete(text)))
            yield* Effect.sleep(`${text.length} minutes`)
            return VirtualFile.ts``
          })
        })
      )
      const running = yield* Effect.forkChild(
        Effect.forEach(["a", "bb", "ccc"], (_) => project.transform(_), { concurrency: "unbounded" })
      )
      yield* TestClock.adjust("1 minute")
      Assert.equals([...open], ["bb", "ccc"])
      yield* TestClock.adjust("2 minutes")
      yield* Fiber.join(running)
      Assert.equals([...open], [])
    }))
})

describe("projects", () => {
  it.effect("show wrong options in tsconfig.json, and only there", () =>
    Effect.gen(function*() {
      const options = { prefix: 1, list: [1, "x"], typo: true } as unknown as typeof Copy.options.Encoded
      const project = yield* ContentMapperClient.open(Copy, CopyLive, { options })
      Assert.sameMembers(project.optionDiagnostics.map(String), [
        "options.prefix: Expected string",
        "options.list.1: Expected number",
        "options.typo: Expected no excess property"
      ])
      Assert.equals((yield* project.transform("a")).diagnostics, [])
      const { optionDiagnostics } = yield* ContentMapperClient.open(Copy, CopyLive, { options: 5 as {} })
      Assert.equals(optionDiagnostics.map(String), ["options: Expected object"])
    }))

  it.effect("know their configuration, but only the compiler options the mapper declared", () =>
    Effect.gen(function*() {
      const describe = Effect.fnUntraced(function*(settings?: ContentMapperClient.Settings<typeof Copy>) {
        const paths = ["a.json", "../a.json", "/a.json", "\\\\host\\a.json", "C:\\a.json", "c:/a.json"]
        const seen = yield* Deferred.make<unknown>()
        yield* transform(
          Copy.toLayer({
            transform: Effect.fnUntraced(function*() {
              const { compilerOptions, configFile, locale, options, resolve } = yield* Copy.Project
              yield* Deferred.succeed(seen, [configFile, locale, options, compilerOptions, paths.map(resolve)])
              return VirtualFile.ts``
            })
          }),
          "",
          settings
        )
        return yield* Deferred.await(seen)
      })
      const compilerOptions = { jsx: 4, target: 99 }
      const absolute = ["/a.json", "\\\\host\\a.json", "C:\\a.json", "c:/a.json"]
      Assert.equals(yield* describe({ compilerOptions, locale: "de", options: { list: [] } }), [
        Option.some("/project/tsconfig.json"),
        Option.some("de"),
        { list: [] },
        { jsx: 4 },
        ["/project/a.json", "/project/../a.json", ...absolute]
      ])
      Assert.equals(yield* describe({ configFile: "" }), [
        Option.none(),
        Option.none(),
        {},
        {},
        ["a.json", "../a.json", ...absolute]
      ])
    }))

  const Action = Schema.Struct({
    type: Schema.Literals(["open", "transform", "close"]),
    project: Schema.Literals(["a", "b", "c"])
  })

  it.effect.prop(
    "have services of their own, whatever order requests come in",
    { actions: Schema.Array(Action) },
    Effect.fnUntraced(function*({ actions }) {
      class Counter extends Context.Service<Counter, { count: number }>()("test/Counter") {}
      const actual: Array<string> = []
      const expected: Array<string> = []
      // TypeScript only talks about projects it has opened, and opens each once.
      const model = new Map<string, number>()
      yield* Effect.gen(function*() {
        const client = yield* connect(Copy.toLayer({
          project: Layer.effect(
            Counter,
            Effect.gen(function*() {
              const { options } = yield* Copy.Project
              yield* Effect.addFinalizer(() => Effect.sync(() => actual.push(`close ${options.prefix}`)))
              actual.push(`open ${options.prefix}`)
              return { count: 0 }
            })
          ),
          transform: Effect.fnUntraced(function*() {
            const { options } = yield* Copy.Project
            const counter = yield* Counter
            return VirtualFile.ts`transform ${options.prefix!} ${++counter.count}`
          })
        }))
        for (const { project, type } of actions) {
          const count = model.get(project)
          if ((count === undefined) !== (type === "open")) continue
          if (type === "open") {
            model.set(project, 0)
            expected.push(`open ${project}`)
            yield* client.open(project, { prefix: project })
          } else if (type === "transform") {
            model.set(project, count! + 1)
            expected.push(`transform ${project} ${count! + 1}`)
            actual.push(yield* client.transform(project))
          } else {
            model.delete(project)
            expected.push(`close ${project}`)
            yield* client.close(project)
          }
        }
        Assert.equals(actual, expected)
      }).pipe(Effect.scoped)
      // Whatever is still open closes with the server.
      Assert.sameMembers(actual.slice(expected.length), [...model.keys()].map((project) => `close ${project}`))
    })
  )

  it.effect("wait for running transforms before they close, and for finalizers before they answer", () =>
    Effect.gen(function*() {
      const events: Array<string> = []
      const record = (event: string) => Effect.sync(() => events.push(event))
      const client = yield* connect(Copy.toLayer({
        project: Layer.effectDiscard(
          Effect.addFinalizer(() => Effect.andThen(Effect.sleep("1 minute"), record("finalized")))
        ),
        transform: () => Effect.sleep("1 minute").pipe(Effect.andThen(record("transformed")), Effect.andThen(succeed()))
      }))
      yield* client.open("p")
      yield* Effect.forkChild(client.transform("p"))
      yield* Effect.forkChild(Effect.andThen(client.close("p"), record("closed")))
      yield* TestClock.adjust("59 seconds")
      Assert.equals([...events], [])
      yield* TestClock.adjust("1 minute")
      Assert.equals([...events], ["transformed"])
      yield* TestClock.adjust("1 second")
      Assert.equals([...events], ["transformed", "finalized", "closed"])
    }))

  it.effect("close even when a finalizer crashes, and log why", () =>
    Effect.gen(function*() {
      const { layer, logs } = listen()
      const project = Layer.effectDiscard(Effect.addFinalizer(() => Effect.die(new Error("disk is full"))))
      const client = yield* Effect.provide(connect(Copy.toLayer({ project, transform: succeed })), layer)
      yield* client.open("p")
      Assert.isNull(yield* client.close("p"))
      Assert.equals(logs.length, 1)
      Assert.includes(logs[0]!, "Could not close a project cleanly\nError: disk is full")
    }))
})

describe("startup", () => {
  it.effect("answers TypeScript before services are ready", () =>
    Effect.gen(function*() {
      const client = yield* connect(Copy.toLayer(
        Effect.as(Effect.sleep("1 minute"), { transform: () => Effect.succeed(VirtualFile.ts`ready`) })
      ))
      Assert.equals(yield* client.initialize, { positionEncoding: "utf-16", diagnosticSource: "copy" })
      const opening = yield* Effect.forkChild(client.open("p"))
      yield* TestClock.adjust("59 seconds")
      Assert.isUndefined(opening.pollUnsafe())
      yield* TestClock.adjust("1 second")
      yield* Fiber.join(opening)
      Assert.equals(yield* client.transform("p"), "ready")
    }))

  class Boom extends Schema.TaggedError<Boom>()("Boom", { message: Schema.String }) {}
  const failingProject = <E>(effect: Effect.Effect<never, E>) =>
    Copy.toLayer({ project: Layer.effectDiscard(effect), transform: succeed })
  const badTheme = new Diagnostic.OptionDiagnostic({ message: "unknown theme", path: ["list", 0], code: 3 })

  it.effect.each<[string, CopyHandler<unknown>, string, number]>([
    ["a mapper that fails", Copy.toLayer(Effect.fail(new Boom({ message: "no license" }))), "options: no license", 1],
    ["a mapper that crashes", Copy.toLayer(Effect.die("bad wasm")), "options: The mapper crashed: bad wasm\n", 0],
    [
      "a project that fails",
      failingProject(Effect.fail(new Boom({ message: "db is down" }))),
      "options: db is down",
      1
    ],
    ["a project that crashes", failingProject(Effect.die("no memory")), "options: The mapper crashed: no memory\n", 0],
    ["an option that is wrong", failingProject(Effect.fail(badTheme)), "options.list.0: unknown theme", 3]
  ])("shows %s in tsconfig.json", ([, handler, message, code]) =>
    Effect.gen(function*() {
      const { layer, logs } = listen()
      const project = yield* Effect.provide(ContentMapperClient.open(Copy, handler), layer)
      const [problem, ...others] = project.optionDiagnostics
      Assert.equals(others, [])
      Assert.includes(String(problem), message)
      Assert.equals(problem?.code, code)
      Assert.equals((yield* project.transform("")).diagnostics, [])
      // Only crashes are for the author of the mapper.
      Assert.equals(logs.map((_) => _.split("\n")[0]), code === 0 ? ["Could not open /project/tsconfig.json"] : [])
    }))
})

describe("dynamic configuration", () => {
  /** Opens a project and closes it again. */
  const open = <E>(
    contents: Record<string, string>,
    handler: Layer.Layer<ContentMapper.Handler<"names">, E, FileSystem.FileSystem | Path.Path> = NamesLive,
    options?: typeof Names.options.Encoded
  ) => Effect.scoped(ContentMapperClient.open(Names, handler, { options })).pipe(Effect.provide(Memory.layer(contents)))

  it.effect("watches what the project layer reads, and identifies the project by its content", () =>
    Effect.gen(function*() {
      const first = yield* open({ "/project/names.json": "[\"a\"]" })
      Assert.equals(first.watchedFiles, ["/project/names.json"])
      Assert.match(first.configIdentity, /^[0-9a-f]{64}$/)
      Assert.equals((yield* open({ "/project/names.json": "[\"a\"]" })).configIdentity, first.configIdentity)
      Assert.notEquals((yield* open({ "/project/names.json": "[\"b\"]" })).configIdentity, first.configIdentity)
    }))

  it.effect("takes fingerprints and files that something else reads into account", () =>
    Effect.gen(function*() {
      const identify = Effect.fnUntraced(function*(version: number, content: string) {
        const project = Layer.effectDiscard(Effect.gen(function*() {
          const files = yield* ProjectFiles.ProjectFiles
          yield* files.fingerprint({ version })
          yield* files.watch("/z.js")
          yield* files.watch("/b/../a.js")
        }))
        const opened = yield* open({ "/a.js": content }, Names.toLayer({ project, transform: succeed }))
        Assert.equals(opened.watchedFiles, ["/a.js", "/z.js"])
        return opened.configIdentity
      })
      const identities = yield* Effect.all([identify(1, "a"), identify(1, "a"), identify(2, "a"), identify(1, "b")])
      Assert.equals(new Set(identities).size, 3)
      Assert.equals(identities[0], identities[1])
    }))

  it.effect("watches a missing file, and marks the project as failed so that nothing is cached", () =>
    Effect.gen(function*() {
      const project = yield* open({}, NamesLive, { file: "later.json" })
      Assert.equals(project.watchedFiles, ["/project/later.json"])
      Assert.includes(project.optionDiagnostics[0]!.message, "/project/later.json")
      Assert.match(project.configIdentity, /^failed:[0-9a-f]{64}$/)
    }))

  it.effect("identifies a project even if its mapper cannot start", () =>
    Effect.gen(function*() {
      const project = yield* open({}, Names.toLayer(Effect.fail("no license")))
      Assert.equals([project.configIdentity, project.watchedFiles], ["failed:unknown", []])
    }))

  it.effect("sends neither files nor an identity for a mapper without it", () =>
    Effect.gen(function*() {
      const project = yield* ContentMapperClient.open(Copy, CopyLive)
      Assert.equals([project.configIdentity, project.watchedFiles], ["", []])
      const failed = yield* ContentMapperClient.open(Copy, Copy.toLayer(Effect.fail("no license")))
      Assert.equals([failed.configIdentity, failed.watchedFiles], ["", []])
    }))

  it.effect("identifies a folder by the names in it, in any order", () =>
    Effect.gen(function*() {
      const identify = (entries: Array<string>) =>
        ContentMapperClient.open(
          Names,
          Names.toLayer({
            project: Layer.effectDiscard(Effect.flatMap(FileSystem.FileSystem, (_) => _.readDirectory("/folder"))),
            transform: succeed
          })
        ).pipe(
          Effect.map((_) => _.configIdentity),
          Effect.provide([Path.layer, FileSystem.layerNoop({ readDirectory: () => Effect.succeed(entries) })])
        )
      const first = yield* identify(["a", "b"])
      Assert.equals(yield* identify(["b", "a"]), first)
      Assert.notEquals(yield* identify(["a", "c"]), first)
    }))

  it.effect("warns once about a file that a transform reads", () =>
    Effect.gen(function*() {
      const { layer, logs } = listen()
      const readBoth = Effect.fnUntraced(function*() {
        const fs = yield* FileSystem.FileSystem
        yield* Effect.ignore(fs.readFileString("/project/names.json"))
        yield* Effect.ignore(fs.readFileString("/project/late.json"))
      })
      const project = yield* ContentMapperClient.open(
        Names,
        Names.toLayer({
          project: Layer.effectDiscard(Effect.flatMap(FileSystem.FileSystem, (_) => _.readFile("/project/names.json"))),
          transform: () => Effect.andThen(readBoth(), succeed())
        })
      )
      yield* Effect.andThen(project.transform(""), project.transform("")).pipe(Effect.provide(layer))
      Assert.equals(logs, [
        "/project/late.json was read during a transform. TypeScript does not watch it, so changes to it are missed. " +
        "Read it in the project layer instead.\n"
      ])
    }).pipe(Effect.provide(Memory.layer({ "/project/names.json": "[]" }))))
})

describe("with the rest of Effect", () => {
  it.effect("uses the services a mapper was given, not others of the same kind around the server", () =>
    Effect.gen(function*() {
      class Theme extends Context.Service<Theme, string>()("test/Theme") {}
      const seen: Array<string> = []
      const look = Effect.map(Theme, (theme) => seen.push(theme))
      const handler = Copy.toLayer({
        project: Layer.effectDiscard(look),
        transform: () => Effect.andThen(look, succeed())
      })
      yield* transform(Layer.provide(handler, Layer.succeed(Theme, "given"))).pipe(
        Effect.provideService(Theme, "around")
      )
      Assert.equals(seen, ["given", "given"])
    }))

  it.effect("batches requests of concurrent transforms", () =>
    Effect.gen(function*() {
      class GetType extends Request.Class<{ readonly name: string }, string> {}
      const batches: Array<number> = []
      const resolver = RequestResolver.make<GetType>((entries) =>
        Effect.sync(() => {
          batches.push(entries.length)
          for (const entry of entries) entry.completeUnsafe(Exit.succeed(entry.request.name.toUpperCase()))
        })
      )
      const project = yield* ContentMapperClient.open(
        Copy,
        Copy.toLayer({
          transform: (file) =>
            Effect.map(Effect.request(new GetType({ name: file.text }), resolver), (type) => VirtualFile.ts`${type}`)
        })
      )
      const outputs = yield* Effect.forEach(["a", "b", "c"], (_) => project.transform(_), { concurrency: "unbounded" })
      Assert.equals(outputs.map((_) => _.text), ["A", "B", "C"])
      Assert.equals(batches, [3])
    }))

  it.effect("measures transforms and open projects", () =>
    Effect.gen(function*() {
      const { openProjects, transformDuration } = ContentMapperServer
      // Dashboards depend on these.
      Assert.equals(transformDuration.id, "content_mapper_transform_duration")
      Assert.equals(openProjects.id, "content_mapper_open_projects")
      const read = <I, O>(metric: Metric.Metric<I, O>) =>
        Metric.value(Metric.withAttributes(metric, { mapper: "copy" }))
      const before = yield* read(transformDuration)
      const client = yield* connect(
        Copy.toLayer({ transform: () => Effect.andThen(Effect.sleep("2 seconds"), succeed()) })
      )
      yield* client.open("a")
      yield* client.open("b")
      Assert.equals((yield* read(openProjects)).value, 2)
      yield* Effect.forkChild(client.transform("a"))
      yield* TestClock.adjust("2 seconds")
      yield* client.close("a")
      Assert.equals((yield* read(openProjects)).value, 1)
      const after = yield* read(transformDuration)
      Assert.equals([after.count - before.count, after.sum - before.sum], [1, 2000])
    }))
})
