# Effect API audit

<!-- Written by audit/main.ts. Edit audit/findings.md and audit/decisions.ts instead. -->

What this repo does with all 10,838 public exports in 597 modules of `effect@4.2.2`, `@effect/platform-node@4.2.2`, `@effect/vitest@4.2.2`. The full list is in [audit/effect-api.csv](audit/effect-api.csv), with a column that says where each export is used.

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

## Library

The library imports it. 45 modules with 2,002 exports.

| Module | Exports used | Why |
| --- | --- | --- |
| `effect/Array` | 4 of 136 | Sorts, groups and searches. |
| `effect/Bytes` | 1 of 3 | Joins the pieces of a message. |
| `effect/Cause` | 8 of 65 | Tells crashes from errors in the file, and formats both. |
| `effect/cli/Argument` | 3 of 34 | Arguments of `ContentMapperCli`. |
| `effect/cli/Command` | 3 of 27 | Commands of `ContentMapperCli`. |
| `effect/cli/Flag` | 6 of 40 | Flags of `ContentMapperCli`. |
| `effect/Config` | 2 of 34 | Reads `CONTENT_MAPPER_DEVTOOLS`. |
| `effect/Console` | 1 of 20 | Output of the command line. |
| `effect/Context` | 9 of 26 | Services: the project, its handler and `ProjectFiles`. |
| `effect/crypto/Digest` | 3 of 8 | Identifies a project by the content of the files it read. |
| `effect/Data` | 1 of 6 | `SourceFile` and `VirtualFile` are data with methods. |
| `effect/devtools/DevTools` | 1 of 3 | Streams spans and metrics of a mapper that TypeScript started. |
| `effect/Effect` | 35 of 246 | Every transform is one. |
| `effect/encoding/EncodingError` | 1 of 3 | How `SourceMap.decode` fails, like the codecs of Effect. |
| `effect/Equal` | 1 of 7 | Compares manifests by value. |
| `effect/ErrorReporter` | 1 of 13 | Crashes become diagnostics, so the server has to report them itself. |
| `effect/Exit` | 2 of 30 | Results of opening projects. |
| `effect/Fiber` | 1 of 12 | The mapper's layer is built while TypeScript is already answered. |
| `effect/FileSystem` | 2 of 13 | Project layers get a copy that remembers what was read. |
| `effect/http/MultipartParser/HeadersParser` | 1 of 6 | Reads the headers in front of every message. |
| `effect/JsonSchema` | 3 of 17 | Completion for a mapper's options in `tsconfig.json`. |
| `effect/Layer` | 9 of 55 | Mappers are implemented, and projects are opened, by building layers. |
| `effect/ManagedRuntime` | 1 of 3 | Connects bundler plugins, which are made of promises, to layers. |
| `effect/Metric` | 4 of 46 | Transform times and open projects. |
| `effect/Option` | 6 of 67 | Values that may be missing, such as the path of `tsconfig.json`. |
| `effect/Order` | 4 of 25 | Sorts the files a project watches, and the segments of a source map. |
| `effect/Path` | 1 of 4 | Resolves the files a project reads. |
| `effect/process/ChildProcess` | 1 of 26 | `ContentMapperTest` runs the compiler. |
| `effect/process/ChildProcessSpawner` | 1 of 8 | `ContentMapperTest` runs the compiler. |
| `effect/Record` | 4 of 44 | Named groups of a match, and the compiler options a mapper asked for. |
| `effect/RegExp` | 2 of 3 | Turns extensions into a bundler's file filter. |
| `effect/Result` | 4 of 47 | What decoding a source map gives, and what is wrong with a file on its way to the bundler. |
| `effect/rpc/Rpc` | 2 of 52 | The four requests of the protocol. |
| `effect/rpc/RpcGroup` | 2 of 8 | The protocol. |
| `effect/rpc/RpcSerialization` | 3 of 18 | JSON-RPC. `LspSerialization` adds the framing TypeScript uses. |
| `effect/rpc/RpcServer` | 2 of 22 | Runs requests at the same time, with spans and interruption. |
| `effect/rpc/RpcTest` | 1 of 1 | `ContentMapperClient` talks to a mapper in memory. |
| `effect/Schema` | 33 of 451 | The protocol, options, errors and manifests. |
| `effect/SchemaIssue` | 2 of 22 | Finds the place in `tsconfig.json` or in a source map that an error is about. |
| `effect/SchemaTransformation` | 2 of 48 | Turns the protocol's tuples and the `mappings` of source maps into objects. |
| `effect/Scope` | 4 of 13 | Every project has one. |
| `effect/Stdio` | 1 of 4 | What a server needs from its platform. |
| `effect/Stream` | 2 of 248 | Output of the compiler in `ContentMapperTest`. |
| `effect/Tracer` | 1 of 21 | Keeps the span around the start of a mapper out of its transforms. |
| `effect/TxReentrantLock` | 3 of 17 | Closing a project waits for its transforms. |

