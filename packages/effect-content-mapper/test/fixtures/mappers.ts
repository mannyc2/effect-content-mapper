/** The mappers these tests run, in memory or as a process that `server.ts` starts. */
import { Console, Context, Effect, FileSystem, Layer, Schema, String } from "effect"
import {
  Code,
  ContentMapper,
  ContentMapperServer,
  Diagnostic,
  type SourceFile,
  Span,
  VirtualFile
} from "effect-content-mapper"
import type { NonEmptyReadonlyArray } from "effect/Array"
import { fileURLToPath } from "node:url"
import * as Arbitrary from "../support/arbitrary.ts"

/** Copies its input. The smallest useful mapper. */
export const Copy = ContentMapper.make("copy", {
  extensions: [".copy"],
  options: Schema.Struct({
    prefix: Schema.optionalKey(Schema.String),
    list: Schema.optionalKey(Schema.Array(Schema.Int))
  }),
  compilerOptions: ["jsx", "strict"]
})

export const everything = (file: SourceFile.SourceFile) => Span.make(0, file.text.length)

export const CopyLive = Copy.toLayer({
  transform: Effect.fnUntraced(function*(file) {
    const { options } = yield* Copy.Project
    return VirtualFile.ts`${options.prefix ?? ""}${everything(file)}`
  })
})

/** Checks names against a `names.json` next to `tsconfig.json`. Stands in for mappers that read a schema. */
export const Names = ContentMapper.make("names", {
  extensions: [".names"],
  options: Schema.Struct({ file: Schema.optionalKey(Schema.String) }),
  dynamicConfig: true
})

class KnownNames extends Context.Service<KnownNames, ReadonlySet<string>>()("test/KnownNames") {
  static readonly layer = Layer.effect(
    KnownNames,
    Effect.gen(function*() {
      const { options, resolve } = yield* Names.Project
      const fs = yield* FileSystem.FileSystem
      const json = yield* fs.readFileString(resolve(options.file ?? "names.json"))
      return new Set(yield* Schema.decodeEffect(Schema.fromJsonString(Schema.Array(Schema.String)))(json))
    })
  )
}

export const NamesLive = Names.toLayer({
  project: KnownNames.layer,
  transform: Effect.fnUntraced(function*(file) {
    const known = yield* KnownNames
    const words = file.matchAll(/\S+/)
    yield* Effect.validate(words, (word) =>
      known.has(word.text)
        ? Effect.void
        : Effect.fail(new Diagnostic.Diagnostic({ message: `Unknown name ${word.text}`, span: word })))
    return VirtualFile.ts`${words.map((word) => Code.make`export const ${word} = "${word.text}"\n`)}`
  })
})

/**
 * A line-based language with one construct per thing worth testing:
 *
 * - `name = expression` declares a constant, whose name may have dashes
 * - `!ignore name = expression` and `!expect name = expression` hide type errors
 * - `script expression` type checks an expression in a file of its own
 */
const Demo = ContentMapper.make("demo", { extensions: [".demo"] })

const DemoLive = Demo.toLayer({
  transform: Effect.fnUntraced(function*(file) {
    const lines = file.matchAll(
      /^(?:(?:(?<directive>!ignore|!expect) )?(?<name>[\w-]+) = (?<value>.*)|script (?<script>.*)|(?<junk>.+))$/m
    )
    const camelCase = (part: Span.Span): Code.Input =>
      file.matchAll(/(?<dashed>[a-z]\w*(?:-\w+)+)|[^]/u, part).map(({ groups: { dashed }, ...rest }) =>
        dashed === undefined ? rest : Code.alias(String.camelCase(dashed.text), dashed)
      )
    return VirtualFile.ts`${
      lines.flatMap(({ groups: { directive, name, value } }) => {
        if (name === undefined || value === undefined) return []
        const declaration = Code.make`export const ${camelCase(name)} = ${camelCase(value)}\n`
        if (directive === undefined) return [declaration]
        return directive.text === "!ignore"
          ? [declaration.ignoreErrors()]
          : [declaration.expectErrors(
            new Diagnostic.Diagnostic({ message: "Unused !expect", span: directive, code: 9 })
          )]
      })
    }export {}`
      .withSupplemental(
        lines.flatMap(({ groups: { script } }) => script === undefined ? [] : [VirtualFile.ts`${script}\nexport {}`])
      )
      .withDiagnostics(lines.flatMap(({ groups: { junk } }) =>
        junk === undefined
          ? []
          : [new Diagnostic.Diagnostic({ message: "Expected name = expression", span: junk, code: 4 })]
      ))
  })
})

