/**
 * Generated TypeScript that remembers where it came from.
 *
 * Code is an immutable value. Build it from templates with {@link make}, then nest, reorder and reuse it. Offsets are
 * worked out when it is rendered, so the mistakes TypeScript rejects, such as overlapping or unordered mappings, cannot
 * be written down.
 *
 * **Example** (Renaming something for TypeScript, but not in its errors)
 *
 * ```ts import.meta.vitest
 * import { Code, Mapping, SourceFile } from "effect-content-mapper"
 * import { Result } from "effect"
 *
 * const file = new SourceFile.SourceFile({ path: "/a.txt", text: "user-id: 42" })
 * const code = Code.make`const ${Code.alias("userId", { start: 0, end: 7 })} = ${{ start: 9, end: 11 }}`
 *
 * const lines = Mapping.annotate(Result.getOrThrow(Code.render(code, file)), file).split("\n")
 * lines // => ["const userId = 42", "      ^^^^^^ 0:0 user-id (alias)", "               ^^ 0:9 42"]
 * ```
 */
import * as Array from "effect/Array"
import * as Cause from "effect/Cause"
import * as Data from "effect/Data"
import { dual } from "effect/Function"
import * as Option from "effect/Option"
import * as Pipeable from "effect/Pipeable"
import * as Predicate from "effect/Predicate"
import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import * as String from "effect/String"
import type { Diagnostic } from "./Diagnostic.ts"
import * as Features from "./Features.ts"
import type { HiddenErrors, Kind, MappedCode, Mapping } from "./Mapping.ts"
import type { SourceFile } from "./SourceFile.ts"
import * as Span from "./Span.ts"

type Piece = Data.TaggedEnum<{
  /** Code the mapper made up. */
  Text: { readonly text: string }
  /** Code for a part of the original file. Without a text of its own, it is a copy. */
  Mapped: {
    readonly kind: Kind
    readonly text: string | undefined
    readonly span: Span.Span
    readonly features: Features.Features
  }
  /** Code from `effect/Codegen` that {@link inModule} has not written yet. */
  Fragment: { readonly fragment: Fragment }
  /** Code whose type errors are hidden. There is no other such code inside. */
  ErrorsHidden: { readonly code: Code; readonly unused: Diagnostic | undefined }
}>
const Piece = Data.taggedEnum<Piece>()

/** Generated code, made with {@link make} and piped through the functions of this module. */
export class Code extends Pipeable.Class {
  /** @internal */
  readonly pieces: ReadonlyArray<Piece>

  /** @internal */
  constructor(pieces: ReadonlyArray<Piece>) {
    super()
    this.pieces = pieces
  }

  /** Inside a plain template string, code would lose its mappings, or become "[object Object]". */
  override toString(): never {
    // oxlint-disable-next-line effect/noThrowStatement -- JavaScript calls this without asking for a result
    throw new Cause.IllegalArgumentError("Code cannot be converted to a string. Use it inside a Code.make template.")
  }
}

/**
 * What can be written inside a template.
 *
 * A string or number becomes generated text. A span copies that part of the original file, character by character. It is
 * the only kind of mapping TypeScript writes edits through, so rename and quick fixes work there and nowhere else.
 */
export type Input = Code | Span.Span | Fragment | string | number | ReadonlyArray<Input>

/**
 * An import or another fragment made with `effect/Codegen`. Code that has one needs {@link inModule}.
 *
 * `Codegen` is experimental. This and {@link Module} describe the little of it that is needed by shape, so a change there
 * cannot break mappers that do not use it.
 */
export interface Fragment {
  readonly _tag: "Binding" | "Parts" | "Deferred"
  readonly toString: () => never
}

/** A `Module` of `effect/Codegen`. */
export interface Module {
  // A method, whose parameters TypeScript compares both ways: the real one knows more about its fragments.
  finalize(fragments?: ReadonlyArray<Fragment | string>): {
    readonly imports: ReadonlyArray<string>
    readonly declarations: ReadonlyArray<{ readonly fragments: ReadonlyArray<string> }>
    readonly roots: ReadonlyArray<string>
    readonly body: ReadonlyArray<string>
  }
}

/**
 * Text without half characters, such as one left by cutting a string. TypeScript cannot read them, and accepts no
 * position between two halves. The replacement is as long as what it replaces.
 */
const plain = (text: string): Piece => Piece.Text({ text: String.toWellFormed(text) })

const mapped = (kind: Kind, text: string | undefined, { end, start }: Span.Span): Piece =>
  Piece.Mapped({
    kind,
    text: text === undefined ? undefined : String.toWellFormed(text),
    // Not the span that was given, which may be a node of a parser and hold on to its whole tree.
    span: Span.make(start, end),
    features: Features.all
  })