## Repo

Tests, examples, the playground or this audit import it. The library does not. 38 modules with 1,352 exports.

| Module | Exports used | Why |
| --- | --- | --- |
| `@effect/platform-node/NodeHttpServer` | 1 of 9 | A test serves a mapper over HTTP. |
| `@effect/platform-node/NodeRuntime` | 1 of 1 | Runs example servers. The library needs no platform package. |
| `@effect/platform-node/NodeServices` | 1 of 2 | Runs example servers. The library needs no platform package. |
| `@effect/platform-node/NodeSocketServer` | 1 of 7 | A test receives what `ContentMapperDevTools` sends. |
| `@effect/vitest` | 5 of 163 | All tests. |
| `effect/Arbitrary` | 5 of 32 | Random files and random generated code, for property tests. |
| `effect/Codegen` | 6 of 18 | Imports and names of generated code. `Code.inModule` takes its modules, and describes them by shape because they are experimental. |
| `effect/ConfigProvider` | 2 of 20 | A test sets the variable that `ContentMapperDevTools` reads. |
| `effect/Deferred` | 5 of 23 | Answers in the test's language server client. |
| `effect/devtools/DevToolsServer` | 1 of 2 | A test receives what `ContentMapperDevTools` sends. |
| `effect/Duration` | 1 of 60 | The playground's results never go stale. |
| `effect/encoding/Csv` | 1 of 15 | Writes this audit's inventory. |
| `effect/http/HttpClient` | 1 of 50 | A test calls a mapper over HTTP. |
| `effect/http/HttpClientRequest` | 1 of 55 | A test calls a mapper over HTTP. |
| `effect/http/HttpRouter` | 1 of 29 | A test serves a mapper over HTTP. |
| `effect/Logger` | 2 of 25 | Tests read what a mapper logs. |
| `effect/Queue` | 5 of 42 | Pipes in tests. |
| `effect/reactivity/AsyncResult` | 1 of 42 | The playground shows results as they come. |
| `effect/Redacted` | 1 of 6 | Secrets of the deployment. |
| `effect/Request` | 1 of 21 | Tests prove that parallel transforms share batches. |
| `effect/RequestResolver` | 1 of 20 | Tests prove that parallel transforms share batches. |
| `effect/rpc/RpcClient` | 2 of 14 | A test calls a mapper over HTTP. |
| `effect/Runtime` | 1 of 8 | A test checks the exit code. |
| `effect/SchemaRepresentation` | 2 of 147 | A test generates an Effect schema inside mapped code. |
| `effect/Sink` | 1 of 78 | Pipes in tests. |
| `effect/socket/SocketServer` | 1 of 6 | A test receives what `ContentMapperDevTools` sends. |
| `effect/String` | 4 of 67 | Test mappers change the case of names. This audit sorts. |
| `effect/testing/Assert` | 14 of 76 | All tests. It compares errors by all of their fields. |
| `effect/testing/TestClock` | 1 of 7 | Tests of slow mappers do not wait. |
| `effect/testing/TestConsole` | 2 of 10 | Reads what `ContentMapperCli` prints. |
| `effect/ui/Component` | 1 of 109 | The playground. |
| `effect/ui/html/BrowserHost` | 1 of 18 | The playground. |
| `effect/ui/html/Html` | 1 of 66 | The playground. |
| `effect/ui/html/testing/HtmlLocator` | 2 of 18 | Tests of the playground. |
| `effect/ui/html/testing/HtmlPlay` | 1 of 4 | Tests of the playground. |
| `effect/ui/Query` | 1 of 50 | The playground runs the mapper as a query. |
| `effect/ui/testing/TestHost` | 1 of 31 | Tests of the playground. |
| `effect/ui/UiSchema` | 1 of 1 | The playground. |

## Authors

For authors of mappers. It works in a transform or a project layer as it is. 85 modules with 1,733 exports.

