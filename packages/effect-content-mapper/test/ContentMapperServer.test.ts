/**
 * What TypeScript gets from a mapper, and when. These tests talk to the server in memory.
 */
import { describe, expect, it } from "@effect/vitest"
import * as ContentMapper from "effect-content-mapper/ContentMapper"
import * as ContentMapperClient from "effect-content-mapper/ContentMapperClient"
import * as ContentMapperServer from "effect-content-mapper/ContentMapperServer"
import * as Diagnostic from "effect-content-mapper/Diagnostic"
import * as Protocol from "effect-content-mapper/Protocol"
import * as Span from "effect-content-mapper/Span"
import * as VirtualFile from "effect-content-mapper/VirtualFile"
import * as Array from "effect/Array"
import * as Cause from "effect/Cause"
import * as Context from "effect/Context"
import * as Data from "effect/Data"
import * as Deferred from "effect/Deferred"
import * as Effect from "effect/Effect"
import * as ErrorReporter from "effect/ErrorReporter"
import * as Exit from "effect/Exit"
import * as Fiber from "effect/Fiber"
import * as Layer from "effect/Layer"
import * as Logger from "effect/Logger"
import * as Metric from "effect/Metric"
import * as Option from "effect/Option"
import * as Order from "effect/Order"
import * as Request from "effect/Request"
import * as RequestResolver from "effect/RequestResolver"
import * as RpcTest from "effect/rpc/RpcTest"
import * as Schema from "effect/Schema"
import * as TestClock from "effect/testing/TestClock"

const Page = ContentMapper.make("page", {
  extensions: [".page"],
  options: Schema.Struct({
    title: Schema.optionalKey(Schema.String),
    sizes: Schema.optionalKey(Schema.Array(Schema.FiniteFromString))
  }),
  compilerOptions: ["jsx", "strict"]
})

/** A mapper that generates the same text for every file. */
const constant = (text: string) => ({ transform: () => Effect.succeed(VirtualFile.ts`${text}`) })

/** Sends requests like TypeScript does. */
const connect = Effect.fnUntraced(function*<E>(handler: Layer.Layer<ContentMapper.Handler<"page">, E>) {
  const handlers = yield* Layer.build(ContentMapperServer.layerHandlers(Page, handler))
  const client = yield* Effect.provideContext(RpcTest.makeClient(Protocol.Rpcs), handlers)
  return {
    initialize: client.initialize({ locale: Option.none(), positionEncodings: ["utf-16"] }),
    open: (projectHandle: string, options: unknown = { title: projectHandle }) =>
      client.openProject({
        configFileName: `/${projectHandle}/tsconfig.json`,
        projectHandle,
        compilerOptions: {},
        options
      }),
    transform: (projectHandle: string) =>
      Effect.map(client.transform({ fileName: "/a.page", content: "", projectHandle }), (output) => output.text),
    close: (projectHandle: string) => client.closeProject({ projectHandle })
  }
})

/** Runs an effect, and returns what it logs. */
const logsOf = Effect.fnUntraced(function*<A, E, R>(effect: Effect.Effect<A, E, R>) {
  const logs: Array<{ readonly message: unknown; readonly trace: string }> = []
  const logger = Logger.make(({ cause, message }) => logs.push({ message, trace: Cause.pretty(cause) }))
  yield* Effect.provideService(effect, Logger.CurrentLoggers, new Set([logger]))
  return logs
})

const Json = Schema.fromJsonString(Schema.Unknown)

class Counter extends Context.Service<Counter, { next: number }>()("test/Counter") {}

/** A mapper that counts the files of each project, and says when their services come and go. */
const makeCounting = () => {
  const events: Array<string> = []
  const handler = Page.toLayer({
    project: Layer.effect(
      Counter,
      Effect.gen(function*() {
        const { options } = yield* Page.Project
        yield* Effect.acquireRelease(
          Effect.sync(() => events.push(`start ${options.title}`)),
          () => Effect.sync(() => events.push(`stop ${options.title}`))
        )
        return Counter.of({ next: 1 })
      })
    ),
    transform: () => Effect.map(Counter, (counter) => VirtualFile.ts`${counter.next++}`)
  })
  return { events, handler }
}

