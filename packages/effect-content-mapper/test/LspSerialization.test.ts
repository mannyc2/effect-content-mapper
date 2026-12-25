/**
 * Messages in a stream of bytes, each with a header that says how long it is.
 */
import { describe, expect, it } from "@effect/vitest"
import * as LspSerialization from "effect-content-mapper/LspSerialization"
import * as Array from "effect/Array"
import * as Predicate from "effect/Predicate"
import * as RpcSerialization from "effect/rpc/RpcSerialization"
import * as String from "effect/String"

const encoder = new TextEncoder()
const decoder = new TextDecoder()

const ping = `Content-Length: 40\r\n\r\n{"jsonrpc":"2.0","id":"1","method":"é"}`
const pong = `Content-Length: 42\r\n\r\n{"jsonrpc":"2.0","id":"2","method":"pong"}`

const makeParser = () => LspSerialization.serialization.makeUnsafe()

const encode = (message: unknown) => {
  const bytes = makeParser().encode(message)
  return Predicate.isUint8Array(bytes) ? decoder.decode(bytes) : bytes
}

/** The method of each request. */
const methods = (messages: ReadonlyArray<unknown>) =>
  Array.map(messages, (message) => Predicate.hasProperty(message, "tag") ? message.tag : message)

/** Reads a chunk, and keeps what is wrong with it. */
const decodeWithErrors = (chunk: string) => {
  const errors: Array<unknown> = []
  const parser = LspSerialization.serialization.makeUnsafe({
    onDecodeError: (error) => errors.push(error instanceof RpcSerialization.NdjsonDecodeError ? error.cause : error)
  })
  const messages = parser.decode(chunk)
  return { messages, errors: Array.map(errors, (error) => error instanceof Error ? error.message : error) }
}

describe("encode", () => {
  it("puts the length in front, in bytes", () => {
    const message = { _tag: "Exit", requestId: "1", exit: { _tag: "Success", value: "é😀" } }
    expect(encode(message)).toBe(`Content-Length: 44\r\n\r\n{"jsonrpc":"2.0","id":"1","result":"é😀"}`)
  })

  it("leaves out messages that only Effect knows", () => {
    expect(encode({ _tag: "Pong" })).toBeUndefined()
  })
})

describe("decode", () => {
  it("reads several messages that arrive together", () => {
    expect(methods(makeParser().decode(ping + pong))).toStrictEqual(["é", "pong"])
  })

  it("reads messages that arrive byte by byte", () => {
    const parser = makeParser()
    const bytes = Array.fromIterable(encoder.encode(ping + pong))
    const messages = Array.flatMap(bytes, (byte) => parser.decode(Uint8Array.of(byte)))
    expect(methods(messages)).toStrictEqual(["é", "pong"])
  })

  it("reads the rest of a message together with the start of the next", () => {
    const parser = makeParser()
    const stream = encoder.encode(ping + pong)
    expect(methods(parser.decode(stream.subarray(0, 50)))).toStrictEqual([])
    expect(methods(parser.decode(stream.subarray(50, 90)))).toStrictEqual(["é"])
    expect(methods(parser.decode(stream.subarray(90)))).toStrictEqual(["pong"])
  })

  it("does not care about other headers, or about upper and lower case", () => {
    const message = String.replace(ping, "Content-Length", "Content-Type: application/json\r\ncontent-length")
    expect(methods(makeParser().decode(message))).toStrictEqual(["é"])
  })

  it("reports a message that is not JSON, and reads the others", () => {
    const { errors, messages } = decodeWithErrors(`${ping}Content-Length: 3\r\n\r\n{x}${pong}`)
    expect(methods(messages)).toStrictEqual(["é", "pong"])
    expect(errors.length).toBe(1)
    expect(errors[0]).toContain("Expected property name")
  })

  it.each([
    ["Debugger attached.\r\n\r\n"],
    ["Content-Type: application/json\r\n\r\n{}"],
    ["Content-Length: two\r\n\r\n{}"],
    ["Content-Length: 1.5\r\n\r\n{}"],
    ["Content-Length: -2\r\n\r\n{}"]
  ])("reports what arrived instead of a length, after reading what came before: %j", (text) => {
    const { errors, messages } = decodeWithErrors(ping + text)
    expect(methods(messages)).toStrictEqual(["é"])
    expect(errors).toStrictEqual([`Expected a Content-Length header, got ${text}`])
  })

  it("reports only the start of something long", () => {
    const { errors } = decodeWithErrors(`Warning: ${String.repeat("x", 500)}\r\n\r\n`)
    expect(errors).toStrictEqual([`Expected a Content-Length header, got Warning: ${String.repeat("x", 191)}`])
  })

  it("throws when nobody wants to know what is wrong", () => {
    expect(() => makeParser().decode("Content-Length: 3\r\n\r\n{x}")).toThrow(RpcSerialization.NdjsonDecodeError)
  })
})