| Module | Exports | Why |
| --- | --- | --- |
| `effect` | 6 | `pipe` and `flow`. |
| `effect/BigDecimal` | 45 | Literals of the language being mapped. |
| `effect/BigInt` | 37 | Literals of the language being mapped. |
| `effect/Boolean` | 17 | General purpose. |
| `effect/ByteSize` | 56 | Options such as a size limit. |
| `effect/Chunk` | 80 | General purpose. |
| `effect/Combiner` | 9 | General purpose. |
| `effect/DateTime` | 94 | Literals of the language being mapped. Do not read the current time. |
| `effect/Differ` | 1 | General purpose. |
| `effect/encoding/Ini` | 1 | Parses configuration in a project layer. It keeps no positions, so it cannot parse the mapped file itself. |
| `effect/encoding/Json5` | 1 | Like `Ini`. |
| `effect/encoding/Jsonc` | 1 | Like `Ini`. |
| `effect/encoding/Toml` | 1 | Like `Ini`. |
| `effect/encoding/Xml` | 27 | Like `Ini`. |
| `effect/encoding/Yaml` | 4 | Like `Ini`. |
| `effect/Equivalence` | 17 | General purpose. |
| `effect/Filter` | 31 | General purpose. |
| `effect/Glob` | 4 | Options that select files. |
| `effect/Graph` | 134 | Dependencies between declarations. |
| `effect/HashMap` | 39 | General purpose. |
| `effect/HashSet` | 19 | General purpose. |
| `effect/HKT` | 4 | General purpose. |
| `effect/IgnoreFile` | 3 | Options that select files. |
| `effect/Iterable` | 50 | General purpose. |
| `effect/JsonPatch` | 4 | General purpose. |
| `effect/Latch` | 12 | General purpose. |
| `effect/LogLevel` | 11 | Logs go to stderr, which TypeScript hides unless `TS_CONTENT_MAPPER_DEBUG` is set. |
| `effect/Match` | 50 | One case for each kind of syntax. |
| `effect/MutableHashMap` | 17 | General purpose. |
| `effect/MutableHashSet` | 10 | General purpose. |
| `effect/MutableList` | 18 | General purpose. |
| `effect/MutableRef` | 17 | General purpose. |
| `effect/Newtype` | 7 | General purpose. |
| `effect/NonEmptyIterable` | 3 | General purpose. |
| `effect/Number` | 30 | General purpose. |
| `effect/observability/*` | 53 in 9 modules | Provide it to `layerStdio` to export spans and metrics. TypeScript kills mappers without warning, so export often. |
| `effect/Optic` | 24 | General purpose. |
| `effect/Ordering` | 4 | General purpose. |
| `effect/PartitionedSemaphore` | 13 | General purpose. |
| `effect/PathFilter` | 18 | Options that select files. |
| `effect/persistence/KeyValueStore` | 14 | Keeps parse results between runs. |
| `effect/persistence/Persistable` | 15 | Keeps parse results between runs. |
| `effect/persistence/PersistedCache` | 2 | Keeps parse results between runs. |
| `effect/persistence/Persistence` | 17 | Keeps parse results between runs. |
| `effect/persistence/UserDirectories` | 5 | A place for parse results. |
| `effect/PlatformError` | 7 | What reading files in a project layer can fail with. |
| `effect/Pool` | 15 | Several copies of a parser that can only do one thing at a time. |
| `effect/Predicate` | 50 | General purpose. |
| `effect/PrimaryKey` | 4 | Keys of persisted parse results. |
| `effect/protobuf/ProtobufDescriptor` | 81 | A mapper for `.proto` files could map `SourceCodeInfo`. |
| `effect/protobuf/ProtobufDescriptorProto` | 57 | A mapper for `.proto` files could map `SourceCodeInfo`. |
| `effect/PubSub` | 35 | General purpose. |
| `effect/Pull` | 15 | General purpose. |
| `effect/Rational` | 42 | General purpose. |
| `effect/Redactable` | 5 | General purpose. |
| `effect/Reducer` | 3 | General purpose. |
| `effect/Resource` | 6 | General purpose. |
| `effect/Schedule` | 39 | Retries in a project layer. |
| `effect/SchemaAST` | 80 | Mappers that generate code from schemas. |
| `effect/SchemaGetter` | 60 | Options that are decoded into something else. |
| `effect/SchemaParser` | 25 | `Schema` re-exports what mappers need. |
| `effect/ScopedCache` | 18 | Resources shared by the files of a project. |
| `effect/ScopedRef` | 6 | Resources shared by the files of a project. |
| `effect/Semaphore` | 14 | Limits how many transforms do something expensive at once. |
| `effect/sql/SqlClient` | 9 | A mapper for `.sql` files could read the database's schema in its project layer. |
| `effect/Struct` | 23 | General purpose. |
| `effect/Symbol` | 1 | General purpose. |
| `effect/Take` | 2 | General purpose. |
| `effect/testing/Spy` | 12 | Tests of mappers that call services. |
| `effect/testing/TestSchema` | 3 | Tests of options. |
| `effect/Trie` | 29 | General purpose. |
| `effect/Tuple` | 17 | General purpose. |
| `effect/Types` | 32 | General purpose. |
| `effect/UndefinedOr` | 8 | General purpose. |
| `effect/Unify` | 5 | General purpose. |
| `effect/Utils` | 3 | General purpose. |
| `effect/Version` | 2 | Fingerprint it when generated code depends on it. |

