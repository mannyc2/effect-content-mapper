# effect-content-mapper

Write TypeScript content mappers with [Effect](https://effect.website).

A content mapper teaches `tsc` and editors to type check files they do not know, such as `.env`, `.sql` or `.vue`. It turns
each file into TypeScript and says which piece came from where, so errors, hover, go to definition and rename work in the
original file. TypeScript has supported them since 7.1.

This is version 0.1.0, and nothing in it is stable yet. It needs Effect 4.2 and TypeScript 7.1 or later.

## A mapper

This one types the names in a `.env` file as Effect `Config`s:

```ts
import { Array, Effect, Schema } from "effect"
import { Code, ContentMapper, Diagnostic, VirtualFile } from "effect-content-mapper"

export const Env = ContentMapper.make("env", {
  extensions: [".env"],
  options: Schema.Struct({
    /** Names whose values must not be printed. */
    secrets: Schema.optionalKey(Schema.Array(Schema.String))
  })
})

/** The `Config` that reads a value like this one. */
const configFor = (value: string) =>
  /^\d+$/.test(value) ? "Int" : /^(true|false)$/.test(value) ? "Boolean" : URL.canParse(value) ? "URL" : "String"

export const EnvLive = Env.toLayer({
  transform: Effect.fnUntraced(function*(file) {
    const { options } = yield* Env.Project
    const lines = file.matchAll(/^(?:(?<name>[A-Z][A-Z0-9_]*)=(?<value>.*)|(?<unknown>[^#\s].*))$/m)

    const constants = Array.map(lines, ({ groups: { name, value } }) => {
      if (name === undefined || value === undefined) return ""
      const config = options.secrets?.includes(name.text) === true ? "Redacted" : configFor(value.text)
      return Code.make`export const ${name} = Config.${config}("${name.text}")\n`
    })
    const problems = Array.flatMap(
      lines,
      ({ groups: { unknown } }) => unknown === undefined ? [] : [Diagnostic.make("Expected NAME=value", unknown)]
    )

    return VirtualFile.ts`import { Config } from "effect"\n${constants}`.pipe(
      VirtualFile.withDiagnostics(problems)
    )
  })
})
```

`${name}` is a place in the file, not a string, and that is all the mapping there is to do. `${name.text}` is a string.

TypeScript starts the mapper as a process, and talks to it over stdin and stdout:

```ts
import { NodeRuntime, NodeServices } from "@effect/platform-node"
import { Layer } from "effect"
import { ContentMapperServer } from "effect-content-mapper"
import { Env, EnvLive } from "./mapper.ts"

ContentMapperServer.layerStdio(Env, EnvLive).pipe(
  Layer.provide(NodeServices.layer),
  Layer.launch,
  NodeRuntime.runMain
)
```

The mapper's `package.json` says how to start it. `ContentMapper.manifest` derives this part, and [the command
line](#command-line) writes it for you:

```json
"typescript": {
  "contentMapper": {
    "exec": [
      "node",
      "src/server.ts"
    ],
    "extensions": [
      ".env"
    ],
    "compilerOptions": [],
    "dynamicConfig": false,
    "outputExtensions": {}
  }
}
```

A project that wants it lists the package in `tsconfig.json`, and allows it to run:

```json
"contentMappers": [{ "package": "env-content-mapper", "options": { "secrets": ["API_KEY"] } }]
```

```sh
npx tsc --runExternalCode
```

## Generating code

Generated code is a `Code` value. It is made of pieces that can be nested and reordered, and all places are worked out at the
end:

| Piece | Use it for |
| --- | --- |
| `${span}` | Text that is the same on both sides. The only kind that rename and quick fixes write through. |
| `${Code.alias("userId", span)}` | A name that had to change. Errors say `user-id`, as in the file. |
| `${Code.atom("number", span)}` | Code that stands for a piece of the file as a whole. |
| `${"text"}` | Code with no counterpart. |

A span is anything with a numeric `start` and `end`, so nodes of most parsers can be used as they are. For parsers that count
in lines and columns or in UTF-8 bytes, the file has `offsetAt` and `fromUtf8Offset`. Without a parser, `file.matchAll` finds
spans with a regular expression, in the whole file or in a part of it.

These functions change a piece, and can be piped:

- `Code.ignoreErrors` and `Code.expectErrors` work like `@ts-ignore` and `@ts-expect-error`.
- `Code.withFeatures` says which editor features may use a piece, for code that appears twice.
- `Code.inModule` adds imports made with `effect/Codegen`, and renames those that clash with a name in the file.

`VirtualFile.tsx` makes a file with JSX, and `VirtualFile.make` one with any extension. `VirtualFile.withSupplemental` adds more
than one for each original.

## Errors

- **In the file:** fail with a `Diagnostic`, or better, return what could still be generated and add the errors with
  `VirtualFile.withDiagnostics`. Files that import this one then keep the exports it has. TypeScript treats these as syntax
  errors, so `tsc` reports type errors once they are gone.
- **In `tsconfig.json`:** options that do not match the schema are marked where they are written. A project layer can do the
  same with an `OptionDiagnostic`.
- **Type errors:** do not report them. Generate code that has them, and map it.
- **Bugs in the mapper:** a crash is shown on the file with its message. Set `TS_CONTENT_MAPPER_DEBUG=1` to see logs and traces,
  which TypeScript hides.

## Services

A mapper is a layer, so its transform can use any service. Those in `project` live as long as one `tsconfig.json` is open. This
one reads a file that all pages of a [template language](../../examples/page-mapper/src/mapper.ts) share:

```ts
export const Page = ContentMapper.make("page", {
  extensions: [".page"],
  options: Schema.Struct({
    /** A JSON file with variables that all pages know, and their types: `{ "version": "string" }`. */
    globals: Schema.optionalKey(Schema.String)
  }),
  dynamicConfig: true
})

const GlobalsJson = Schema.fromJsonString(Schema.Record(Schema.String, Schema.String))

/** Declarations of the variables that all pages know. */
class Globals extends Context.Service<Globals, ReadonlyArray<string>>()("page/Globals") {
  static readonly layer = Layer.effect(
    Globals,
    Effect.gen(function*() {
      const { options, resolve } = yield* Page.Project
      if (options.globals === undefined) return []
      const fs = yield* FileSystem.FileSystem
      const json = yield* fs.readFileString(resolve(options.globals))
      const globals = yield* Schema.decodeEffect(GlobalsJson)(json)
      return Record.collect(globals, (name, type) => `declare const ${name}: ${type}\n`)
    })
  )
}
```

`Page.toLayer({ project: Globals.layer, transform })` gives each project its own, and the transform gets it with
`yield* Globals`. `resolve` starts from the folder of `tsconfig.json`. The process itself runs in the mapper's folder.

TypeScript keeps what a mapper generates, so it has to know everything the output depends on:

- The file and the options are always covered.
- Compiler options are covered if they are listed in `compilerOptions`. The project offers no others.
- With `dynamicConfig: true`, files read through `FileSystem` in the project layer are covered too, and TypeScript watches them.
  `ProjectFiles` adds what is read some other way.

Put anything that needs a finalizer in `project`. TypeScript waits for projects to close, and kills the process right after.

## Testing

`ContentMapperClient.open` runs a mapper in memory. `annotated` shows every mapping:

```ts
it.effect("gives a name the type of its value", () =>
  Effect.gen(function*() {
    const project = yield* ContentMapperClient.open(Env, EnvLive)
    const output = yield* project.transform("# The server\nPORT=3000\nDEBUG=true\nAPI=https://example.com\nNAME=")
    expect(output.annotated).toBe(`import { Config } from "effect"
export const PORT = Config.Int("PORT")
           ^^^^ 1:0 PORT
export const DEBUG = Config.Boolean("DEBUG")
           ^^^^^ 2:0 DEBUG
export const API = Config.URL("API")
           ^^^ 3:0 API
export const NAME = Config.String("NAME")
           ^^^^ 4:0 NAME
`)
  }))
```

`ContentMapperTest.project` creates a small project and runs the real compiler on it, which is the only way to know what users
will see.

## Command line

`ContentMapperCli.make(Env, EnvLive, ["node", "src/server.ts"])` is an Effect `Command` for the author of a mapper:

- `transform <file>` prints generated code and its mappings.
- `manifest --write` and `manifest --check` keep `package.json` in step with the code.
- `schema <package>` prints a JSON Schema that gives editors completion for the options in `tsconfig.json`.

## Running mapped files

TypeScript type checks mapped files and never compiles them. If the generated code is a real module, as above,
`ContentMapperPlugin` loads it in Vite and Rolldown, with source maps to the original:

```ts
import * as ContentMapperPlugin from "effect-content-mapper/ContentMapperPlugin"
import { Env, EnvLive } from "env-content-mapper"
import { defineConfig } from "rolldown"

export default defineConfig({
  input: "src/main.ts",
  output: { dir: "dist" },
  platform: "node",
  external: [/^effect/],
  plugins: [ContentMapperPlugin.make(Env, EnvLive, { options: { secrets: ["API_KEY"] } })]
})
```

A mapper that needs services has to bring them, with `Layer.provide`. For a tool of your own, `Mapping` finds the original place
of generated code, and `effect-content-mapper/SourceMap` reads and writes the `mappings` of source maps.

## Seeing what it does

TypeScript starts mappers itself, so there is no terminal to watch. Provide `ContentMapperDevTools.layer` to the server, and one
variable streams its spans and metrics to Effect's devtools, such as the VS Code extension:

```sh
CONTENT_MAPPER_DEVTOOLS=1 npx tsc --runExternalCode
```

Loggers, tracers, metrics and error reporters provided to the server work as anywhere in Effect.

## Compilers

All of these run mappers. The ones from `@effect/tsgo` also report Effect's own diagnostics inside mapped files, at the original
place:

| Command | Effect diagnostics |
| --- | --- |
| `tsc` | no |
| `tsrs` | no |
| `effect-tsgo tsc` | yes |
| `effect-tsgo tsrs` | yes |

## Limits

- TypeScript 7.1.2 kills a mapper that has not answered after five seconds. The server answers before it builds your layers, so
  only the time to load your code counts.
- TypeScript sets no time limit on a transform. One that hangs, hangs `tsc`.
- Tested on Linux with Node 22, 24 and 26, and on Windows and macOS with Node 24. The library uses no Node API of its own, but
  Bun and Deno are untried.
