/**
 * The page's address, which holds the whole project. So a link is all it takes to share one, and a reload loses nothing.
 */
import { Array, Context, Data, Effect, Layer, Option, Schema, String } from "effect"
import { Base64Url } from "effect/encoding"
import { type Example, examples } from "./examples/index.ts"
import { Project } from "./Project.ts"

const Json = Schema.fromJsonString(Project)
const prefix = "#project="

class PackError extends Data.TaggedError("PackError")<{ readonly cause: unknown }> {}

const pass = (bytes: Uint8Array<ArrayBuffer>, through: CompressionStream | DecompressionStream) =>
  Effect.tryPromise({
    try: () => new Response(new Blob([bytes]).stream().pipeThrough(through)).bytes(),
    catch: (cause) => new PackError({ cause })
  })

/** Packs a project into the last part of an address, which servers do not see. */
export const encode = Effect.fnUntraced(function*(project: Project) {
  const json = yield* Schema.encodeEffect(Json)(project)
  const bytes = yield* pass(new TextEncoder().encode(json), new CompressionStream("deflate-raw"))
  return prefix + Base64Url.encode(bytes)
}, Effect.orDie)

const unpack = Effect.fnUntraced(function*(packed: string) {
  const bytes = yield* Effect.fromResult(Base64Url.decode(packed))
  const json = yield* pass(new Uint8Array(bytes), new DecompressionStream("deflate-raw"))
  return yield* Schema.decodeEffect(Json)(new TextDecoder().decode(json))
})

/** Finds the project that an address is about: a packed one, or an example. Without either, it is the first example. */
export const decode = (hash: string): Effect.Effect<Project> => {
  const example = Array.findFirst(examples, ({ id }) => `#${id}` === hash)
  const { project } = Option.getOrElse(example, (): Example => examples[0])
  return String.startsWith(hash, prefix)
    ? Effect.orElseSucceed(unpack(String.slice(hash, prefix.length)), () => project)
    : Effect.succeed(project)
}

export class CopyError extends Data.TaggedError("CopyError")<{ readonly cause: unknown }> {}

export class Address extends Context.Service<Address, {
  /** Puts a project into the address bar. */
  readonly replace: (project: Project) => Effect.Effect<void>
  /** Puts a link to a project into the clipboard. */
  readonly copy: (project: Project) => Effect.Effect<void, CopyError>
}>()("playground/Address") {
  static readonly layer = Layer.succeed(
    Address,
    Address.of({
      replace: (project) => Effect.map(encode(project), (hash) => history.replaceState(null, "", hash)),
      copy: (project) =>
        Effect.tryPromise({
          // Browsers only allow this right after a click, so it cannot wait for the link. It can take a promise of it.
          try: () => {
            const link = Effect.runPromise(encode(project)).then((hash) => new URL(hash, location.href).href)
            return navigator.clipboard.write([new ClipboardItem({ "text/plain": link })])
          },
          catch: (cause) => new CopyError({ cause })
        })
    })
  )
}
