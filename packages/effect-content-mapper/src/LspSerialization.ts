/**
 * JSON-RPC 2.0 with `Content-Length` headers, for `effect/rpc`.
 *
 * This is the base protocol of the Language Server Protocol, which TypeScript also uses for content mappers. Effect
 * ships newline-delimited JSON-RPC (`RpcSerialization.layerNdJsonRpc`). This adds the framing it lacks, and nothing
 * about it is specific to content mappers.
 */
import * as Array from "effect/Array"
import * as Bytes from "effect/Bytes"
import * as Cause from "effect/Cause"
import * as HeadersParser from "effect/http/MultipartParser/HeadersParser"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import * as Predicate from "effect/Predicate"
import * as Result from "effect/Result"
import * as RpcSerialization from "effect/rpc/RpcSerialization"
import * as Schema from "effect/Schema"

const encoder = new TextEncoder()
const decoder = new TextDecoder()
const toBytes = (data: string | Uint8Array) => Predicate.isString(data) ? encoder.encode(data) : data

/** What the parser of headers returns when it has found all that are needed. */
const decodeHeaders = Schema.decodeUnknownOption(Schema.Struct({
  endPosition: Schema.Int,
  headers: Schema.Struct({
    "content-length": Schema.FiniteFromString.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0))
  })
}))

/** Splits a stream of bytes into the bodies of messages. If it finds something else, it drops the rest of the chunk. */
const makeUnframer = () => {
  const parseHeaders = HeadersParser.make()
  let body: { readonly parts: Array<Uint8Array>; missing: number } | undefined
  return (chunk: Uint8Array): ReadonlyArray<Result.Result<Uint8Array, Cause.IllegalArgumentError>> => {
    const bodies: Array<Result.Result<Uint8Array, Cause.IllegalArgumentError>> = []
    let position = 0
    while (true) {
      if (body === undefined) {
        const result = parseHeaders(chunk, position)
        if (Predicate.isTagged(result, "Continue")) return bodies
        const parsed = decodeHeaders(result)
        if (Option.isNone(parsed)) {
          const received = decoder.decode(chunk.subarray(position, position + 200))
          const message = `Expected a Content-Length header, got ${received}`
          return [...bodies, Result.fail(new Cause.IllegalArgumentError(message))]
        }
        body = { parts: [], missing: parsed.value.headers["content-length"] }
        position = parsed.value.endPosition
      }
      const part = chunk.subarray(position, position + body.missing)
      body.parts.push(part)
      body.missing -= part.length
      position += part.length
      if (body.missing > 0) return bodies
      bodies.push(Result.succeed(Bytes.concat(body.parts)))
      body = undefined
    }
  }
}

// Strict, because the other side does not know the messages Effect adds to JSON-RPC.
const json = RpcSerialization.jsonRpc({ strict: true })

export const serialization = RpcSerialization.RpcSerialization.of({
  ...json,
  includesFraming: true,
  makeUnsafe: (options) => {
    const parser = json.makeUnsafe(options)
    const unframe = makeUnframer()
    return {
      decode: (data) =>
        Array.flatMap(unframe(toBytes(data)), (frame) => {
          const messages = Result.flatMap(frame, (body) => Result.try(() => parser.decode(body)))
          if (Result.isSuccess(messages)) return messages.success
          // `RpcSerialization` answers this one with JSON-RPC's own "Parse error" code.
          const error = new RpcSerialization.NdjsonDecodeError({ cause: messages.failure })
          if (options?.onDecodeError === undefined) return Result.getOrThrow(Result.fail(error))
          // It must not lose the other messages that arrived with it.
          options.onDecodeError(error)
          return []
        }),
      encode: (message) => {
        const encoded = parser.encode(message)
        if (encoded === undefined) return undefined
        const body = toBytes(encoded)
        return Bytes.concat([encoder.encode(`Content-Length: ${body.length}\r\n\r\n`), body])
      }
    }
  }
})

export const layer: Layer.Layer<RpcSerialization.RpcSerialization> = Layer.succeed(
  RpcSerialization.RpcSerialization,
  serialization
)
