/**
 * Generated TypeScript that remembers where it came from.
 */
import * as Cause from "effect/Cause"
import type { Diagnostic } from "./Diagnostic.ts"
import * as Features from "./Features.ts"
import type { Directive, MappedOutput, Mapping } from "./Protocol.ts"
import type { SourceFile } from "./SourceFile.ts"
import * as Span from "./Span.ts"

/**
 * No piece has half a character, such as one left by cutting a string. TypeScript cannot read them, and accepts no
 * position between two halves. The replacement is as long as what it replaces.
 */
type Piece =
  | { readonly _tag: "Text"; readonly text: string }
  | {
    readonly _tag: "Mapped"
    readonly kind: Mapping["kind"]
    /** `undefined` copies the original. */
    readonly text: string | undefined
    readonly span: Span.Span
    readonly features: Features.Features
  }
  | { readonly _tag: "Fragment"; readonly fragment: Fragment }
  | { readonly _tag: "RegionStart" }
  | { readonly _tag: "RegionEnd"; readonly unused: Diagnostic | undefined }

/**
 * What can be written inside a {@link make} template.
 *
 * A string or number becomes generated text. A span copies that part of the original file, character by character. It is
 * the only kind of mapping TypeScript writes edits through, so rename and quick fixes work there and nowhere else.
 */
export type Input = Code | Span.Span | Fragment | string | number | ReadonlyArray<Input>

/**
 * An import or another fragment made with `effect/Codegen`. Code that has one needs {@link Code.inModule}.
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

const plain = (text: string): Piece => ({ _tag: "Text", text: text.toWellFormed() })

const mapped = (kind: Mapping["kind"], text: string | undefined, { end, start }: Span.Span): Piece => ({
  _tag: "Mapped",
  kind,
  text: text?.toWellFormed(),
  span: Span.make(start, end),
  features: Features.all
})

/**
 * A fragment of generated code.
 *
 * It is immutable. Offsets are worked out when it is rendered, so fragments can be nested, reordered and reused, and the
 * mistakes TypeScript rejects (overlapping, unordered or mismatched mappings) cannot be written down.
 */
export class Code {
  /** @internal */
  readonly pieces: ReadonlyArray<Piece>

  /** @internal */
  constructor(pieces: ReadonlyArray<Piece>) {
    this.pieces = pieces
  }

  /** Limits every mapping inside to a set of editor features. A mapping limited twice keeps what both allow. */
  withFeatures(features: Features.Features): Code {
    return new Code(this.pieces.map((piece) =>
      piece._tag === "Mapped"
        ? { ...piece, features: Features.intersection(piece.features, features) }
        : piece
    ))
  }

  /** Hides type errors, like `// @ts-ignore` for a region of any size. */
  ignoreErrors(): Code {
    return this.#hideErrors(undefined)
  }

  /**
   * Hides type errors, and reports `unused` when there are none, like `// @ts-expect-error`. Its span is the directive
   * the user wrote.
   */
  expectErrors(unused: Diagnostic): Code {
    return this.#hideErrors(unused)
  }

