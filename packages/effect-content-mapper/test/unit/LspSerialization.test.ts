import { describe, it } from "@effect/vitest"
import { Schema } from "effect"
import { LspSerialization } from "effect-content-mapper"
import * as Bytes from "effect/Bytes"
import { RpcSerialization } from "effect/rpc"
import { Assert } from "effect/testing"

const encoder = new TextEncoder()

const frame = (body: string, otherHeaders = "") => {
  const bytes = encoder.encode(body)
  return Bytes.concat([encoder.encode(`${otherHeaders}Content-Length: ${bytes.length}\r\n\r\n`), bytes])
}
const request = (payload: unknown) => JSON.stringify({ jsonrpc: "2.0", id: 1, method: "m", params: payload })
const payloads = (messages: ReadonlyArray<unknown>) => messages.map((_) => (_ as { readonly payload: unknown }).payload)

const { makeUnsafe } = LspSerialization.serialization

describe("encode", () => {
  const encode = (message: unknown) => {
    const bytes = makeUnsafe().encode(message)
    return bytes && new TextDecoder().decode(bytes as Uint8Array)
  }

  it("counts the length in bytes", () => {
    Assert.equals(
      encode({ _tag: "Exit", requestId: "a", exit: { _tag: "Success", value: "é😀" } }),
      `Content-Length: 44\r\n\r\n{"jsonrpc":"2.0","id":"a","result":"é😀"}`
    )
  })

  it("keeps Effect's own additions to JSON-RPC to itself", () => {
    Assert.isUndefined(encode({ _tag: "Pong" }))
  })
})

describe("decode", () => {
  it.prop(
    "finds the same messages however the stream is cut",
    { texts: Schema.Array(Schema.String), size: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 99 })) },
    ({ size, texts }) => {
      const stream = Bytes.concat(texts.map((text) => frame(request({ text }))))
      const parser = makeUnsafe()
      const messages = Array.from(
        { length: Math.ceil(stream.length / size) },
        (_, index) => parser.decode(stream.subarray(index * size, (index + 1) * size))
      )
      Assert.equals(payloads(messages.flat()), texts.map((text) => ({ text })))
    }
  )

  it("takes text, other headers and any spelling of the one it needs", () => {
    const text = new TextDecoder().decode(frame(request("é"), "Content-Type: application/json\r\n"))
    Assert.equals(payloads(makeUnsafe().decode(text.toLowerCase())), ["é"])
  })

  it("keeps the other messages of a chunk when one is not JSON", () => {
    const chunk = Bytes.concat([frame(request(1)), frame("{x}"), frame(request(2))])
    const errors: Array<unknown> = []
    const parser = makeUnsafe({ onDecodeError: (error) => errors.push(error) })
    Assert.equals(payloads(parser.decode(chunk)), [1, 2])
    Assert.equals(
      errors.map((_) => _ instanceof RpcSerialization.NdjsonDecodeError && _.cause instanceof SyntaxError),
      [true]
    )
    Assert.throws(() => makeUnsafe().decode(chunk), SyntaxError)
  })

  it("shows what came instead of a header", () => {
    const refuses = (text: string) => {
      const { message } = Assert.throws(() => makeUnsafe().decode(text), Error)
      Assert.equals(message, `Expected a Content-Length header, got ${text.slice(0, 200)}`)
    }
    refuses("Debugger attached.\r\n\r\n")
    refuses("Content-Type: x\r\n\r\n")
    refuses(`Content-Length: x\r\n\r\n${"y".repeat(999)}`)
    refuses("Content-Length: 2\r\nnot a header: x\r\n\r\n{}")
  })
})