/** Takes longer to start than the five seconds TypeScript allows. */
const Slow = ContentMapper.make("slow", { extensions: [".slow"] })
const SlowLive = Slow.toLayer(Effect.as(Effect.sleep("5.2 seconds"), {
  transform: (file: SourceFile.SourceFile) => Effect.succeed(VirtualFile.ts`${everything(file)}`)
}))

/** Proves that project finalizers run before the process is killed. */
const Finalizer = ContentMapper.make("finalizer", {
  extensions: [".finalizer"],
  options: Schema.Struct({ file: Schema.String })
})
const FinalizerLive = Finalizer.toLayer({
  project: Layer.effectDiscard(Effect.gen(function*() {
    const { options, resolve } = yield* Finalizer.Project
    const fs = yield* FileSystem.FileSystem
    yield* Effect.addFinalizer(() =>
      Effect.sleep("300 millis").pipe(
        Effect.andThen(fs.writeFileString(resolve(options.file), "finalized")),
        Effect.orDie
      )
    )
  })),
  transform: (file) => Effect.succeed(VirtualFile.ts`${everything(file)}`)
})

/** Prints to stdout, which is TypeScript's side of the conversation. */
const Noisy = ContentMapper.make("noisy", { extensions: [".noisy"] })
const NoisyLive = Noisy.toLayer({
  transform: Effect.fnUntraced(function*(file) {
    console.log("from a dependency")
    console.dir({ noise: true })
    yield* Console.log("from Console")
    yield* Effect.log("from Effect.log")
    return VirtualFile.ts`${everything(file)}`
  })
})

const Crash = ContentMapper.make("crash", { extensions: [".crash"] })
const CrashLive = Crash.toLayer({ transform: () => Effect.die(new Error("kaput")) })

/** Generates code from random pieces, which its file lists as JSON. */
const Fuzz = ContentMapper.make("fuzz", { extensions: [".fuzz"] })
const FuzzLive = Fuzz.toLayer({
  transform: (file) =>
    Schema.decodeEffect(Schema.fromJsonString(Schema.Array(Arbitrary.Piece)))(file.text).pipe(
      Effect.orDie,
      Effect.map((pieces) => Arbitrary.assemble(file, pieces))
    )
})

const server = <M extends ContentMapper.Any, E, R>(
  mapper: M,
  handler: Layer.Layer<ContentMapper.Handler<M["name"]>, E, R>
) => ({ mapper, layer: ContentMapperServer.layerStdio(mapper, handler) })

/** What `server.ts` can start. */
export const servers = {
  copy: server(Copy, CopyLive),
  names: server(Names, NamesLive),
  demo: server(Demo, DemoLive),
  slow: server(Slow, SlowLive),
  finalizer: server(Finalizer, FinalizerLive),
  noisy: server(Noisy, NoisyLive),
  crash: server(Crash, CrashLive),
  fuzz: server(Fuzz, FuzzLive)
}

/** A mapper that a compiler starts, for `ContentMapperTest.project`. */
export const asProcess = (name: keyof typeof servers, options?: unknown) => ({
  mapper: servers[name].mapper,
  exec: ["node", fileURLToPath(new URL("server.ts", import.meta.url)), name] satisfies NonEmptyReadonlyArray<string>,
  options
})