## Considered

Does something the library needs, and was not the right tool for it. 35 modules with 493 exports.

| Module | Exports | Why |
| --- | --- | --- |
| `@effect/vitest/utils` | 21 | `assert` is enough. |
| `effect/Brand` | 8 | `Schema.brand` keeps `Features` apart from other numbers. |
| `effect/Cache` | 17 | TypeScript already caches transforms. A second cache could only be out of date. |
| `effect/Channel` | 157 | `RpcServer.layerProtocolStdio` connects stdin and stdout. |
| `effect/ChannelSchema` | 6 | `RpcServer.layerProtocolStdio` connects stdin and stdout. |
| `effect/Effectable` | 3 | A mapper is a plain value. Its `Project` is the effect. |
| `effect/encoding/Fnv1a` | 2 | 64 bits would do, but SHA-256 leaves nothing to argue about. |
| `effect/encoding/Ndjson` | 15 | TypeScript frames messages with headers, not with newlines. |
| `effect/FiberHandle` | 15 | `RpcServer` owns the fibers of requests and interrupts them. |
| `effect/FiberMap` | 19 | `RpcServer` owns the fibers of requests and interrupts them. |
| `effect/FiberSet` | 14 | `RpcServer` owns the fibers of requests and interrupts them. |
| `effect/Formatter` | 4 | `Cause.prettyErrors` formats whatever a layer failed with. |
| `effect/Function` | 25 | `dual` is for functions that are piped. Here, values have methods. |
| `effect/Hash` | 12 | 32 bits are too few to identify a project's configuration, so it is a SHA-256. |
| `effect/http/MultipartParser/Search` | 1 | `HeadersParser` finds the end of the headers by itself. |
| `effect/http/Template` | 6 | Makes strings from templates. Generated code has to keep its positions. |
| `effect/Inspectable` | 6 | Generated code is a class, which prints as its parts without it. |
| `effect/JsonPointer` | 4 | TypeScript takes the path of an option as an array. |
| `effect/LayerMap` | 5 | TypeScript says when a project closes. Closing has to wait for transforms, and a failure to open has to be shown. |
| `effect/LayerRef` | 4 | TypeScript opens a new project when its configuration changes. |
| `effect/Pipeable` | 6 | `dual` functions need it. Here, values have methods. |
| `effect/process/CommandLine` | 9 | `exec` in a manifest is a list of arguments already. |
| `effect/RcMap` | 9 | TypeScript says when a project closes, so nothing is counted. |
| `effect/RcRef` | 4 | TypeScript says when a project closes, so nothing is counted. |
| `effect/References` | 20 | `LogToStderr` moves Effect's logs away from stdout. The server moves `console.log` of every library, which includes them. |
| `effect/rpc/RpcMiddleware` | 19 | Spans, logs and metrics come from the server and the handlers. |
| `effect/schema/SchemaAOTCompiler` | 3 | Encoding a file with 1,000 mappings takes about 1 ms without it. |
| `effect/schema/SchemaAOTCompiler/Build` | 6 | Encoding a file with 1,000 mappings takes about 1 ms without it. |
| `effect/schema/SchemaCompiler` | 9 | Encoding a file with 1,000 mappings takes about 1 ms without it. |
| `effect/schema/SchemaJITCompiler` | 1 | Encoding a file with 1,000 mappings takes about 1 ms without it. |
| `effect/socket/Socket` | 38 | TypeScript only talks to mappers over stdin and stdout. |
| `effect/StandardSchema` | 3 | `SchemaIssue` makes the issues. |
| `effect/TxSemaphore` | 14 | Transforms share a project and closing excludes them, which is a read-write lock. |
| `effect/ui/html/HtmlServerVite` | 3 | The model for `ContentMapperPlugin`: it needs no bundler installed. |
| `effect/ui/html/MarkdownVite` | 5 | The model for `ContentMapperPlugin`: it needs no bundler installed. |

## Later

Would serve a feature that does not exist yet. 14 modules with 164 exports.