describe("a project", () => {
  /** What a mapper sees of its project, as the text that it generates. */
  const see = Effect.fnUntraced(function*(
    look: (project: Effect.Success<typeof Page.Project>) => unknown,
    settings?: ContentMapperClient.Settings<typeof Page>
  ) {
    const handler = Page.toLayer({
      transform: Effect.fnUntraced(function*() {
        const seen = look(yield* Page.Project)
        return VirtualFile.ts`${yield* Effect.orDie(Schema.encodeEffect(Json)(seen))}`
      })
    })
    const project = yield* ContentMapperClient.open(Page, handler, settings)
    return yield* Schema.decodeEffect(Json)((yield* project.transform("")).text)
  })

  it.effect("has its options, decoded", () =>
    Effect.gen(function*() {
      const options = yield* see((project) => project.options, { options: { title: "Home", sizes: ["1", "2"] } })
      expect(options).toStrictEqual({ title: "Home", sizes: [1, 2] })
    }))

  it.effect("has empty options when tsconfig.json has none", () =>
    Effect.gen(function*() {
      expect(yield* see((project) => project.options)).toStrictEqual({})
    }))

  it.effect("has the compiler options that the mapper asked for, and no others", () =>
    Effect.gen(function*() {
      const settings = { compilerOptions: { jsx: 4, target: 99 } }
      expect(yield* see((project) => project.compilerOptions, settings)).toStrictEqual({ jsx: 4 })
    }))

  it.effect("knows the language for errors", () =>
    Effect.gen(function*() {
      expect(yield* see((project) => Option.getOrNull(project.locale), { locale: "de" })).toBe("de")
      expect(yield* see((project) => Option.getOrNull(project.locale))).toBeNull()
    }))

  it.effect("knows where its tsconfig.json is", () =>
    Effect.gen(function*() {
      const settings = { configFile: "/app/tsconfig.json" }
      const path = yield* see((project) => Option.getOrNull(project.configFile), settings)
      expect(path).toBe("/app/tsconfig.json")
    }))

  it.effect("has no tsconfig.json when an editor opens a file on its own", () =>
    Effect.gen(function*() {
      expect(yield* see((project) => Option.getOrNull(project.configFile), { configFile: "" })).toBeNull()
    }))

  it.effect.each([
    { path: "schema.sql", resolved: "/app/schema.sql" },
    { path: "../schema.sql", resolved: "/app/../schema.sql" },
    { path: "/schema.sql", resolved: "/schema.sql" },
    { path: "C:\\schema.sql", resolved: "C:\\schema.sql" },
    { path: "\\\\server\\schema.sql", resolved: "\\\\server\\schema.sql" }
  ])("resolves $path from the folder of its tsconfig.json", ({ path, resolved }) =>
    Effect.gen(function*() {
      const settings = { configFile: "/app/tsconfig.json" }
      expect(yield* see((project) => project.resolve(path), settings)).toBe(resolved)
    }))

  it.effect("resolves a path from a folder that is written as on Windows", () =>
    Effect.gen(function*() {
      const settings = { configFile: "C:\\app\\tsconfig.json" }
      expect(yield* see((project) => project.resolve("schema.sql"), settings)).toBe("C:\\app\\schema.sql")
    }))
})

describe("a transform that fails", () => {
  const typo = Diagnostic.make("Expected }}", Span.make(1, 2), { code: 7 })

  /** What becomes of a file that cannot be transformed. */
  const fail = Effect.fnUntraced(
    function*(error: Diagnostic.Diagnostic | readonly [Diagnostic.Diagnostic, ...Array<Diagnostic.Diagnostic>]) {
      const project = yield* ContentMapperClient.open(Page, Page.toLayer({ transform: () => Effect.fail(error) }))
      return yield* project.transform("{{ a")
    }
  )

  it.effect("shows its diagnostic in the file", () =>
    Effect.gen(function*() {
      expect((yield* fail(typo)).diagnostics).toStrictEqual([typo])
    }))

  it.effect("can show several", () =>
    Effect.gen(function*() {
      const another = Diagnostic.make("Expected {{", Span.make(0, 1))
      expect((yield* fail([typo, another])).diagnostics).toStrictEqual([typo, another])
    }))

  it.effect("spares files that import the file an error about the import", () =>
    Effect.gen(function*() {
      expect((yield* fail(typo)).text).toBe("declare const _default: any\nexport default _default\n")
    }))

  it.effect("is not logged, because the file is wrong and not the mapper", () =>
    Effect.gen(function*() {
      expect(yield* logsOf(fail(typo))).toStrictEqual([])
    }))
})

