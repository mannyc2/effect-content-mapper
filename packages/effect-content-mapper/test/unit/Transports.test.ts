/** The same server over TypeScript's own transport and over HTTP. */
import { NodeHttpServer } from "@effect/platform-node"
import { describe, it, layer, vi } from "@effect/vitest"
import { type Cause, Deferred, Effect, Fiber, Layer, Option, Queue, Runtime, Sink, Stdio, Stream, Tracer } from "effect"
import { ContentMapperServer, Features, Protocol, Span, VirtualFile } from "effect-content-mapper"
import { HttpClient, HttpClientRequest, HttpRouter } from "effect/http"
import { RpcClient, RpcSerialization, RpcServer } from "effect/rpc"
import { Assert } from "effect/testing"
import { Copy, CopyLive } from "../fixtures/mappers.ts"

/** Starts a mapper with pipes in memory, and speaks to it in bytes. */
const start = Effect.fnUntraced(function*(handler: typeof CopyLive = CopyLive) {
  const stdin = yield* Queue.make<Uint8Array, Cause.Done>()
  const stdout = yield* Queue.make<string | Uint8Array>()
  const server = yield* ContentMapperServer.layerStdio(Copy, handler).pipe(
    Layer.provide(Stdio.layerTest({
      stdin: Stream.fromQueue(stdin),
      stdout: () => Sink.forEach((chunk) => Queue.offer(stdout, chunk))
    })),
    Layer.launch,
    Effect.forkChild
  )
  const send = (id: string, method: string, params: object) => {
    const body = Buffer.from(JSON.stringify({ jsonrpc: "2.0", id, method, params }))
    return Queue.offer(stdin, Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r\n\r\n`), body]))
  }
  const request = Effect.fnUntraced(function*(id: string, method: string, params: object) {
    yield* send(id, method, params)
    const answer = Buffer.from(yield* Queue.take(stdout)).toString()
    return JSON.parse(answer.slice(answer.indexOf("{")))
  })
  return {
    send,
    request,
    open: request("open", "openProject", { configFileName: "", projectHandle: "p", compilerOptions: {} }),
    /** Ends stdin and returns the exit code. */
    stop: Effect.gen(function*() {
      yield* Queue.end(stdin)
      const exit = yield* Fiber.await(server)
      return yield* Effect.callback<number>((resume) =>
        Runtime.defaultTeardown(exit, (code) => resume(Effect.succeed(code)))
      )
    })
  }
})

describe("stdio", () => {
  it.live("answers in JSON-RPC", () =>
    Effect.gen(function*() {
      const { open, request } = yield* start()
      const reply = (id: string, result: unknown) => ({ jsonrpc: "2.0", id, result })
      Assert.equals(
        yield* request("api1", "initialize", { positionEncodings: ["utf-8", "utf-16"] }),
        reply("api1", { positionEncoding: "utf-16", diagnosticSource: "copy" })
      )
      Assert.equals(yield* open, reply("open", { configIdentity: "", watchedFiles: [], optionDiagnostics: [] }))
      Assert.equals(
        yield* request("api3", "transform", { fileName: "/a", content: "é", projectHandle: "p" }),
        reply("api3", {
          text: "é",
          extension: ".ts",
          mappings: [[0, 1, 0, 1, 0]],
          diagnosticDirectives: { unusedExpectDirectiveDiagnostics: [], directives: [] },
          diagnostics: [],
          supplemental: []
        })
      )
      Assert.equals(yield* request("api4", "closeProject", { projectHandle: "p" }), reply("api4", null))
    }))

  it.live("exits cleanly when TypeScript closes stdin, whatever is still running", () =>
    Effect.gen(function*() {
      const started = yield* Deferred.make<void>()
      const { open, send, stop } = yield* start(Copy.toLayer({
        transform: () => Effect.andThen(Deferred.succeed(started, undefined), Effect.never)
      }))
      yield* open
      yield* send("1", "transform", { fileName: "/a", content: "", projectHandle: "p" })
      yield* Deferred.await(started)
      Assert.equals(yield* stop, 0)
    }))

  it.live("traces requests, with what the mapper does inside them", () =>
    Effect.gen(function*() {
      const spans: Array<Tracer.Span> = []
      const tracer = Tracer.make({
        span: (options) => {
          spans.push(new Tracer.NativeSpan(options))
          return spans.at(-1)!
        }
      })
      // The span around the start of a mapper must not become the parent of everything after it.
      const handler = Copy.toLayer({ transform: () => Effect.withSpan(Effect.succeed(VirtualFile.ts``), "parse") })
        .pipe(
          Layer.withSpan("start")
        )
      const { open, request } = yield* start(handler).pipe(Effect.withTracer(tracer))
      yield* open
      yield* request("1", "transform", { fileName: "/a", content: "", projectHandle: "p" })
      const parse = spans.find((_) => _.name === "parse")!
      const parent = Option.getOrThrow(parse.parent) as Tracer.Span
      Assert.equals(parent.name, "ContentMapper.transform")
      Assert.equals([parent.attributes.get("content_mapper.name"), parent.attributes.get("file.path")], ["copy", "/a"])
    }))

  it.live("answers what it cannot do with the request's own id, or TypeScript would wait forever", () =>
    Effect.gen(function*() {
      const { open, request } = yield* start()
      const impossible = {
        transform: { fileName: "/a", content: "", projectHandle: "never opened" },
        openProject: { wrong: "shape" },
        futureMethod: {}
      }
      for (const [method, params] of Object.entries(impossible)) {
        const { error, id } = yield* request(method, method, params)
        Assert.equals(id, method)
        Assert.isString(error.message)
      }
      yield* open
      const answer = yield* request("1", "transform", { fileName: "/a", content: "fine", projectHandle: "p" })
      Assert.equals(answer.result.text, "fine")
    }))

  it.live("keeps console output off stdout while it runs", () =>
    Effect.gen(function*() {
      const error = vi.spyOn(console, "error").mockImplementation(() => {})
      const methods = ["log", "info", "debug", "dir", "dirxml"] as const
      const originals = methods.map((method) => console[method])
      const { open, request, stop } = yield* start(Copy.toLayer({
        transform: () =>
          Effect.sync(() => {
            for (const method of methods) console[method](method)
            return VirtualFile.ts`quiet`
          })
      }))
      yield* open
      const answer = yield* request("1", "transform", { fileName: "/a", content: "", projectHandle: "p" })
      Assert.equals(answer.result.text, "quiet")
      Assert.equals(error.mock.calls.map(([message]) => message), [...methods])
      yield* stop
      Assert.equals(methods.map((method) => console[method]), originals)
    }).pipe(Effect.ensuring(Effect.sync(() => vi.restoreAllMocks()))))
})

const Http = Layer.merge(
  RpcServer.layerHttp({ group: Protocol.Rpcs, path: "/mapper", protocol: "http", disableFatalDefects: true }).pipe(
    Layer.provide(ContentMapperServer.layerHandlers(Copy, CopyLive)),
    HttpRouter.serve
  ),
  RpcClient.layerProtocolHttp({
    url: "",
    transformClient: HttpClient.mapRequest(HttpClientRequest.appendUrl("/mapper"))
  })
).pipe(Layer.provide(RpcSerialization.layerJsonRpc()), Layer.provideMerge(NodeHttpServer.layerTest))

layer(Http)("HTTP", (it) => {
  it.effect("answers like a mapper that TypeScript started", () =>
    Effect.gen(function*() {
      const client = yield* RpcClient.make(Protocol.Rpcs)
      const project = { configFileName: "/tsconfig.json", projectHandle: "p", compilerOptions: {} }
      const { diagnosticSource } = yield* client.initialize({ locale: Option.none(), positionEncodings: ["utf-16"] })
      Assert.equals(diagnosticSource, "copy")
      const { optionDiagnostics } = yield* client.openProject({ ...project, options: { prefix: 1 } })
      Assert.equals(optionDiagnostics.map(String), ["options.prefix: Expected string"])
      yield* client.openProject({ ...project, projectHandle: "q" })
      const output = yield* client.transform({ fileName: "/a.copy", content: "let a = 1", projectHandle: "q" })
      Assert.equals(output, {
        text: "let a = 1",
        extension: ".ts",
        mappings: [{ kind: "verbatim", generated: Span.make(0, 9), original: Span.make(0, 9), features: Features.all }],
        diagnosticDirectives: [],
        diagnostics: [],
        supplemental: []
      })
    }))
})
