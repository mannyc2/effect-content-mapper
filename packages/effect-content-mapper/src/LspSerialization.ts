/**
 * JSON-RPC 2.0 with `Content-Length` headers, for `effect/rpc`.
 *
 * This is the base protocol of the Language Server Protocol, which TypeScript also uses for content mappers. Effect
 * ships newline-delimited JSON-RPC (`RpcSerialization.layerNdJsonRpc`). This adds the framing it lacks, and nothing
 * about it is specific to content mappers.
 */
import * as Bytes from "effect/Bytes"
import * as HeadersParser from "effect/http/MultipartParser/HeadersParser"
import * as Layer from "effect/Layer"
import * as RpcSerialization from "effect/rpc/RpcSerialization"

const encoder = new TextEncoder()
const decoder = new TextDecoder()

/** Splits a byte stream into message bodies. */
const makeUnframer = () => {
  const parseHeaders = HeadersParser.make()
  let body: { readonly parts: Array<Uint8Array>; missing: number } | undefined
  return (chunk: Uint8Array): ReadonlyArray<Uint8Array> => {
    const bodies: Array<Uint8Array> = []
    let position = 0
    while (true) {
      if (body === undefined) {
        const result = parseHeaders(chunk, position)
        if (result._tag === "Continue") return bodies
        const missing = Number(result.headers["content-length"])
        if (result._tag === "Failure" || !Number.isInteger(missing)) {
          const received = decoder.decode(chunk.subarray(position, position + 200))
          throw new Error(`Expected a Content-Length header, got ${received}`)
        }
        body = { parts: [], missing }
        position = result.endPosition
      }
      const part = chunk.subarray(position, position + body.missing)
      body.parts.push(part)
      body.missing -= part.length
      position += part.length
      if (body.missing > 0) return bodies
      bodies.push(Bytes.concat(body.parts))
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
        unframe(typeof data === "string" ? encoder.encode(data) : data).flatMap((body) => {
          // One malformed body must not lose the other messages of its chunk.
          try {
            return parser.decode(body)
          } catch (cause) {
            if (options?.onDecodeError === undefined) throw cause
            // `RpcSerialization` answers this error with JSON-RPC's own "Parse error" code.
            options.onDecodeError(new RpcSerialization.NdjsonDecodeError({ cause }))
            return []
          }
        }),
      encode: (message) => {
        const json = parser.encode(message) as string | undefined
        if (json === undefined) return undefined
        const body = encoder.encode(json)
        return Bytes.concat([encoder.encode(`Content-Length: ${body.length}\r\n\r\n`), body])
      }
    }
  }
})

export const layer: Layer.Layer<RpcSerialization.RpcSerialization> = Layer.succeed(
  RpcSerialization.RpcSerialization,
  serialization
)