describe("a transform that crashes", () => {
  const crash = Effect.gen(function*() {
    const handler = Page.toLayer({ transform: () => Effect.die(new TypeError("x is not a function")) })
    const project = yield* ContentMapperClient.open(Page, handler)
    return yield* project.transform("abc")
  })

  it.effect("shows the message in the file, and how to find out more", () =>
    Effect.gen(function*() {
      expect((yield* crash).diagnostics).toStrictEqual([
        Diagnostic.make(
          "The mapper crashed: x is not a function\n" +
            "Set TS_CONTENT_MAPPER_DEBUG=1 and run tsc again for the full trace.",
          Span.at(0),
          { code: 0 }
        )
      ])
    }))

  it.effect("is logged with its trace", () =>
    Effect.gen(function*() {
      const [log, ...others] = yield* logsOf(crash)
      expect(log?.message).toStrictEqual(["Could not transform /project/src/file.page"])
      expect(log?.trace ?? "").toMatch(/^TypeError: x is not a function\n +at /)
      expect(others).toStrictEqual([])
    }))

  it.effect("is reported", () =>
    Effect.gen(function*() {
      const reports: Array<unknown> = []
      const reporter = ErrorReporter.make(({ error }) => reports.push(error.message))
      yield* Effect.provideService(crash, ErrorReporter.CurrentErrorReporters, new Set([reporter]))
      expect(reports).toStrictEqual(["x is not a function"])
    }))

  it.effect("can have thrown an error instead of returning an effect", () =>
    Effect.gen(function*() {
      const handler = Page.toLayer({
        transform: () => {
          // oxlint-disable-next-line effect/noThrowStatement -- what this test is about
          throw new Cause.IllegalArgumentError("Oh no")
        }
      })
      const project = yield* ContentMapperClient.open(Page, handler)
      const [diagnostic] = (yield* project.transform("abc")).diagnostics
      expect(diagnostic?.message).toContain("The mapper crashed: Oh no")
    }))

  it.effect("can have mapped a place outside of the file", () =>
    Effect.gen(function*() {
      const handler = Page.toLayer({ transform: () => Effect.succeed(VirtualFile.ts`${Span.make(0, 9)}`) })
      const project = yield* ContentMapperClient.open(Page, handler)
      const [diagnostic] = (yield* project.transform("abc")).diagnostics
      expect(diagnostic?.message).toContain("The mapper crashed: The span [0, 9) is not inside /project/src/file.page")
    }))
})

/** What tsconfig.json shows about a project with this mapper. */
const optionErrorsOf = Effect.fnUntraced(function*<E>(handler: Layer.Layer<ContentMapper.Handler<"page">, E>) {
  const { optionDiagnostics } = yield* ContentMapperClient.open(Page, handler)
  return Array.map(optionDiagnostics, (diagnostic) => diagnostic.toString())
})

/** A mapper whose project layer only runs an effect. */
const withProject = <E>(project: Effect.Effect<void, E>) =>
  Page.toLayer({ ...constant(""), project: Layer.effectDiscard(project) })

