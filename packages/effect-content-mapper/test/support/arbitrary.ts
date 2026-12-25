/** Random files, and random code made from them. */
import { Arbitrary, Schema } from "effect"
import { Code, Diagnostic, Features, SourceFile, Span, VirtualFile } from "effect-content-mapper"

/** Every line ending, and the first or last character of every width. */
export const file = Arbitrary.map(
  Arbitrary.schema(Schema.Array(Schema.Literals([
    "a",
    "\u0080",
    "\u0800",
    "\uffff",
    "\u{10000}",
    "\n",
    "\r\n",
    "\r"
  ]))),
  (parts) => new SourceFile.SourceFile({ path: "/file.txt", text: parts.join("") })
)

const Place = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 12 }))

/** Describes a piece of code for {@link build}. */
export const Piece = Schema.Struct({
  kind: Schema.Literals(["text", "verbatim", "atom", "alias"]),
  text: Schema.String,
  start: Place,
  length: Place,
  features: Schema.Literals([Features.all, Features.navigation]),
  errors: Schema.Literals(["report", "ignore", "expect"])
})

/** Makes a piece of code, and says what has to become of it. */
export const build = (
  file: SourceFile.SourceFile,
  { errors, features, kind, length, start, text }: typeof Piece.Type
) => {
  const from = start % (file.text.length + 1)
  const span = file.clamp(Span.make(from, from + length))
  const unused = errors === "expect" ? new Diagnostic.Diagnostic({ message: text, span }) : undefined
  const code = Code.make`${kind === "text" ? text : kind === "verbatim" ? span : Code[kind](text, span)}`
    .withFeatures(features)
  return {
    kind,
    span,
    features,
    errors,
    unused,
    text: kind === "verbatim" ? file.slice(span) : text.toWellFormed(),
    code: errors === "report" ? code : unused === undefined ? code.ignoreErrors() : code.expectErrors(unused)
  }
}

/** Uses pieces for everything a transform can return. */
export const assemble = (file: SourceFile.SourceFile, pieces: ReadonlyArray<typeof Piece.Type>) => {
  const built = pieces.map((piece) => build(file, piece))
  const code = Code.join(built.map((_) => _.code), "")
  return VirtualFile.make(".tsx", code)
    .withDiagnostics(built.flatMap((_) => _.unused ?? []))
    .withSupplemental([VirtualFile.make(".cts", code)])
}

/** A file, and pieces of code for it. */
export const pieces = Arbitrary.all({ file, pieces: Arbitrary.schema(Schema.Array(Piece)) })
