/**
 * Defines TypeScript content mappers with Effect.
 *
 * A mapper teaches `tsc` and editors a file type they do not know. It is split in two, like an `HttpApi`: a
 * {@link ContentMapper} says which files it handles and which options it takes, and a layer made with
 * {@link ContentMapper.toLayer} does the work. `ContentMapperServer` runs the pair for TypeScript.
 *
 * ```ts
 * const Env = ContentMapper.make("dotenv", { extensions: [".env"] })
 *
 * const EnvLive = Env.toLayer({
 *   transform: (file) => Effect.succeed(VirtualFile.ts`export {}`)
 * })
 * ```
 */
// oxlint-disable effecttsgo/any-unknown-in-error-context -- a project layer may fail with anything, and all of it is shown
import type { NonEmptyReadonlyArray } from "effect/Array"
import * as Context from "effect/Context"
import type { Digest } from "effect/crypto/Digest"
import * as Effect from "effect/Effect"
import type * as FileSystem from "effect/FileSystem"
import * as JsonSchema from "effect/JsonSchema"
import * as Layer from "effect/Layer"
import type * as Option from "effect/Option"
import type * as Path from "effect/Path"
import * as Schema from "effect/Schema"
import type { Scope } from "effect/Scope"
import { ParentSpan } from "effect/Tracer"
import type { CompilerOptions } from "typescript/sync"
import type { Diagnostic } from "./Diagnostic.ts"
import * as ProjectFiles from "./ProjectFiles.ts"
import type { SourceFile } from "./SourceFile.ts"
import type { VirtualFile } from "./VirtualFile.ts"

/** Identifies the project a mapper is working on. Its value is a {@link ProjectInfo}. */
export interface Project<Name extends string> {
  readonly _: unique symbol
  readonly mapper: Name
}

/** One `tsconfig.json` that uses the mapper. */
export interface ProjectInfo<Options, Selected extends keyof CompilerOptions> {
  /** Absolute path of the configuration file. `None` when an editor opens a file that belongs to no project. */
  readonly configFile: Option.Option<string>
  /**
   * Resolves a path from the options against the folder of the configuration file, as TypeScript does with its own.
   *
   * The process runs in the mapper's folder, so a relative path means something else to `FileSystem`.
   */
  readonly resolve: (path: string) => string
  /** The mapper's options from `tsconfig.json`, decoded. */
  readonly options: Options
  /** The compiler options the mapper declared. Enums such as `jsx` are numbers, as TypeScript resolved them. */
  readonly compilerOptions: Pick<CompilerOptions, Selected>
  /** The language TypeScript was asked to report errors in, as a BCP 47 tag. */
  readonly locale: Option.Option<string>
}

/** Identifies the implementation of a mapper. {@link ContentMapper.toLayer} provides it. */
export interface Handler<Name extends string> {
  readonly _: unique symbol
  readonly handler: Name
}

/** An implementation with its types erased. The type of its layer has asked for every service it needs. */
export interface HandlerShape extends Required<Handlers<never, unknown, never, never>> {
  /** All services that do not belong to a single project. */
  readonly context: Context.Context<never>
  /** Starts to follow what a project depends on. */
  readonly track: Effect.Effect<ProjectFiles.Tracker, never, Digest>
}

/** What a mapper does. */
export interface Handlers<P, PE, PR, TR> {
  /**
   * Services that live as long as a project is open. Each project gets its own, even when TypeScript checks many in one
   * process.
   *
   * This is also the place for anything with a finalizer that matters. TypeScript waits for a project to close, but
   * kills the process right after.
   *
   * A typed failure is shown in `tsconfig.json`.
   */
  readonly project?: Layer.Layer<P, PE, PR>
  /**
   * Turns one file into TypeScript. Many files are transformed at the same time.
   *
   * It must depend on nothing but the file, the project and what the project layer read. TypeScript caches the result.
   */
  readonly transform: (
    file: SourceFile
  ) => Effect.Effect<VirtualFile, Diagnostic | NonEmptyReadonlyArray<Diagnostic>, TR>
}

/** Services a mapper can use without providing them. */
export type ProjectServices<Name extends string, Dynamic extends boolean> =
  | Project<Name>
  | Scope
  | (Dynamic extends true ? ProjectFiles.ProjectFiles | FileSystem.FileSystem : never)

/** What the definition of a mapper says. Every setting but the extensions has a default. */
export interface Definition<
  Options extends Schema.Decoder<unknown>,
  Selected extends keyof CompilerOptions,
  Dynamic extends boolean
> {
  /** The file extensions to handle, such as `.env`. Projects can choose others. */
  readonly extensions: NonEmptyReadonlyArray<`.${string}`>
  /** The schema of `options` in `tsconfig.json`. A project without options is decoded as `{}`. */
  readonly options: Options
  /**
   * The compiler options the output depends on. The project only offers these, because TypeScript caches generated code
   * until one of them changes, and reading any other would produce stale types.
   */
  readonly compilerOptions: ReadonlyArray<Selected>
  /** Whether the output also depends on files or on the environment. See `ProjectFiles`. */
  readonly dynamicConfig: Dynamic
  /**
   * What a bundler or framework compiles each extension to, for example `{ ".gts": ".js" }`. Without it, declarations
   * for `App.env` are named `App.d.env.ts`.
   */
  readonly outputExtensions: { readonly [extension: `.${string}`]: `.${string}` }
}

