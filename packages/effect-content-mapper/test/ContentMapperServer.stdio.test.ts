/**
 * The bytes that TypeScript and a mapper exchange over stdin and stdout.
 */
import { describe, expect, it } from "@effect/vitest"
import { Ajv } from "ajv"
import * as Code from "effect-content-mapper/Code"
import * as ContentMapper from "effect-content-mapper/ContentMapper"
import * as ContentMapperServer from "effect-content-mapper/ContentMapperServer"
import * as Diagnostic from "effect-content-mapper/Diagnostic"
import * as Features from "effect-content-mapper/Features"
import * as Span from "effect-content-mapper/Span"
import * as VirtualFile from "effect-content-mapper/VirtualFile"
import * as Array from "effect/Array"
import type * as Cause from "effect/Cause"
import * as Deferred from "effect/Deferred"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Fiber from "effect/Fiber"
import * as Layer from "effect/Layer"
import * as Queue from "effect/Queue"
import * as Schema from "effect/Schema"
import * as Sink from "effect/Sink"
import * as Stdio from "effect/Stdio"
import * as Stream from "effect/Stream"
import * as String from "effect/String"
import * as Tracer from "effect/Tracer"
import typescript from "typescript/schemas/contentmapper.schema.json" with { type: "json" }

const Page = ContentMapper.make("page", {
  extensions: [".page"],
  options: Schema.Struct({ title: Schema.optionalKey(Schema.String) })
})

const Json = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown))

/** The answer to a request that worked. */
const answerWith = (result: unknown) => ({ jsonrpc: "2.0", id: "api1", result })

/** Copies the file. */
const PageLive = Page.toLayer({
  transform: (file) => Effect.succeed(VirtualFile.ts`${Span.make(0, file.text.length)}`)
})