describe("a project that cannot open", () => {
  it.effect("shows all options that are wrong", () =>
    Effect.gen(function*() {
      const { open } = yield* connect(Page.toLayer(constant("")))
      const { optionDiagnostics } = yield* open("a", { title: 1, sizes: ["1", 2], color: "red" })
      expect(Array.sort(Array.map(optionDiagnostics, (diagnostic) => diagnostic.toString()), Order.String))
        .toStrictEqual([
          "options.color: Expected no excess property",
          "options.sizes.1: Expected string",
          "options.title: Expected string"
        ])
    }))

  it.effect("says so when the options are not even an object", () =>
    Effect.gen(function*() {
      const { open } = yield* connect(Page.toLayer(constant("")))
      const { optionDiagnostics } = yield* open("a", 5)
      expect(Array.map(optionDiagnostics, (diagnostic) => diagnostic.toString())).toStrictEqual([
        "options: Expected object"
      ])
    }))

  it.effect("shows why the mapper could not start", () =>
    Effect.gen(function*() {
      class NoLicense extends Data.TaggedError("NoLicense")<{ readonly message: string }> {}
      const handler = Page.toLayer(Effect.fail(new NoLicense({ message: "There is no license" })))
      expect(yield* optionErrorsOf(handler)).toStrictEqual(["options: There is no license"])
    }))

  it.effect("shows why the project layer failed", () =>
    Effect.gen(function*() {
      const handler = withProject(Effect.fail("The database is down"))
      expect(yield* optionErrorsOf(handler)).toStrictEqual(["options: The database is down"])
    }))

  it.effect("shows which option the project layer does not like", () =>
    Effect.gen(function*() {
      const tooSmall = new Diagnostic.OptionDiagnostic({ message: "Too small", path: ["sizes", 0] })
      expect(yield* optionErrorsOf(withProject(Effect.fail(tooSmall)))).toStrictEqual(["options.sizes.0: Too small"])
    }))

  it.effect("shows a crash, and how to find out more", () =>
    Effect.gen(function*() {
      expect(yield* optionErrorsOf(withProject(Effect.die(new Error("Out of memory"))))).toStrictEqual([
        "options: The mapper crashed: Out of memory\n" +
        "Set TS_CONTENT_MAPPER_DEBUG=1 and run tsc again for the full trace."
      ])
    }))

  it.effect("takes an interruption for a crash", () =>
    Effect.gen(function*() {
      const [message] = yield* optionErrorsOf(withProject(Effect.interrupt))
      expect(message).toContain("options: The mapper crashed: All fibers interrupted without error")
    }))

  it.effect("has nothing to say about its files", () =>
    Effect.gen(function*() {
      const project = yield* ContentMapperClient.open(Page, Page.toLayer(Effect.fail("There is no license")))
      const { diagnostics, text } = yield* project.transform("{{ a")
      expect(diagnostics).toStrictEqual([])
      expect(text).toBe("declare const _default: any\nexport default _default\n")
    }))

  it.effect("is logged when the mapper is to blame", () =>
    Effect.gen(function*() {
      const handler = Page.toLayer(Effect.die(new Error("Out of memory")))
      const [log, ...others] = yield* logsOf(ContentMapperClient.open(Page, handler))
      expect(log?.message).toStrictEqual(["Could not open /project/tsconfig.json"])
      expect(log?.trace ?? "").toMatch(/^Error: Out of memory\n +at /)
      expect(others).toStrictEqual([])
    }))
})

