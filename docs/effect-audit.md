# Effect audit

Every module of `effect@4.2.2`, checked against this repo: what the library uses and what for, what it does not and why,
and what is good to know for authors of mappers. Modules share a line if one reason covers all of them. A test compares
the first table with the library's imports.

Effect has nothing for these four, so the library brings its own: JSON-RPC with `Content-Length` framing (Effect's ends
messages with line breaks), generated code that knows where it comes from (`effect/Codegen` makes strings), conversion
between offsets and lines and columns, and the `mappings` of source maps.

## Used by the library

| Module | What for |
| --- | --- |
| `Array`, `Option`, `Predicate`, `Record`, `Result`, `String`, `Struct`, `Number`, `Order` | Data. Lookups return an `Option`, and what can fail without an effect returns a `Result`. |
| `Function`, `Pipeable` | `dual` functions on `Code` and `VirtualFile`, which are values to pipe. |
| `Data` | The pieces of `Code` are a tagged enum, and `SourceFile` and `VirtualFile` are data classes. |
| `Effect`, `Context`, `Layer`, `Scope`, `Exit`, `Fiber`, `Cause` | A mapper is implemented by a layer, and every open project is a scope with services of its own. TypeScript gets its first answer while the mapper's layer is still being built. |
| `Duration`, `LayerRef` | `ContentMapperPlugin` opens its project when it is first needed, and again after its files have changed. |
| `Ref`, `MutableHashMap` | The locale TypeScript asked for, and the projects it has open. |
| `TxReentrantLock` | Closing a project waits for its transforms, which share it. |
| `Tracer` | Keeps the span around the start of a mapper out of all its transforms. |
| `Schema`, `SchemaTransformation`, `SchemaIssue`, `JsonSchema` | The protocol, options, errors and manifests. Transformations turn the protocol's tuples into objects, an issue finds the place in `tsconfig.json` that an error is about, and a JSON Schema gives completion there. |
| `FileSystem`, `Path`, `PlatformError`, `crypto/Digest` | A project layer reads files through a file system that remembers them. A SHA-256 of what they contain identifies the configuration. |
| `rpc/Rpc`, `rpc/RpcGroup`, `rpc/RpcServer`, `rpc/RpcSerialization`, `rpc/RpcTest` | TypeScript's protocol. The server runs requests at the same time, with spans and interruption, and `ContentMapperClient` talks to a mapper in memory. |
| `Stdio`, `Bytes`, `http/MultipartParser/HeadersParser` | The transport: what a server needs from its platform, and the headers in front of every message. |
| `ErrorReporter`, `Metric` | The server turns a crash into a diagnostic, so it has to report it itself. It counts open projects and measures transforms. |
| `Config`, `devtools/DevTools` | `CONTENT_MAPPER_DEVTOOLS` streams the spans and metrics of a mapper that TypeScript started. |
| `cli/Command`, `cli/Argument`, `cli/Flag`, `Console`, `Equal` | `ContentMapperCli`. It compares manifests by value. |
| `Stream`, `process/ChildProcess`, `process/ChildProcessSpawner` | `ContentMapperTest` runs the compiler. |
| `RegExp` | Turns extensions into a bundler's file filter. |
| `encoding/EncodingError` | How `SourceMap.decode` fails, like the codecs of Effect. |

`Code.inModule` takes the modules of `Codegen` without importing it, because it is experimental.

## Used by the rest of the repo

| Module | What for |
| --- | --- |
| `testing/TestClock`, `testing/TestConsole`, `Logger`, `ConfigProvider`, `Deferred`, `Queue`, `Sink` | Tests of time, output and pipes that run in memory. |
| `Arbitrary` | Random files, options and projects, through `it.effect.prop`. |
| `Codegen`, `SchemaRepresentation`, `Request`, `RequestResolver` | Tests that they work inside a mapper: imports without clashes, and transforms that share one batch. |
| `devtools/DevToolsServer`, `socket/SocketServer` | A test receives what `ContentMapperDevTools` sends. |
| `ui`, `ui/html`, `ui/testing`, `ui/html/testing`, `reactivity/AsyncResult` | The playground and its tests. Its editors are mounts, and running a mapper is a query. |
| `rpc/RpcClient`, `Formatter`, `encoding/Base64Url` | The playground runs mappers in a worker, prints what they log, and packs a project into a link. |

## For authors of mappers

These work in a transform or a project layer as they are.

