/**
 * A mapper as a process of its own, on the other end of its stdin and stdout.
 */
import { NodeServices } from "@effect/platform-node"
import { expect, layer } from "@effect/vitest"
import type * as Cause from "effect/Cause"
import * as Effect from "effect/Effect"
import * as ChildProcess from "effect/process/ChildProcess"
import { ChildProcessSpawner } from "effect/process/ChildProcessSpawner"
import * as Queue from "effect/Queue"
import * as Schema from "effect/Schema"
import * as Stream from "effect/Stream"
import * as String from "effect/String"
import { asProcess } from "./fixtures/asProcess.ts"
import * as Chatty from "./fixtures/chatty.ts"

const Request = Schema.fromJsonString(Schema.Struct({
  jsonrpc: Schema.tag("2.0"),
  id: Schema.String,
  method: Schema.String,
  params: Schema.Unknown
}))

const frame = Effect.fnUntraced(function*(id: string, method: string, params: object) {
  const body = yield* Schema.encodeEffect(Request)({ jsonrpc: "2.0", id, method, params })
  return Buffer.from(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`)
})

/** Starts the mapper that prints in every way it can. */
const start = Effect.gen(function*() {
  const spawner = yield* ChildProcessSpawner
  const stdin = yield* Queue.make<Uint8Array, Cause.Done>()
  const [program, ...args] = asProcess(Chatty).exec
  const { exitCode, stderr, stdout } = yield* spawner.spawn(
    ChildProcess.make(program, args, { stdin: Stream.fromQueue(stdin), forceKillAfter: "5 seconds" })
  )
  return { stdin, exitCode, stdout: Stream.decodeText(stdout), stderr: Stream.mkString(Stream.decodeText(stderr)) }
})

layer(NodeServices.layer, { excludeTestServices: true })("the process of a mapper", (it) => {
  it.effect("answers on stdout, and prints to stderr", () =>
    Effect.gen(function*() {
      const { stderr, stdin, stdout } = yield* start
      const project = { configFileName: "", projectHandle: "1", compilerOptions: {} }
      yield* Queue.offer(stdin, yield* frame("1", "openProject", project))
      const file = { fileName: "/a.chatty", content: "", projectHandle: "1" }
      yield* Queue.offer(stdin, yield* frame("2", "transform", file))
      const answers = yield* stdout.pipe(
        Stream.takeUntil(String.includes(`"id":"2"`)),
        Stream.mkString
      )
      yield* Queue.end(stdin)
      expect(answers).toMatch(/^(Content-Length: \d+\r\n\r\n\{"jsonrpc":"2\.0","id":"[12]","result":\{.*?\}\}?){2}$/)
      const printed = yield* stderr
      expect(String.split(printed, "\n")).toEqual(
        expect.arrayContaining(["log", "info", "debug", "dir", "dirxml", "Console.log"])
      )
      expect(printed).toContain("Effect.log")
    }))

  it.effect("ends without an error when TypeScript closes stdin", () =>
    Effect.gen(function*() {
      const { exitCode, stdin } = yield* start
      yield* Queue.end(stdin)
      expect(yield* exitCode).toBe(0)
    }))
})