describe("the services of a project", () => {
  it.effect("start when it opens and stop when it closes", () =>
    Effect.gen(function*() {
      const { events, handler } = makeCounting()
      const { close, open } = yield* connect(handler)
      yield* open("a")
      expect([...events]).toStrictEqual(["start a"])
      yield* close("a")
      expect([...events]).toStrictEqual(["start a", "stop a"])
    }))

  it.effect("are the same for all of its files", () =>
    Effect.gen(function*() {
      const { open, transform } = yield* connect(makeCounting().handler)
      yield* open("a")
      expect(yield* transform("a")).toBe("1")
      expect(yield* transform("a")).toBe("2")
    }))

  it.effect("are not those of another project", () =>
    Effect.gen(function*() {
      const { events, handler } = makeCounting()
      const { close, open, transform } = yield* connect(handler)
      yield* open("a")
      yield* open("b")
      expect(yield* transform("a")).toBe("1")
      expect(yield* transform("b")).toBe("1")
      yield* close("a")
      expect([...events]).toStrictEqual(["start a", "start b", "stop a"])
      expect(yield* transform("b")).toBe("2")
    }))

  it.effect("stop when the server does", () =>
    Effect.gen(function*() {
      const { events, handler } = makeCounting()
      yield* Effect.scoped(Effect.flatMap(connect(handler), ({ open }) => open("a")))
      expect(events).toStrictEqual(["start a", "stop a"])
    }))

  it.effect("stop when the project cannot open after all", () =>
    Effect.gen(function*() {
      const events: Array<string> = []
      const service = Layer.effectDiscard(Effect.addFinalizer(() => Effect.sync(() => events.push("stop"))))
      const failing = Layer.effectDiscard(Effect.fail("The database is down"))
      const handler = Page.toLayer({ ...constant(""), project: Layer.provideMerge(failing, service) })
      yield* ContentMapperClient.open(Page, handler)
      expect([...events]).toStrictEqual(["stop"])
    }))

  it.effect("stop after the transforms that still use them", () =>
    Effect.gen(function*() {
      const events: Array<string> = []
      const say = (event: string) => Effect.sync(() => events.push(event))
      const { close, open, transform } = yield* connect(Page.toLayer({
        project: Layer.effectDiscard(Effect.addFinalizer(() => say("stopped"))),
        transform: () => Effect.sleep("1 minute").pipe(Effect.andThen(say("transformed")), Effect.as(VirtualFile.ts``))
      }))
      yield* open("a")
      yield* Effect.forkChild(transform("a"))
      yield* Effect.forkChild(close("a"))
      yield* TestClock.adjust("1 minute")
      expect(events).toStrictEqual(["transformed", "stopped"])
    }))

  it.effect("stop before TypeScript gets its answer, because it kills the process then", () =>
    Effect.gen(function*() {
      const { close, open } = yield* connect(Page.toLayer({
        ...constant(""),
        project: Layer.effectDiscard(Effect.addFinalizer(() => Effect.sleep("1 minute")))
      }))
      yield* open("a")
      const closing = yield* Effect.forkChild(close("a"))
      yield* TestClock.adjust("59 seconds")
      expect(closing.pollUnsafe()).toBeUndefined()
      yield* TestClock.adjust("1 second")
      expect(yield* Fiber.join(closing)).toBeNull()
    }))

  it.effect("do not keep it open when they fail to stop", () =>
    Effect.gen(function*() {
      const [log, ...others] = yield* logsOf(Effect.gen(function*() {
        const { close, open } = yield* connect(Page.toLayer({
          ...constant(""),
          project: Layer.effectDiscard(Effect.addFinalizer(() => Effect.die(new Error("The disk is full"))))
        }))
        yield* open("a")
        expect(yield* close("a")).toBeNull()
      }))
      expect(log?.message).toStrictEqual(["Could not close a project cleanly"])
      expect(log?.trace).toContain("Error: The disk is full")
      expect(others).toStrictEqual([])
    }))
})

describe("a mapper that takes long to start", () => {
  const slow = Page.toLayer(Effect.delay(Effect.succeed(constant("ready")), "1 minute"))

  it.effect("answers TypeScript right away, which would kill it after five seconds", () =>
    Effect.gen(function*() {
      const { initialize } = yield* connect(slow)
      expect(yield* initialize).toStrictEqual({ positionEncoding: "utf-16", diagnosticSource: "page" })
    }))

  it.effect("makes the first project wait", () =>
    Effect.gen(function*() {
      const { open, transform } = yield* connect(slow)
      const opening = yield* Effect.forkChild(open("a"))
      yield* TestClock.adjust("59 seconds")
      expect(opening.pollUnsafe()).toBeUndefined()
      yield* TestClock.adjust("1 second")
      yield* Fiber.join(opening)
      expect(yield* transform("a")).toBe("ready")
    }))
})