  #hideErrors(unused: Diagnostic | undefined): Code {
    if (this.pieces.some((piece) => piece._tag === "RegionStart")) {
      throw new Cause.IllegalArgumentError("Code that ignores or expects errors cannot be nested")
    }
    return new Code([{ _tag: "RegionStart" }, ...this.pieces, { _tag: "RegionEnd", unused }])
  }

  /**
   * Adds the imports and declarations of an `effect/Codegen` module in front.
   *
   * `Codegen` picks names that do not clash. Tell the module which names the user chose, and an import that would hide
   * one is renamed:
   *
   * ```ts
   * const Config = Codegen.importNamed("effect", "Config")
   *
   * Code.make`export const ${key} = ${Config}.Int("PORT")`.inModule(new Codegen.Module(["PORT"]))
   * ```
   *
   * A module can also declare Effect schemas, with `addSchemas`. Create a new one for every file.
   */
  inModule(module: Module): Code {
    // Fragments are rendered together, because only then do they agree on names.
    const fragments = this.pieces.flatMap((piece) => piece._tag === "Fragment" ? [piece.fragment] : [])
    const { body, declarations, imports, roots } = module.finalize(fragments)
    const texts = roots.values()
    return new Code([
      ...[...imports, ...declarations.flatMap((_) => _.fragments)].map((line) => plain(`${line}\n`)),
      ...this.pieces.map((piece) => piece._tag === "Fragment" ? plain(texts.next().value!) : piece),
      ...body.map((part) => plain(`\n${part}`))
    ])
  }

  /** Computes every offset. Throws when a span is not part of the file, which is a bug in the mapper. */
  render(file: SourceFile): Omit<MappedOutput, "extension"> {
    let text = ""
    let regionStart = 0
    const mappings: Array<Mapping> = []
    const diagnosticDirectives: Array<Directive> = []
    for (const piece of this.pieces) {
      const start = text.length
      switch (piece._tag) {
        case "Text":
          text += piece.text
          break
        case "Mapped": {
          const { features, kind, span } = piece
          const inside = file.clamp(span)
          if (inside.start !== span.start || inside.end !== span.end) {
            throw new Cause.IllegalArgumentError(
              `The span [${span.start}, ${span.end}) is not inside ${file.path}, or cuts a character in half`
            )
          }
          text += piece.text ?? file.slice(span)
          addMapping(mappings, { kind, generated: Span.make(start, text.length), original: span, features })
          break
        }
        case "Fragment":
          throw new Cause.IllegalArgumentError("Code from effect/Codegen needs inModule around it")
        case "RegionStart":
          regionStart = start
          break
        case "RegionEnd":
          diagnosticDirectives.push({ generated: Span.make(regionStart, start), unused: piece.unused })
          break
      }
    }
    return { text, mappings, diagnosticDirectives }
  }

  /** Inside a plain template string, code would lose its mappings, or become "[object Object]". */
  toString(): never {
    throw new Cause.IllegalArgumentError("Code cannot be converted to a string. Use it inside a Code.make template.")
  }
}

const isEmptyCopy = ({ kind, original }: Mapping) => kind === "verbatim" && original.start === original.end

const addMapping = (mappings: Array<Mapping>, next: Mapping) => {
  const previous = mappings.at(-1)
  const follows = previous !== undefined && previous.generated.end === next.generated.start &&
    previous.original.end === next.original.start
  if (follows) {
    // An empty copy next to another mapping says nothing new, and TypeScript finds the empty one first when both start
    // together, so an alias after it would lose its name. An empty copy on its own is kept: it is where completion goes
    // in an expression that has not been written yet.
    if (isEmptyCopy(next)) return
    if (isEmptyCopy(previous)) mappings.pop()
    else if (previous.kind === "verbatim" && next.kind === "verbatim" && previous.features === next.features) {
      // Neighbouring copies are one mapping, so an editor selection can cross the seam.
      mappings.pop()
      mappings.push({
        ...next,
        generated: Span.make(previous.generated.start, next.generated.end),
        original: Span.make(previous.original.start, next.original.end)
      })
      return
    }
  }
  mappings.push(next)
}

const toPieces = (input: Input): ReadonlyArray<Piece> => {
  if (typeof input === "string" || typeof input === "number") return [plain(String(input))]
  if (input instanceof Code) return input.pieces
  if (Span.isSpan(input)) return [mapped("verbatim", undefined, input)]
  return "_tag" in input ? [{ _tag: "Fragment", fragment: input }] : input.flatMap(toPieces)
}

/**
 * Builds code from a template.
 *
 * ```ts
 * const code = Code.make`export const ${Code.alias("userId", key)} = ${value}\n`
 * ```
 */
export const make = (strings: TemplateStringsArray, ...values: ReadonlyArray<Input>): Code =>
  new Code(strings.flatMap((text, index) => [plain(text), ...toPieces(values[index] ?? "")]))

/** Puts a separator between pieces of code. */
export const join = (inputs: ReadonlyArray<Input>, separator: Input): Code =>
  new Code(inputs.flatMap((input, index) => [...toPieces(index === 0 ? "" : separator), ...toPieces(input)]))

/**
 * Generated text that stands for part of the original file as a whole.
 *
 * An error inside it is reported on the entire span. Pass `Span.at(offset)` to tie code to a place instead.
 */
export const atom = (text: string, span: Span.Span): Code => new Code([mapped("atom", text, span)])

/**
 * A generated name for something the original file calls by another name.
 *
 * TypeScript puts the original name in its messages: `Cannot find name 'user-id'`, not `Cannot find name 'userId'`.
 */
export const alias = (name: string, span: Span.Span): Code => new Code([mapped("alias", name, span)])