| Module | Good to know |
| --- | --- |
| `Match` | One case for each kind of syntax. |
| `encoding/Ini`, `encoding/Json5`, `encoding/Jsonc`, `encoding/Toml`, `encoding/Xml`, `encoding/Yaml` | They read configuration in a project layer. They keep no positions, so they cannot parse the file that is mapped. |
| `BigDecimal`, `BigInt`, `DateTime`, `Rational` | Literals of the language that is mapped. |
| `ByteSize`, `Glob`, `IgnoreFile`, `PathFilter`, `SchemaGetter` | Options, such as a size limit or a choice of files. |
| `Graph` | Dependencies between declarations. |
| `SchemaAST` | Mappers that generate code from schemas. |
| `Pool`, `Semaphore`, `PartitionedSemaphore`, `ScopedCache`, `ScopedRef`, `Resource`, `Schedule` | What the files of a project share: parsers that do one thing at a time, limits and retries. |
| `persistence/KeyValueStore`, `persistence/Persistable`, `persistence/PersistedCache`, `persistence/Persistence`, `persistence/UserDirectories`, `PrimaryKey` | Parse results that outlive the process. |
| `sql/SqlClient` | A mapper for `.sql` files could read the schema of the database in its project layer. |
| `protobuf/ProtobufDescriptor`, `protobuf/ProtobufDescriptorProto` | A mapper for `.proto` files could map their `SourceCodeInfo`. |
| `Version` | Fingerprint it if the generated code depends on it. |
| `LogLevel`, `observability/*` | Logs go to stderr, which TypeScript hides unless `TS_CONTENT_MAPPER_DEBUG` is set. Export spans often, because TypeScript ends mappers without a warning. |
| `testing/Spy`, `testing/TestSchema` | Tests of mappers that call services, and of options. |
| `Boolean`, `Chunk`, `Combiner`, `Differ`, `Equivalence`, `Filter`, `HashMap`, `HashSet`, `HKT`, `Iterable`, `JsonPatch`, `Latch`, `MutableHashSet`, `MutableList`, `MutableRef`, `Newtype`, `NonEmptyIterable`, `Optic`, `Ordering`, `PubSub`, `Pull`, `Redacted`, `Redactable`, `Reducer`, `SchemaParser`, `Symbol`, `Take`, `Trie`, `Tuple`, `Types`, `UndefinedOr`, `Unify`, `Utils` | General purpose. |

A transform may only depend on the file and on its project, because TypeScript keeps the output. So these do not belong in
one: `Clock`, `Random` and `crypto/SecureRandom`; a model (`ai/*`), which does not give the same answer twice; and state
that transforms share, which depends on their order (`SubscriptionRef`, `SynchronizedRef`, `TxChunk`, `TxDeferred`,
`TxHashMap`, `TxHashSet`, `TxPriorityQueue`, `TxPubSub`, `TxQueue`, `TxRef`, `TxSubscriptionRef`). In a project layer they
are fine.

## Considered, and not used

| Module | Why not |
| --- | --- |
| `Cache` | TypeScript keeps the output of transforms. A second cache could only be out of date. |
| `Hash`, `encoding/Fnv1a` | 32 bits are too few to identify a configuration, and 64 are not worth an argument. |
| `Channel`, `ChannelSchema`, `encoding/Ndjson` | `RpcServer.layerProtocolStdio` connects stdin and stdout, and TypeScript does not end messages with line breaks. |
| `FiberHandle`, `FiberMap`, `FiberSet` | `RpcServer` owns the fibers of requests and interrupts them. |
| `RcMap`, `RcRef`, `LayerMap` | TypeScript says when a project closes, so nothing is counted. |
| `ManagedRuntime` | It builds a layer once. `LayerRef` builds it again after files have changed. |
| `TxSemaphore` | Transforms share a project and closing excludes them, which is a lock for readers and writers. |
| `Brand` | `Schema.brand` keeps `Features` apart from other numbers. |
| `Effectable`, `Inspectable` | A mapper is a plain value whose `Project` is the effect, and `Code` prints as its parts. |
| `JsonPointer`, `StandardSchema` | TypeScript takes the path of an option as an array, which `SchemaIssue` has. |
| `http/Template`, `http/MultipartParser/Search` | Templates make strings, and generated code has to keep its positions. `HeadersParser` finds the end of the headers by itself. |
| `References` | The server moves the console of every library to stderr, and Effect's logs with it. |
| `process/CommandLine` | `exec` in a manifest is a list of arguments already. |
| `rpc/RpcMiddleware` | Spans, logs and metrics come from the server and the handlers. |
| `schema/SchemaAOTCompiler`, `schema/SchemaCompiler`, `schema/SchemaJITCompiler` | A file with 1,000 mappings is encoded in about 1 ms without them. |
| `socket/Socket` | TypeScript talks to mappers over stdin and stdout only. |

These would serve features that do not exist yet: `workers/*` and `rpc/RpcWorker` spread transforms over threads,
`FiberDiagnostics` and `Supervisor` say what a hanging transform waits for, `SemVer` and `SemVerRange` tell users that their
TypeScript is too old, `TextDiff` shows how a change to a mapper changes its output, and `rpc/OpenRpc` describes the protocol
to people without Effect.

## Not related

Nothing in these is about reading files for a compiler: `chat/*`, `cluster/*`, `Cron`, `crypto/*`, `encoding/*`, `eventlog/*`,
`ExecutionPlan`, `graphql/*` (which has no parser), `HashRing`, `http/*`, `http-api/*`, `jose/*`, `net/*`, `persistence/*`,
`protobuf/*`, `reactivity/*`, `schema/*`, `socket/*`, `sql/*`, `Terminal`, `workflow/*`. Of `cli/*`, `devtools/*`, `rpc/*`,
`testing/*` and `ui/*`, of `Runtime` and `Scheduler`, the parts above bring what they need.
