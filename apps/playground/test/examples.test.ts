/**
 * What the examples make of their files. `examples/env-mapper` and `examples/page-mapper` have tests of their own.
 */
import { describe, expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { ContentMapperClient } from "effect-content-mapper"
import { examples } from "../src/examples/index.ts"
import { Messages, MessagesLive } from "../src/examples/messages.ts"
import { Queries, QueriesLive } from "../src/examples/queries.ts"
import { runProject } from "../src/runProject.ts"

it.effect.each(examples)("$title works in the page as it is", ({ project }) =>
  Effect.gen(function*() {
    const { files, problems } = yield* runProject(project)
    expect(problems).toStrictEqual([])
    expect(files).toHaveLength(1)
  }))

describe("messages", () => {
  const transform = Effect.fnUntraced(function*(text: string) {
    const project = yield* ContentMapperClient.open(Messages, MessagesLive)
    return yield* project.transform(text)
  })

  it.effect("become functions of their placeholders", () =>
    Effect.gen(function*() {
      const { annotated } = yield* transform("greeting = Hello {name}!")
      expect(annotated).toBe(`export declare const greeting: (name: string) => string
                     ^^^^^^^^ 0:0 greeting
                                ^^^^ 0:18 name
`)
    }))

  it.effect("can say the type of a placeholder", () =>
    Effect.gen(function*() {
      const { text } = yield* transform("unread = {name} has {count: number} messages")
      expect(text).toBe("export declare const unread: (name: string, count: number) => string\n")
    }))

  it.effect("can have no placeholder", () =>
    Effect.gen(function*() {
      const { text } = yield* transform("goodbye = See you\n\nthanks = Thank you")
      expect(text).toBe("export declare const goodbye: () => string\nexport declare const thanks: () => string\n")
    }))
})

describe("queries", () => {
  const transform = Effect.fnUntraced(function*(text: string) {
    const project = yield* ContentMapperClient.open(Queries, QueriesLive, {
      options: { tables: { users: { user_id: "number", name: "string" } } }
    })
    return yield* project.transform(text)
  })

  it.effect("become functions that return rows, with names as in TypeScript", () =>
    Effect.gen(function*() {
      const { annotated } = yield* transform("-- name: findUser\nselect user_id, name from users where user_id = :id;")
      expect(annotated).toBe(`export declare const findUser: (values: {
                     ^^^^^^^^ 0:9 findUser
  id: number
  ^^ 1:49 id
}) => Promise<ReadonlyArray<{
  userId: number
  ^^^^^^ 1:7 user_id (alias)
  name: string
  ^^^^ 1:16 name
}>>

`)
    }))

  it.effect("report columns that are not in the table", () =>
    Effect.gen(function*() {
      const { diagnostics } = yield* transform("-- name: ages\nselect age from users where size = :size;")
      expect(diagnostics).toMatchObject([
        { message: "There is no column age in users", span: { start: 21, end: 24 } },
        { message: "There is no column size in users", span: { start: 42, end: 46 } }
      ])
    }))
})
