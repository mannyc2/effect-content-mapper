/**
 * Command-line tools for the author of a content mapper.
 *
 * ```ts
 * ContentMapperCli.make(Env, EnvLive, ["node", "dist/server.js"]).pipe(
 *   Command.run({ version: "0.1.0" }),
 *   Effect.provide(NodeServices.layer),
 *   NodeRuntime.runMain
 * )
 * ```
 *
 * Keep it out of the file TypeScript starts, which should load as little as possible.
 */
import * as Array from "effect/Array"
import * as Argument from "effect/cli/Argument"
import * as Command from "effect/cli/Command"
import * as Flag from "effect/cli/Flag"
import * as Console from "effect/Console"
import * as Effect from "effect/Effect"
import * as Equal from "effect/Equal"
import * as FileSystem from "effect/FileSystem"
import type * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import * as Path from "effect/Path"
import * as Schema from "effect/Schema"
import * as ContentMapper from "./ContentMapper.ts"
import * as ContentMapperClient from "./ContentMapperClient.ts"
import * as Mapping from "./Mapping.ts"
import { SourceFile } from "./SourceFile.ts"

/** A command found something wrong. Its message is meant for the terminal. */
export class CommandFailed
  extends Schema.TaggedError<CommandFailed, { readonly brand: unique symbol }>()("CommandFailed", {
    message: Schema.String
  })
{}

/**
 * Creates a command with these subcommands:
 *
 * - `transform <file>` prints the code generated for a file, with a marker under every mapping
 * - `manifest` prints what `package.json` has to say about the mapper, and writes or checks it on request
 * - `schema <package>` prints a JSON Schema for the mapper's options in `tsconfig.json`
 *
 * `exec` is the command TypeScript starts the mapper with.
 */
export const make = <M extends ContentMapper.Any, E, R>(
  mapper: M,
  handler: Layer.Layer<ContentMapper.Handler<M["name"]>, E, R>,
  exec: Array.NonEmptyReadonlyArray<string>
) =>
  Command.make(mapper.name).pipe(
    Command.withDescription(`Tools for the ${mapper.name} content mapper`),
    Command.withSubcommands([
      transform(mapper, handler),
      manifest(ContentMapper.manifest(mapper, exec)),
      schema(mapper)
    ])
  )

const transform = <M extends ContentMapper.Any, E, R>(
  mapper: M,
  handler: Layer.Layer<ContentMapper.Handler<M["name"]>, E, R>
) =>
  Command.make(
    "transform",
    {
      file: Argument.File("file", { mustExist: true }).pipe(Argument.withDescription("The file to transform")),
      options: Flag.String("options").pipe(
        Flag.withDescription("The mapper's options, as JSON"),
        Flag.withSchema(Schema.fromJsonString(Schema.Json)),
        Flag.optional
      )
    },
    Effect.fnUntraced(function*({ file, options }) {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const source = new SourceFile({ path: file, text: yield* fs.readFileString(file) })
      const project = yield* ContentMapperClient.open(mapper, handler, {
        configFile: path.resolve("tsconfig.json"),
        options: Option.getOrUndefined(options)
      })
      const output = yield* project.transform(source.text, source.path)
      const files = Array.map([output, ...output.supplemental], Mapping.annotate(source))
      yield* Console.log(Array.join(files, "\n---\n"))
      const problems = [
        ...Array.map(project.optionDiagnostics, (problem) => problem.toString()),
        ...Array.map(output.diagnostics, ({ message, span }) => {
          const { character, line } = source.positionAt(span.start)
          return `${file}:${line + 1}:${character + 1}: ${message}`
        })
      ]
      return yield* Array.match(problems, {
        onEmpty: () => Effect.void,
        onNonEmpty: () => new CommandFailed({ message: Array.join(problems, "\n") })
      })
    }, Effect.scoped)
  ).pipe(Command.withDescription("Print the code generated for a file"))

const manifest = (contentMapper: ContentMapper.Manifest) =>
  Command.make(
    "manifest",
    {
      write: Flag.Boolean("write").pipe(
        Flag.withDescription("Update package.json in the current folder"),
        Flag.withDefault(false)
      ),
      check: Flag.Boolean("check").pipe(
        Flag.withDescription("Fail when package.json in the current folder is out of date"),
        Flag.withDefault(false)
      )
    },
    Effect.fnUntraced(function*({ check, write }) {
      if (!check && !write) return yield* printJson({ typescript: { contentMapper } })
      const fs = yield* FileSystem.FileSystem
      const packageJson = yield* Effect.flatMap(fs.readFileString("package.json"), decodePackageJson)
      const typescript = { ...Option.getOrUndefined(asObject(packageJson["typescript"])), contentMapper }
      if (Equal.equals(packageJson["typescript"], typescript)) return yield* Console.log("package.json is up to date")
      if (check) {
        return yield* new CommandFailed({ message: "package.json is out of date. Run this command with --write." })
      }
      yield* fs.writeFileString("package.json", `${yield* encodeJson({ ...packageJson, typescript })}\n`)
      return yield* Console.log("Updated package.json")
    })
  ).pipe(Command.withDescription("Print, write or check typescript.contentMapper in package.json"))

const schema = (mapper: ContentMapper.Any) =>
  Command.make(
    "schema",
    {
      packageName: Argument.String("package").pipe(
        Argument.withDescription("The name projects use in contentMappers[].package")
      )
    },
    ({ packageName }) => printJson(ContentMapper.tsconfigJsonSchema(mapper, packageName))
  ).pipe(Command.withDescription("Print a JSON Schema for the options in tsconfig.json"))

const encodeJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown, { space: 2 }))
const printJson = (value: unknown) => Effect.flatMap(encodeJson(value), (json) => Console.log(json))

// Not a struct, which would move the keys it knows to the front.
const decodePackageJson = Schema.decodeEffect(Schema.fromJsonString(Schema.JsonObject))
const asObject = Schema.decodeUnknownOption(Schema.JsonObject)
