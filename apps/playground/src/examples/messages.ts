/**
 * Turns messages with placeholders into functions, which ask for a value for each of them.
 */
import { Array, Effect } from "effect"
import { Code, ContentMapper, type SourceFile, VirtualFile } from "effect-content-mapper"

export const Messages = ContentMapper.make("messages", { extensions: [".messages"] })

export const MessagesLive = Messages.toLayer({
  transform: (file) =>
    Effect.sync(() => {
      const functions = Array.map(
        file.matchAll(/^(?<name>\w+) *= *(?<text>.*)$/m),
        ({ groups: { name, text } }) =>
          name === undefined || text === undefined
            ? ""
            : Code.make`export declare const ${name}: (${parameters(file, text)}) => string\n`
      )
      return VirtualFile.ts`${functions}`
    })
})

/** A placeholder is a string, as in `{name}`, unless it says something else, as in `{count: number}`. */
const parameters = (file: SourceFile.SourceFile, text: SourceFile.Excerpt) =>
  Code.join(
    Array.map(
      file.matchAll(/\{(?<name>\w+)(?:: *(?<type>\w+))?\}/, text),
      ({ groups: { name = "", type = "string" } }) => Code.make`${name}: ${type}`
    ),
    ", "
  )
