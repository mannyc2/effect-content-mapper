/** A minimal editor for `tsc --lsp`, to test what people see while they type. */
import { Deferred, Effect, Queue, Stream } from "effect"
import { LspSerialization, SourceFile } from "effect-content-mapper"
import type { NonEmptyReadonlyArray } from "effect/Array"
import { ChildProcess, ChildProcessSpawner } from "effect/process"

export interface Range {
  readonly start: SourceFile.Position
  readonly end: SourceFile.Position
}

/** Starts a language server in a folder and opens some of its files. */
export const start = Effect.fnUntraced(function*(
  [command, ...args]: NonEmptyReadonlyArray<string>,
  folder: string,
  files: { readonly [name: string]: string }
) {
  const { spawn } = yield* ChildProcessSpawner.ChildProcessSpawner
  const stdin = yield* Queue.make<Uint8Array>()
  const { stdout } = yield* spawn(
    ChildProcess.make(command, [...args, "--lsp", "--stdio"], { cwd: folder, stdin: Stream.fromQueue(stdin) })
  )
  const { decode, encode } = LspSerialization.serialization.makeUnsafe()
  const send = (message: object) => Queue.offer(stdin, encode(message) as Uint8Array)
  const pending = new Map<string, Deferred.Deferred<any, unknown>>()

  yield* stdout.pipe(
    Stream.map((chunk) => decode(chunk) as ReadonlyArray<any>),
    Stream.flattenIterable,
    Stream.runForEach((message) => {
      if (message._tag === "Exit") {
        const answer = pending.get(message.requestId)!
        const { cause, value } = message.exit
        return cause === undefined ? Deferred.succeed(answer, value) : Deferred.fail(answer, cause)
      }
      if (message.isNotification === true) return Effect.void
      // The server asks for its configuration, item by item, and announces capabilities. It takes null for all of it.
      const value = message.payload.items?.map(() => null) ?? null
      return send({ _tag: "Exit", requestId: message.id, exit: { _tag: "Success", value } })
    }),
    Effect.forkScoped
  )

  const notify = (tag: string, payload: object) =>
    send({ _tag: "Request", id: "", tag, payload, headers: [], isNotification: true })
  const request = Effect.fnUntraced(function*(tag: string, payload: object) {
    const id = `${pending.size}`
    const answer = yield* Deferred.make<any, unknown>()
    pending.set(id, answer)
    yield* send({ _tag: "Request", id, tag, payload, headers: [] })
    return yield* Deferred.await(answer)
  }, Effect.timeout("20 seconds"))

  const uri = (name: string) => `file://${folder}/${name}`
  yield* request("initialize", {
    processId: null,
    rootUri: uri(""),
    capabilities: {},
    initializationOptions: { runExternalCode: true }
  })
  yield* notify("initialized", {})
  yield* Effect.forEach(
    Object.entries(files),
    ([name, text]) =>
      notify("textDocument/didOpen", { textDocument: { uri: uri(name), languageId: "typescript", version: 1, text } })
  )

  /** Asks something about the first place a text appears in a file. */
  return Effect.fnUntraced(function*(method: string, name: string, text: string, params?: object) {
    const file = new SourceFile.SourceFile({ path: name, text: files[name]! })
    return yield* request(`textDocument/${method}`, {
      textDocument: { uri: uri(name) },
      position: file.positionAt(file.text.indexOf(text)),
      ...params
    })
  })
})