| Module | Exports | Why |
| --- | --- | --- |
| `@effect/platform-node/NodeWorker` | 2 | Would spread transforms that keep a processor busy over threads. |
| `@effect/platform-node/NodeWorkerRunner` | 1 | Would spread transforms that keep a processor busy over threads. |
| `effect/FiberDiagnostics` | 18 | Could say what a hanging transform waits for. TypeScript sets no time limit. |
| `effect/rpc/OpenRpc` | 20 | Could describe the protocol for people without Effect. |
| `effect/rpc/RpcWorker` | 4 | Would spread transforms that keep a processor busy over threads. |
| `effect/SemVer` | 40 | Could tell users when their TypeScript is too old for content mappers. |
| `effect/SemVerRange` | 21 | Could tell users when their TypeScript is too old for content mappers. |
| `effect/Supervisor` | 3 | Would install `FiberDiagnostics`. |
| `effect/TextDiff` | 17 | Could show authors how a change to a mapper changes its output. |
| `effect/workers/*` | 38 in 5 modules | Would spread transforms that keep a processor busy over threads. |

## Avoid

Do not use it in a transform. TypeScript caches the output, so it may only depend on the file and the project. 45 modules with 1,041 exports.

| Module | Exports | Why |
| --- | --- | --- |
| `effect/ai/*` | 769 in 30 modules | A model does not give the same answer twice. |
| `effect/Clock` | 5 | The time is not part of the file. |
| `effect/crypto/SecureRandom` | 9 | The output would change without the file. |
| `effect/Random` | 9 | The output would change without the file. |
| `effect/Ref` | 16 | State shared by transforms depends on their order. In a project layer it is fine. |
| `effect/SubscriptionRef` | 25 | Like `Ref`. |
| `effect/SynchronizedRef` | 24 | Like `Ref`. |
| `effect/TxChunk` | 23 | Like `Ref`. |
| `effect/TxDeferred` | 8 | Like `Ref`. |
| `effect/TxHashMap` | 37 | Like `Ref`. |
| `effect/TxHashSet` | 23 | Like `Ref`. |
| `effect/TxPriorityQueue` | 19 | Like `Ref`. |
| `effect/TxPubSub` | 19 | Like `Ref`. |
| `effect/TxQueue` | 35 | Like `Ref`. |
| `effect/TxRef` | 8 | Like `Ref`. |
| `effect/TxSubscriptionRef` | 12 | Like `Ref`. |

## Unrelated

Has nothing to do with type checking files. 335 modules with 4,053 exports.

| Module | Exports | Why |
| --- | --- | --- |
| `@effect/platform-node/*` | 224 in 24 modules | `NodeServices` brings the parts that are needed. |
| `effect/chat/*` | 150 in 11 modules | Chat applications. |
| `effect/cli/*` | 185 in 11 modules | `Command.run` brings the parts that are needed: help, completions and errors. |
| `effect/cluster/*` | 349 in 40 modules | Distributed systems. |
| `effect/Cron` | 15 | Schedules. |
| `effect/crypto/*` | 174 in 11 modules | Encryption, signatures and passwords. |
| `effect/devtools/*` | 25 in 2 modules | `DevTools.layer` brings the parts that are needed. |
| `effect/encoding/*` | 91 in 10 modules | Other formats. |
| `effect/eventlog/*` | 202 in 15 modules | Event sourcing. |
| `effect/ExecutionPlan` | 12 | Falls back between providers. |
| `effect/graphql/*` | 73 in 7 modules | GraphQL servers and clients. It has no parser for `.graphql` files. |
| `effect/HashRing` | 9 | Spreads load over servers. |
| `effect/http-api/*` | 272 in 14 modules | Web services. |
| `effect/http/*` | 382 in 27 modules | Web services. |
| `effect/jose/*` | 78 in 6 modules | Tokens. |
| `effect/net/*` | 249 in 6 modules | Networking. |
| `effect/persistence/*` | 77 in 5 modules | Queues, limits and Redis. |
| `effect/protobuf/*` | 16 in 3 modules | The wire format. |
| `effect/reactivity/*` | 112 in 7 modules | User interfaces. |
| `effect/rpc/*` | 38 in 4 modules | `RpcServer` and `RpcClient` bring the parts that are needed. |
| `effect/Scheduler` | 5 | The runtime's own. |
| `effect/schema/*` | 51 in 2 modules | Database models. |
| `effect/socket/*` | 22 in 1 module | Networking. |
| `effect/sql/*` | 92 in 9 modules | Databases. |
| `effect/Terminal` | 7 | A mapper has none: stdin and stdout belong to TypeScript. |
| `effect/testing/*` | 7 in 1 module | Tests of command-line programs. |
| `effect/ui/*` | 1062 in 106 modules | The playground needs no more of it. |
| `effect/workflow/*` | 74 in 8 modules | Durable workflows. |