const toPieces = (input: Input): ReadonlyArray<Piece> => {
  if (Predicate.isString(input) || Predicate.isNumber(input)) return [plain(`${input}`)]
  if (input instanceof Code) return input.pieces
  if (Span.isSpan(input)) return [mapped("verbatim", undefined, input)]
  return "_tag" in input ? [Piece.Fragment({ fragment: input })] : Array.flatMap(input, toPieces)
}

/**
 * Builds code from a template.
 *
 * ```ts
 * const code = Code.make`export const ${Code.alias("userId", key)} = ${value}\n`
 * ```
 */
export const make = (strings: TemplateStringsArray, ...values: ReadonlyArray<Input>): Code =>
  new Code(Array.flatMap(strings, (text, index) => [plain(text), ...toPieces(values[index] ?? [])]))

/** Puts a separator between pieces of code. */
export const join: {
  (separator: Input): (self: ReadonlyArray<Input>) => Code
  (self: ReadonlyArray<Input>, separator: Input): Code
} = dual(
  2,
  (self: ReadonlyArray<Input>, separator: Input): Code =>
    new Code(Array.flatMap(self, (input, index) => [...toPieces(index === 0 ? [] : separator), ...toPieces(input)]))
)

/**
 * Generated text that stands for part of the original file as a whole.
 *
 * An error inside it is reported on the entire span. Pass `Span.at(offset)` to tie code to a place instead.
 */
export const atom = (text: string, span: Span.Span): Code => new Code([mapped("atom", text, span)])

/**
 * A generated name for something the original file calls by another name.
 *
 * TypeScript puts the original name in its messages: `Cannot find name 'user-id'`, not `Cannot find name 'userId'`. If
 * both names are the same, this is a copy.
 */
export const alias = (name: string, span: Span.Span): Code => new Code([mapped("alias", name, span)])

/** Changes every piece, including those whose errors are hidden. */
const mapPieces = (self: Code, f: (piece: Piece) => Piece): Code =>
  new Code(Array.map(self.pieces, (piece) =>
    Piece.$is("ErrorsHidden")(piece)
      ? Piece.ErrorsHidden({ ...piece, code: mapPieces(piece.code, f) })
      : f(piece)))

/** The pieces as if no errors were hidden. */
const visible = (self: Code): ReadonlyArray<Piece> =>
  Array.flatMap(self.pieces, (piece) => Piece.$is("ErrorsHidden")(piece) ? piece.code.pieces : [piece])

/** Limits every mapping inside to a set of editor features. A mapping limited twice keeps what both allow. */
export const withFeatures: {
  (features: Features.Features): (self: Code) => Code
  (self: Code, features: Features.Features): Code
} = dual(2, (self: Code, features: Features.Features): Code =>
  mapPieces(self, (piece) =>
    Piece.$is("Mapped")(piece)
      ? Piece.Mapped({ ...piece, features: Features.intersection(piece.features, features) })
      : piece))

const hideErrors = (self: Code, unused: Diagnostic | undefined): Code =>
  // TypeScript refuses hidden errors inside hidden errors, so the outer limit replaces those within.
  new Code([Piece.ErrorsHidden({ code: new Code(visible(self)), unused })])

/** Hides type errors, like `// @ts-ignore` for a region of any size. */
export const ignoreErrors = (self: Code): Code => hideErrors(self, undefined)

/**
 * Hides type errors, and reports `unused` when there are none, like `// @ts-expect-error`. Its span is the directive the
 * user wrote.
 */
export const expectErrors: {
  (unused: Diagnostic): (self: Code) => Code
  (self: Code, unused: Diagnostic): Code
} = dual(2, (self: Code, unused: Diagnostic): Code => hideErrors(self, unused))

/**
 * Writes the fragments of an `effect/Codegen` module, and adds its imports and declarations in front.
 *
 * `Codegen` picks names that do not clash. Tell the module which names the user chose, and an import that would hide one
 * is renamed. A module can also declare Effect schemas, with `addSchemas`. Create a new one for every file.
 *
 * **Example** (Importing something that the file also uses as a name)
 *
 * ```ts import.meta.vitest
 * import { Codegen, Result } from "effect"
 * import { Code, SourceFile } from "effect-content-mapper"
 *
 * const file = new SourceFile.SourceFile({ path: "/app.env", text: "Config=1" })
 * const Config = Codegen.importNamed("effect", "Config")
 * const code = Code.make`export const ${{ start: 0, end: 6 }} = ${Config}.Int("Config")`.pipe(
 *   Code.inModule(new Codegen.Module(["Config"]))
 * )
 *
 * const { text } = Result.getOrThrow(Code.render(code, file))
 * text.split("\n") // => ['import { Config as Config1 } from "effect"', 'export const Config = Config1.Int("Config")']
 * ```
 */
