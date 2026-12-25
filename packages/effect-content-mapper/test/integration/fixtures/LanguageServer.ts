/**
 * An editor that knows only what the tests need, for the language server in `tsc --lsp`.
 *
 * It takes messages apart by itself, so that it does not trust the library it tests.
 */
import { SourceFile } from "effect-content-mapper/SourceFile"
import * as Array from "effect/Array"
import * as Deferred from "effect/Deferred"
import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import * as ChildProcess from "effect/process/ChildProcess"
import { ChildProcessSpawner } from "effect/process/ChildProcessSpawner"
import * as Queue from "effect/Queue"
import * as Record from "effect/Record"
import * as Schema from "effect/Schema"
import * as Stream from "effect/Stream"
import * as String from "effect/String"
import { pathToFileURL } from "node:url"

const Position = Schema.Struct({ line: Schema.Int, character: Schema.Int })
export const Range = Schema.Struct({ start: Position, end: Position })

const Message = Schema.Struct({
  jsonrpc: Schema.tag("2.0"),
  id: Schema.optionalKey(Schema.Union([Schema.String, Schema.Int])),
  method: Schema.optionalKey(Schema.String),
  params: Schema.optionalKey(Schema.Unknown),
  result: Schema.optionalKey(Schema.Unknown),
  error: Schema.optionalKey(Schema.Struct({ message: Schema.String }))
})
const MessageJson = Schema.fromJsonString(Message)

/** The server asks for its configuration with these. */
const isConfigurationRequest = Schema.is(Schema.Struct({ items: Schema.Array(Schema.Unknown) }))

/** Splits a stream into messages. */
const makeReader = () => {
  let buffer = Buffer.alloc(0)
  return (chunk: Uint8Array): ReadonlyArray<string> => {
    buffer = Buffer.concat([buffer, chunk])
    const messages: Array<string> = []
    while (true) {
      const header = /^Content-Length: (\d+)\r\n\r\n/.exec(buffer.toString("latin1", 0, 100))
      const start = header?.[0].length ?? 0
      const end = start + Number(header?.[1])
      if (header === null || buffer.length < end) return messages
      messages.push(buffer.toString("utf8", start, end))
      buffer = buffer.subarray(end)
    }
  }
}

/** Starts a language server, and opens files in it. */
export const start = Effect.fnUntraced(function*(
  [command, ...args]: Array.NonEmptyReadonlyArray<string>,
  folder: string,
  files: { readonly [name: string]: string }
) {
  const spawner = yield* ChildProcessSpawner
  const stdin = yield* Queue.make<Uint8Array>()
  const { stdout } = yield* spawner.spawn(
    ChildProcess.make(command, [...args, "--lsp", "--stdio"], {
      cwd: folder,
      stdin: Stream.fromQueue(stdin),
      forceKillAfter: "5 seconds"
    })
  )

  const send = Effect.fnUntraced(function*(message: Omit<typeof Message.Type, "jsonrpc">) {
    const body = Buffer.from(yield* Schema.encodeEffect(MessageJson)({ jsonrpc: "2.0", ...message }))
    yield* Queue.offer(stdin, Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r\n\r\n`), body]))
  })

  const answers = new Map<unknown, Deferred.Deferred<typeof Message.Type>>()
  const request = Effect.fnUntraced(function*(method: string, params: unknown) {
    const answer = yield* Deferred.make<typeof Message.Type>()
    const id = answers.size
    answers.set(id, answer)
    yield* send({ id, method, params })
    const { error, result } = yield* Deferred.await(answer)
    return error === undefined ? result : yield* Effect.die(new Error(error.message))
  })

  const read = makeReader()
  yield* stdout.pipe(
    Stream.map(read),
    Stream.flattenIterable,
    Stream.mapEffect((text) => Schema.decodeEffect(MessageJson)(text)),
    Stream.runForEach((message) => {
      if (message.id === undefined) return Effect.void
      if (message.method === undefined) {
        const answer = answers.get(message.id)
        return answer === undefined ? Effect.void : Deferred.succeed(answer, message)
      }
      // It is happy without any configuration, and does not care about other answers.
      const result = isConfigurationRequest(message.params) ? Array.map(message.params.items, () => null) : null
      return send({ id: message.id, result })
    }),
    Effect.forkScoped
  )

  const uriOf = (name: string) => pathToFileURL(`${folder}/${name}`).href
  yield* request("initialize", {
    processId: null,
    rootUri: uriOf(""),
    capabilities: {},
    initializationOptions: { runExternalCode: true }
  })
  yield* send({ method: "initialized", params: {} })
  for (const [name, text] of Record.toEntries(files)) {
    const textDocument = { uri: uriOf(name), languageId: "typescript", version: 1, text }
    yield* send({ method: "textDocument/didOpen", params: { textDocument } })
  }

  /** Asks about the first place where a text is in a file. The schema says what the answer looks like. */
  return Effect.fnUntraced(function*<A, E>(
    method: string,
    name: string,
    text: string,
    answer: Schema.Codec<A, E>,
    params?: object
  ) {
    const file = new SourceFile({ path: name, text: files[name] ?? "" })
    const result = yield* request(`textDocument/${method}`, {
      textDocument: { uri: uriOf(name) },
      position: file.positionAt(Option.getOrThrow(String.indexOf(file.text, text))),
      ...params
    })
    return yield* Schema.decodeUnknownEffect(answer)(result)
  })
})