describe("transforms", () => {
  it.effect("run at the same time", () =>
    Effect.gen(function*() {
      const project = yield* ContentMapperClient.open(
        Page,
        Page.toLayer({ transform: () => Effect.as(Effect.sleep("1 minute"), VirtualFile.ts``) })
      )
      const running = yield* Effect.forkChild(Effect.all([project.transform("a"), project.transform("b")], {
        concurrency: "unbounded"
      }))
      yield* TestClock.adjust("1 minute")
      expect((yield* Fiber.join(running)).length).toBe(2)
    }))

  it.effect("ask for things together", () =>
    Effect.gen(function*() {
      class TypeOf extends Request.Class<{ readonly column: string }, string> {}
      const queries: Array<ReadonlyArray<string>> = []
      const database = RequestResolver.make<TypeOf>((entries) =>
        Effect.sync(() => {
          queries.push(Array.map(entries, ({ request }) => request.column))
          for (const entry of entries) entry.completeUnsafe(Exit.succeed("number"))
        })
      )
      const project = yield* ContentMapperClient.open(
        Page,
        Page.toLayer({
          transform: ({ text }) =>
            Effect.map(Effect.request(new TypeOf({ column: text }), database), (type) => VirtualFile.ts`${type}`)
        })
      )
      yield* Effect.all([project.transform("id"), project.transform("age")], { concurrency: "unbounded" })
      expect(queries).toStrictEqual([["id", "age"]])
    }))

  it.effect("close what they opened as soon as they are done", () =>
    Effect.gen(function*() {
      const events: Array<string> = []
      const project = yield* ContentMapperClient.open(
        Page,
        Page.toLayer({
          transform: () =>
            Effect.as(Effect.addFinalizer(() => Effect.sync(() => events.push("closed"))), VirtualFile.ts``)
        })
      )
      yield* project.transform("")
      expect([...events]).toStrictEqual(["closed"])
    }))

  it.effect("use the services that the mapper was given, and not those around the server", () =>
    Effect.gen(function*() {
      class Theme extends Context.Service<Theme, string>()("test/Theme") {}
      const handler = Page.toLayer({ transform: () => Effect.map(Theme, (theme) => VirtualFile.ts`${theme}`) })
      const { text } = yield* ContentMapperClient.open(Page, Layer.provide(handler, Layer.succeed(Theme, "given")))
        .pipe(
          Effect.flatMap((project) => project.transform("")),
          Effect.provideService(Theme, "around")
        )
      expect(text).toBe("given")
    }))
})

describe("a request for a project that is not open", () => {
  it.effect.each(["transform", "close"] as const)("fails to %s it, and says why", (method) =>
    Effect.gen(function*() {
      const client = yield* connect(Page.toLayer(constant("")))
      const exit = yield* Effect.exit(client[method]("a"))
      expect(Exit.isFailure(exit)).toBe(true)
      if (Exit.isFailure(exit)) expect(Cause.pretty(exit.cause)).toContain(`There is no open project "a"`)
    }))
})

const read = <Input, State>(metric: Metric.Metric<Input, State>) =>
  Metric.value(Metric.withAttributes(metric, { mapper: "page" }))

describe("metrics", () => {
  it("have names that dashboards can rely on", () => {
    expect(ContentMapperServer.openProjects).toMatchObject({
      id: "content_mapper_open_projects",
      description: "Projects TypeScript has open"
    })
    expect(ContentMapperServer.transformDuration).toMatchObject({
      id: "content_mapper_transform_duration",
      description: "Time spent transforming one file"
    })
  })
  it.effect("count open projects", () =>
    Effect.gen(function*() {
      const { close, open } = yield* connect(Page.toLayer(constant("")))
      yield* open("a")
      yield* open("b")
      expect((yield* read(ContentMapperServer.openProjects)).value).toBe(2)
      yield* close("a")
      expect((yield* read(ContentMapperServer.openProjects)).value).toBe(1)
    }))

  it.effect("measure transforms", () =>
    Effect.gen(function*() {
      const started = yield* Deferred.make<void>()
      const { open, transform } = yield* connect(Page.toLayer({
        transform: () =>
          Deferred.succeed(started, undefined).pipe(
            Effect.andThen(Effect.sleep("2 seconds")),
            Effect.as(VirtualFile.ts``)
          )
      }))
      yield* open("a")
      const before = yield* read(ContentMapperServer.transformDuration)
      const running = yield* Effect.forkChild(transform("a"))
      yield* Deferred.await(started)
      yield* TestClock.adjust("2 seconds")
      yield* Fiber.join(running)
      const after = yield* read(ContentMapperServer.transformDuration)
      expect(after.count - before.count).toBe(1)
      expect(after.sum - before.sum).toBe(2000)
    }))
})