/** Starts a server with pipes in memory. */
const start = Effect.fnUntraced(function*(handler: typeof PageLive = PageLive) {
  const stdin = yield* Queue.make<Uint8Array, Cause.Done>()
  const stdout = yield* Queue.make<string | Uint8Array>()
  const server = yield* ContentMapperServer.layerStdio(Page, handler).pipe(
    Layer.provide(Stdio.layerTest({
      stdin: Stream.fromQueue(stdin),
      stdout: () => Sink.forEach((chunk) => Queue.offer(stdout, chunk))
    })),
    Layer.launch,
    Effect.forkChild
  )
  /** Sends bytes, and returns the JSON that comes back. */
  const send = Effect.fnUntraced(function*(text: string) {
    yield* Queue.offer(stdin, Buffer.from(text))
    const answer = Buffer.from(yield* Queue.take(stdout)).toString()
    return yield* Schema.decodeEffect(Json)(String.replace(answer, /^[^{]*/, ""))
  })
  const request = Effect.fnUntraced(function*(method: string, params: unknown) {
    const body = yield* Schema.encodeEffect(Json)({ jsonrpc: "2.0", id: "api1", method, params })
    return yield* send(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`)
  })
  return {
    send,
    request,
    open: request("openProject", { configFileName: "/tsconfig.json", projectHandle: "1", compilerOptions: {} }),
    transform: (content: string) => request("transform", { fileName: "/a.page", content, projectHandle: "1" }),
    /** Ends stdin, and waits for the server to notice. */
    end: Effect.andThen(Queue.end(stdin), Fiber.await(server))
  }
})

it.effect("answers TypeScript from the handshake to the end", () =>
  Effect.gen(function*() {
    const { open, request, transform } = yield* start()
    expect(yield* request("initialize", { locale: "en", positionEncodings: ["utf-8", "utf-16"] })).toStrictEqual(
      answerWith({ positionEncoding: "utf-16", diagnosticSource: "page" })
    )
    expect(yield* open).toStrictEqual(answerWith({ configIdentity: "", watchedFiles: [], optionDiagnostics: [] }))
    expect(yield* transform("é")).toStrictEqual(answerWith({
      text: "é",
      extension: ".ts",
      mappings: [[0, 1, 0, 1, 0]],
      diagnosticDirectives: { unusedExpectDirectiveDiagnostics: [], directives: [] },
      diagnostics: [],
      supplemental: []
    }))
    expect(yield* request("closeProject", { projectHandle: "1" })).toStrictEqual(answerWith(null))
  }))

describe("the schema that TypeScript publishes", () => {
  const ajv = new Ajv({ strict: false }).addSchema(typescript, "typescript")

  /** What the schema has against a value. */
  const problems = (definition: keyof typeof typescript.definitions, value: unknown) => {
    ajv.validate(`typescript#/definitions/${definition}`, value)
    return ajv.errors ?? []
  }

  it.effect("allows everything that can be in a transformed file", () =>
    Effect.gen(function*() {
      const problem = Diagnostic.make("Something is wrong", Span.make(0, 1))
      const code = Code.make`${Code.withFeatures(Code.alias("a", Span.make(0, 1)), Features.none)}${
        Code.ignoreErrors(Code.atom("b", Span.make(1, 2)))
      }${Code.expectErrors(Code.make`${Span.make(2, 3)}`, problem)}`
      const { open, transform } = yield* start(Page.toLayer({
        transform: () =>
          Effect.succeed(
            VirtualFile.make(".mts", code).pipe(
              VirtualFile.withDiagnostics([problem]),
              VirtualFile.withSupplemental([VirtualFile.make(".tsx", code)])
            )
          )
      }))
      yield* open
      expect(problems("TransformResult", (yield* transform("abc")).result)).toStrictEqual([])
    }))

  it.effect("allows a project with an option that is wrong", () =>
    Effect.gen(function*() {
      const { request } = yield* start()
      const { result } = yield* request("openProject", {
        configFileName: "/tsconfig.json",
        projectHandle: "1",
        options: { title: 1 },
        compilerOptions: {}
      })
      expect(result).toMatchObject({ optionDiagnostics: [{ path: ["title"] }] })
      expect(problems("OpenProjectResult", result)).toStrictEqual([])
    }))
})

describe("a request that cannot be answered", () => {
  // Without its id, TypeScript would wait for the answer forever.
  it.effect.each<[string, string, unknown]>([
    ["has the wrong parameters", "openProject", { wrong: true }],
    ["is about an unknown project", "transform", { fileName: "/a.page", content: "", projectHandle: "9" }],
    ["is for a method that does not exist", "somethingNew", {}]
  ])("gets an error with its id when it %s", ([, method, params]) =>
    Effect.gen(function*() {
      const { request } = yield* start()
      expect(yield* request(method, params)).toStrictEqual({
        jsonrpc: "2.0",
        id: "api1",
        error: { code: -32603, message: "Internal error" }
      })
    }))

  it.effect("gets an error without an id when it is no request at all", () =>
    Effect.gen(function*() {
      const { send } = yield* start()
      expect(yield* send("Debugger attached.\r\n\r\n")).toStrictEqual({
        jsonrpc: "2.0",
        id: null,
        error: { code: -32700, message: "Parse error" }
      })
    }))

  it.effect("does not stop the server", () =>
    Effect.gen(function*() {
      const { open, send, transform } = yield* start()
      yield* send("Debugger attached.\r\n\r\n")
      yield* open
      expect(yield* transform("let a")).toMatchObject({ result: { text: "let a" } })
    }))
})

describe("the end of stdin", () => {
  it.effect("ends the server, whatever is still running", () =>
    Effect.gen(function*() {
      const started = yield* Deferred.make<void>()
      const { end, open, transform } = yield* start(Page.toLayer({
        transform: () => Effect.andThen(Deferred.succeed(started, undefined), Effect.never)
      }))
      yield* open
      yield* Effect.forkChild(transform(""))
      yield* Deferred.await(started)
      expect(Exit.hasInterrupts(yield* end)).toBe(true)
    }))

  it.effect("gives stdout back to what the process prints, which goes to stderr until then", () =>
    Effect.gen(function*() {
      const { end, open } = yield* start()
      yield* open
      expect(globalThis.console.log).toBe(globalThis.console.error)
      yield* end
      expect(globalThis.console.log).not.toBe(globalThis.console.error)
    }))
})

describe("a trace", () => {
  /** Transforms a file, and finds a span by its name. */
  const findSpan = Effect.fnUntraced(function*(name: string) {
    const spans: Array<Tracer.Span> = []
    const tracer = Tracer.make({
      span: (options) => {
        const span = new Tracer.NativeSpan(options)
        spans.push(span)
        return span
      }
    })
    const handler = Page.toLayer({
      transform: () => Effect.withSpan(Effect.succeed(VirtualFile.ts``), "parse")
    })
    const { open, transform } = yield* Effect.withTracer(start(Layer.withSpan(handler, "start")), tracer)
    yield* open
    yield* transform("")
    return yield* Effect.fromOption(Array.findFirst(spans, (span) => span.name === name))
  })

  it.effect("names the mapper and the file", () =>
    Effect.gen(function*() {
      const span = yield* findSpan("ContentMapper.transform")
      expect(span.attributes.get("content_mapper.name")).toBe("page")
      expect(span.attributes.get("file.path")).toBe("/a.page")
    }))

  it.effect("has what the mapper does inside of the request, and not below its start", () =>
    Effect.gen(function*() {
      const { parent } = yield* findSpan("parse")
      expect(parent).toMatchObject({ value: { name: "ContentMapper.transform" } })
    }))
})
