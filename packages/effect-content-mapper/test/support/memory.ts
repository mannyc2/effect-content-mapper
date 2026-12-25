import { Effect, FileSystem, Layer, Path } from "effect"

/** A file system that only exists in memory. Relative paths start from the current folder, as on a real one. */
export const layer = (contents: { [path: string]: string }) =>
  Layer.effect(
    FileSystem.FileSystem,
    Effect.gen(function*() {
      const { resolve } = yield* Path.Path
      const files = new Map<string, Uint8Array>()
      for (const [path, text] of Object.entries(contents)) files.set(resolve(path), new TextEncoder().encode(text))
      const missing = FileSystem.makeNoop({})
      const readFile = (path: string) => {
        const content = files.get(resolve(path))
        return content === undefined ? missing.readFile(path) : Effect.succeed(content as Uint8Array<ArrayBuffer>)
      }
      return FileSystem.make({
        ...missing,
        readFile,
        access: (path) => Effect.asVoid(readFile(path)),
        stat: (path) => Effect.as(readFile(path), { type: "File" } as FileSystem.File.Info),
        writeFile: (path, content) => Effect.sync(() => void files.set(resolve(path), content))
      })
    })
  ).pipe(Layer.provideMerge(Path.layer))
