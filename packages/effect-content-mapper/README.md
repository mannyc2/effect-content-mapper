# effect-content-mapper

Write TypeScript content mappers with [Effect](https://effect.website).

A content mapper teaches `tsc` and editors to type check files they do not know, such as `.env`, `.sql` or `.vue`. It turns each file into TypeScript and says which piece came from where, so errors, hover, go to definition and rename work in the original file. TypeScript has supported them since 7.1.

This package is version 0.1.0, and nothing in it is stable yet. It needs Effect 4.2 and TypeScript 7.1 or later.

## A mapper

This one types the names in a `.env` file as Effect `Config`s:

```ts
// mapper.ts
import { Effect, Schema } from "effect"
import { Code, ContentMapper, Diagnostic, VirtualFile } from "effect-content-mapper"

export const Env = ContentMapper.make("env", {
  extensions: [".env"],
  options: Schema.Struct({
    secrets: Schema.optionalKey(Schema.Array(Schema.String))
  })
})

export const EnvLive = Env.toLayer({
  transform: Effect.fnUntraced(function*(file) {
    const { options } = yield* Env.Project
    const lines = file.matchAll(/^(?:(?<name>[A-Z_]+)=.*|(?<junk>.+))$/m)

    const constants = lines.flatMap(({ groups: { name } }) => {
      if (name === undefined) return []
      const type = options.secrets?.includes(name.text) ? "Redacted" : "String"
      return [Code.make`export const ${name} = Config.${type}("${name.text}")\n`]
    })
    const problems = lines.flatMap(({ groups: { junk } }) =>
      junk === undefined ? [] : [new Diagnostic.Diagnostic({ message: "Expected NAME=value", span: junk })]
    )
    return VirtualFile.ts`import { Config } from "effect"\n${constants}`.withDiagnostics(problems)
  })
})
```

`${name}` is a place in the file, not a string, and that is all the mapping there is to do. `${name.text}` is a string.

TypeScript starts the mapper as a process and talks to it over stdin and stdout:

```ts
// server.ts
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

The mapper's `package.json` says how to start it. `ContentMapper.manifest` derives this part, and [the command line](#command-line) writes it for you:

```json
{
  "name": "env-content-mapper",
  "typescript": {
    "contentMapper": {
      "exec": ["node", "server.js"],
      "extensions": [".env"],
      "compilerOptions": [],
      "dynamicConfig": false,
      "outputExtensions": {}
    }
  }
}
```

A project that wants it lists the package in `tsconfig.json`, and allows it to run:

```json
{
  "contentMappers": [{ "package": "env-content-mapper", "options": { "secrets": ["API_KEY"] } }]
}
```

```sh
npx tsc --runExternalCode
```

## Generating code

Generated code is a `Code` value. It is built from pieces that can be nested and reordered, and offsets are worked out at the end:

| Piece | Use it for |
| --- | --- |
| `${span}` | Text that is the same in both. The only kind that rename and quick fixes write through. |
| `${Code.alias("userId", span)}` | A name that had to change. Errors say `user-id`, as in the file. |
| `${Code.atom("number", span)}` | Code that stands for a piece of the file as a whole. |
| `${"text"}` | Code with no counterpart. |

A span is anything with a numeric `start` and `end`, so nodes of most parsers can be used directly. For parsers that count in lines and columns or in UTF-8 bytes, the file has `offsetAt` and `fromUtf8Offset`. Without a parser, `file.matchAll` finds spans with a regular expression, in the whole file or in a part of it.

Code has methods for the rest:

- `ignoreErrors` and `expectErrors` work like `@ts-ignore` and `@ts-expect-error`.
- `withFeatures` says which editor features may use a piece, for code that appears twice.
- `inModule` adds imports made with `effect/Codegen`, and renames those that clash with a name in the file.

`VirtualFile.tsx` makes a file with JSX and `VirtualFile.make` one with any extension. `withSupplemental` adds more than one per original.

## Errors

- **In the file:** fail with a `Diagnostic`, or better, return what could still be generated and add the errors with `withDiagnostics`. Files that import this one then keep the exports it has. TypeScript treats these as syntax errors, so `tsc` reports type errors once they are gone.
- **In `tsconfig.json`:** options that do not match the schema are marked where they are written. A project layer can do the same with an `OptionDiagnostic`.
- **Type errors:** do not report them. Generate code that has them, and map it.
- **Bugs in the mapper:** a crash is shown on the file with its message. Set `TS_CONTENT_MAPPER_DEBUG=1` to see logs and traces, which TypeScript hides.

## Services

A mapper is a layer, so its transform can use any service. Services in `project` live as long as one `tsconfig.json` is open:

```ts
// schema.ts
import { Context, Effect, FileSystem, Layer, Schema } from "effect"
import { ContentMapper, VirtualFile } from "effect-content-mapper"

const Query = ContentMapper.make("query", {
  extensions: [".query"],
  options: Schema.Struct({ schema: Schema.String }),
  dynamicConfig: true
})

class Tables extends Context.Service<Tables, ReadonlyArray<string>>()("query/Tables") {}

const TablesLive = Layer.effect(
  Tables,
  Effect.gen(function*() {
    const { options, resolve } = yield* Query.Project
    const fs = yield* FileSystem.FileSystem
    const text = yield* fs.readFileString(resolve(options.schema))
    return text.split("\n")
  })
)

export const QueryLive = Query.toLayer({
  project: TablesLive,
  transform: Effect.fnUntraced(function*() {
    const tables = yield* Tables
    return VirtualFile.ts`export type Table = ${tables.map((_) => `"${_}"`).join(" | ")}`
  })
})
```

`resolve` starts from the folder of `tsconfig.json`. The process itself runs in the mapper's folder.

TypeScript caches what a mapper generates, so it has to know everything the output depends on:

- The file and the options are always covered.
- Compiler options are covered when they are listed in `compilerOptions`. The project offers no others.
- With `dynamicConfig: true`, files read through `FileSystem` in the project layer are covered too. TypeScript watches them. `ProjectFiles` adds what is read some other way.

Put anything that needs a finalizer in `project`. TypeScript waits for projects to close, and kills the process right after.

## Testing

`ContentMapperClient.open` runs a mapper in memory. `annotated` shows every mapping:

```ts
// mapper.test.ts
import { assert, it } from "@effect/vitest"
import { Effect } from "effect"
import { ContentMapperClient } from "effect-content-mapper"
import { Env, EnvLive } from "./mapper.ts"

it.effect("maps names", () =>
  Effect.gen(function*() {
    const project = yield* ContentMapperClient.open(Env, EnvLive)
    const output = yield* project.transform("PORT=3000")
    assert.strictEqual(
      output.annotated,
      `import { Config } from "effect"
export const PORT = Config.String("PORT")
             ^^^^ 0:0 PORT
`
    )
  }))
```

`ContentMapperTest.project` creates a small project and runs the real compiler on it, which is the only way to know what users will see.

## Command line

`ContentMapperCli.make(Env, EnvLive, ["node", "server.js"])` is an Effect `Command` for the author of a mapper:

- `transform <file>` prints generated code and its mappings
- `manifest --write` and `manifest --check` keep `package.json` in step with the code
- `schema <package>` prints a JSON Schema that gives editors completion for the options in `tsconfig.json`

## Running mapped files

TypeScript type checks mapped files and never compiles them. If the generated code is a real module, as above, `ContentMapperPlugin` loads it in Vite and Rolldown, with source maps to the original. A mapper that needs services has to bring them, with `Layer.provide`:

```ts
// vite.config.ts
import * as ContentMapperPlugin from "effect-content-mapper/ContentMapperPlugin"
import { Env, EnvLive } from "./mapper.ts"

export default {
  plugins: [ContentMapperPlugin.make(Env, EnvLive, { options: { secrets: ["API_KEY"] } })]
}
```

For a plugin of your own, `effect-content-mapper/SourceMap` reads and writes the `mappings` of source maps, as functions or as a `Schema`.

## Seeing what it does

TypeScript starts mappers itself, so there is no terminal to watch. Provide `ContentMapperDevTools.layer` to the server, and one variable streams its spans and metrics to Effect's devtools, such as the VS Code extension:

```sh
CONTENT_MAPPER_DEVTOOLS=1 npx tsc --runExternalCode
```

Loggers, tracers, metrics and error reporters provided to the server work as anywhere in Effect.

## Compilers

All of these run mappers. The ones from `@effect/tsgo` also report Effect's own diagnostics inside mapped files, at the original place:

| Command | Effect diagnostics |
| --- | --- |
| `tsc` | no |
| `tsrs` | no |
| `effect-tsgo tsc` | yes |
| `effect-tsgo tsrs` | yes |

## Limits

- TypeScript 7.1.2 kills a mapper that has not answered after five seconds. The server answers before it builds your layers, so only the time to load your code counts.
- TypeScript sets no time limit on a transform. One that hangs, hangs `tsc`.
- Tested with Node 22, 24 and 26 on Linux. The library uses no Node API of its own, but Bun, Deno, Windows and macOS are untried.