/** A content mapper's contract. */
export interface ContentMapper<
  Name extends string,
  Options extends Schema.Decoder<unknown>,
  Selected extends keyof CompilerOptions,
  Dynamic extends boolean
> extends Definition<Options, Selected, Dynamic> {
  /** Names the mapper in error codes, as in `error dotenv1`. */
  readonly name: Name

  /**
   * The current project. Yield it in a transform or a project layer to read options.
   *
   * ```ts
   * const { options } = yield* Env.Project
   * ```
   */
  readonly Project: Context.Service<Project<Name>, ProjectInfo<Options["Type"], Selected>>

  /** The implementation. Only code that runs mappers needs it. */
  readonly Handler: Context.Service<Handler<Name>, HandlerShape>

  /**
   * Implements the mapper.
   *
   * Pass an effect to set up services that every project shares. It runs once per process, after TypeScript's handshake,
   * so it may take longer than the five seconds TypeScript allows a mapper to start.
   */
  readonly toLayer: <TR = never, P = never, PE = never, PR = never, EX = never, RX = never>(
    build: Handlers<P, PE, PR, TR> | Effect.Effect<Handlers<P, PE, PR, TR>, EX, RX>
  ) => Layer.Layer<
    Handler<Name>,
    EX,
    | Exclude<RX, Scope>
    | Exclude<PR, ProjectServices<Name, Dynamic>>
    | Exclude<TR, P | ProjectServices<Name, Dynamic>>
    | (Dynamic extends true ? FileSystem.FileSystem | Path.Path : never)
  >
}

/** Any mapper. */
// oxlint-disable-next-line typescript/no-explicit-any -- a mapper of `unknown` options would not include the others
export type Any = ContentMapper<any, any, any, boolean>

/** Defines a content mapper. */
export const make = <
  const Name extends string,
  Options extends Schema.Decoder<unknown> = Schema.Struct<{}>,
  const Selected extends keyof CompilerOptions = never,
  const Dynamic extends boolean = false
>(
  name: Name,
  definition:
    & Pick<Definition<Options, Selected, Dynamic>, "extensions">
    & Partial<Definition<Options, Selected, Dynamic>>
): ContentMapper<Name, Options, Selected, Dynamic> => {
  const Handler: Context.Service<Handler<Name>, HandlerShape> = Context.Service(`effect-content-mapper/Handler/${name}`)
  const toLayer = (build: ErasedHandlers | Effect.Effect<ErasedHandlers>) =>
    Layer.effect(
      Handler,
      Effect.gen(function*() {
        const { project = Layer.empty, transform } = Effect.isEffect(build) ? yield* build : build
        const context = yield* Effect.context<FileSystem.FileSystem | Path.Path>()
        return Handler.of({
          project,
          transform,
          // Spans of a transform belong to its request, not to the start of the server.
          context: context.pipe(Context.omit(ParentSpan)),
          track: definition.dynamicConfig === true
            ? Effect.provideContext(ProjectFiles.track, context)
            : Effect.succeed(ProjectFiles.untracked)
        })
      })
    )
  const mapper = {
    options: Schema.Struct({}),
    compilerOptions: [],
    dynamicConfig: false,
    outputExtensions: {},
    ...definition,
    name,
    Project: Context.Service(`effect-content-mapper/Project/${name}`),
    Handler,
    toLayer
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- `toLayer` erases types, and the defaults fit those of the type parameters
  return mapper as unknown as ContentMapper<Name, Options, Selected, Dynamic>
}

type ErasedHandlers = Handlers<never, unknown, never, never>

/** The `typescript.contentMapper` object of a mapper's `package.json`. */
export interface Manifest {
  readonly exec: NonEmptyReadonlyArray<string>
  readonly extensions: ReadonlyArray<string>
  readonly compilerOptions: ReadonlyArray<string>
  readonly dynamicConfig: boolean
  readonly outputExtensions: { readonly [extension: string]: string }
}

/**
 * Derives the manifest TypeScript reads from `package.json`, so it cannot disagree with the code.
 *
 * `exec` is the command that starts the mapper. It runs in the package's own folder.
 */
export const manifest = (
  { compilerOptions, dynamicConfig, extensions, outputExtensions }: Any,
  exec: NonEmptyReadonlyArray<string>
): Manifest => ({ exec, extensions, compilerOptions, dynamicConfig, outputExtensions })

/**
 * Derives a JSON Schema that gives editors completion and checking for the mapper's options inside `tsconfig.json`.
 *
 * Contribute it from an editor extension with `contributes.jsonValidation`. `packageName` is what projects write in
 * `contentMappers[].package`.
 */
export const tsconfigJsonSchema = (self: Any, packageName: string): JsonSchema.JsonSchema => {
  const { definitions, schema } = JsonSchema.toDocumentDraft07(
    Schema.toJsonSchemaDocument(self.options, { onExcessProperty: "error" })
  )
  return {
    $schema: JsonSchema.META_SCHEMA_URI_DRAFT_07,
    definitions,
    properties: {
      contentMappers: {
        items: {
          if: { required: ["package"], properties: { package: { const: packageName } } },
          // oxlint-disable-next-line unicorn/no-thenable -- a keyword of JSON Schema
          then: { properties: { options: schema } }
        }
      }
    }
  }
}
