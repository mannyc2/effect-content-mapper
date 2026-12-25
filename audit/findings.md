## What the audit changed

The first version was written without it. Reading the list against the code led to these changes:

- **Imports in generated code.** The example wrote `import { Config } from "effect"` by hand, so a variable called `Config` in a `.env` file broke the generated code, and a comment containing `*/` could end the doc comment early. `effect/Codegen` handles both. `Code.inModule` uses it without losing positions.
- **Crash reports.** The server turned crashes into diagnostics before `ErrorReporter` could see them. It now reports them.
- **Headers.** A handwritten parser for `Content-Length` was replaced by `effect/http/MultipartParser/HeadersParser`, which also limits their size.
- **Tuples.** Four modules packed and unpacked the tuples of TypeScript's protocol. `SchemaTransformation` does it once, in `Protocol`.
- **Assertions.** Vitest's `assert` compares errors by name, message and code, so tests of diagnostics did not notice a wrong place. `effect/testing/Assert` compares everything.

Effect has nothing for these, so the library brings its own: JSON-RPC with `Content-Length` framing (Effect's is newline-delimited), generated code that keeps its positions, conversion between offsets and line and column, and the `mappings` of source maps. It depends on nothing but Effect and TypeScript.

## Lint rules

`effect-tsgo` checks the other half: not which modules are used, but how. 151 of its 159 current rules are errors in the library. These are off:

| Rule | Why |
| --- | --- |
| `preferEffectArray`, `preferEffectString`, `preferEffectNumber`, `preferEffectRecord` | They ask for `Array.map(xs, f)` where `xs.map(f)` does the same, in about 60 places. |
| `missedPipeableOpportunity` | A matter of taste. |
| `missingPipeableSignature` | Constructors such as `Code.atom(text, span)` are not something one pipes into, and values have methods. |
| `newSchemaClass` | Errors are created with `new`, as Effect mostly does itself. |
| `apiStabilityLeak` | It asks for a stability tag on every export. Nothing in version 0.1 is stable. |