export const inModule: {
  (module: Module): (self: Code) => Code
  (self: Code, module: Module): Code
} = dual(2, (self: Code, module: Module): Code => {
  // Fragments are written together, because only then do they agree on names.
  const fragments = Array.map(Array.filter(visible(self), Piece.$is("Fragment")), (piece) => piece.fragment)
  const { body, declarations, imports, roots } = module.finalize(fragments)
  const texts = new Map(Array.zip(fragments, roots))
  const written = mapPieces(self, (piece) =>
    Piece.$is("Fragment")(piece)
      ? plain(Option.getOrThrow(Option.fromUndefinedOr(texts.get(piece.fragment))))
      : piece)
  return new Code([
    ...Array.map([...imports, ...Array.flatMap(declarations, (_) => _.fragments)], (line) => plain(`${line}\n`)),
    ...written.pieces,
    ...Array.map(body, (part) => plain(`\n${part}`))
  ])
})

/** A mistake in a mapper that shows when its code is rendered. The server reports it like a crash. */
export class RenderError extends Schema.TaggedError<RenderError, { readonly brand: unique symbol }>()("RenderError", {
  message: Schema.String
}) {}

/** Works out where every piece of code is. */
export const render: {
  (file: SourceFile): (self: Code) => Result.Result<MappedCode, RenderError>
  (self: Code, file: SourceFile): Result.Result<MappedCode, RenderError>
} = dual(2, (self: Code, file: SourceFile): Result.Result<MappedCode, RenderError> => {
  const mistake = Array.findFirst(visible(self), (piece) => findMistake(piece, file))
  if (Option.isSome(mistake)) return Result.fail(new RenderError({ message: mistake.value }))
  const draft: Draft = { text: "", mappings: [], hiddenErrors: [] }
  write(draft, self, file)
  return Result.succeed(draft)
})

/** What keeps a piece from being rendered, if anything. */
const findMistake = (piece: Piece, file: SourceFile): Option.Option<string> => {
  if (Piece.$is("Fragment")(piece)) return Option.some("Code from effect/Codegen needs Code.inModule around it")
  if (!Piece.$is("Mapped")(piece)) return Option.none()
  const { end, start } = piece.span
  const inside = file.clamp(piece.span)
  return inside.start === start && inside.end === end
    ? Option.none()
    : Option.some(`The span [${start}, ${end}) is not inside ${file.path}, or cuts a character in half`)
}

interface Draft {
  text: string
  readonly mappings: Array<Mapping>
  readonly hiddenErrors: Array<HiddenErrors>
}

/** Adds code to what is written already. */
const write = (draft: Draft, { pieces }: Code, file: SourceFile): void => {
  for (const piece of pieces) {
    const start = draft.text.length
    if (Piece.$is("Text")(piece)) draft.text += piece.text
    else if (Piece.$is("Mapped")(piece)) {
      const { features, span } = piece
      const original = file.slice(span)
      const text = piece.text ?? original
      draft.text += text
      addMapping(draft.mappings, {
        kind: piece.kind === "alias" && text === original ? "verbatim" : piece.kind,
        generated: Span.make(start, draft.text.length),
        original: span,
        features
      })
    } else if (Piece.$is("ErrorsHidden")(piece)) {
      write(draft, piece.code, file)
      draft.hiddenErrors.push({ generated: Span.make(start, draft.text.length), unused: piece.unused })
    }
  }
}

const addMapping = (mappings: Array<Mapping>, next: Mapping) => {
  const joined = Option.flatMap(Array.last(mappings), (previous) => merge(previous, next))
  if (Option.isSome(joined)) mappings.splice(-1, 1, joined.value)
  else mappings.push(next)
}

const isEmptyCopy = ({ kind, original }: Mapping) => kind === "verbatim" && Span.length(original) === 0

/** Makes one mapping of two that touch on both sides, if it says all that they say. */
const merge = (previous: Mapping, next: Mapping): Option.Option<Mapping> => {
  const touch = previous.generated.end === next.generated.start && previous.original.end === next.original.start
  if (!touch) return Option.none()
  // An empty copy next to another mapping says nothing new, and TypeScript finds the empty one first when both start
  // together, so an alias after it would lose its name. An empty copy on its own is kept: it is where completion goes in
  // an expression that has not been written yet.
  if (isEmptyCopy(next)) return Option.some(previous)
  if (isEmptyCopy(previous)) return Option.some(next)
  // An editor selection can cross the seam between neighbouring copies if they are one mapping.
  return previous.kind === "verbatim" && next.kind === "verbatim" && previous.features === next.features
    ? Option.some({
      ...next,
      generated: Span.make(previous.generated.start, next.generated.end),
      original: Span.make(previous.original.start, next.original.end)
    })
    : Option.none()
}
