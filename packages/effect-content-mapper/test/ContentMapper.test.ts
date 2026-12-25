/**
 * What a definition says about a mapper, without running it.
 */
import { describe, expect, it } from "@effect/vitest"
import * as ContentMapper from "effect-content-mapper/ContentMapper"
import * as Schema from "effect/Schema"

describe("make", () => {
  it("gives each mapper services of its own, so that one program can run several", () => {
    const first = ContentMapper.make("first", { extensions: [".first"] })
    const second = ContentMapper.make("second", { extensions: [".second"] })
    expect(first.Project.key).not.toBe(second.Project.key)
    expect(first.Handler.key).not.toBe(second.Handler.key)
  })
})

describe("manifest", () => {
  it("has a default for everything that the definition leaves out", () => {
    const Env = ContentMapper.make("env", { extensions: [".env"] })
    expect(ContentMapper.manifest(Env, ["node", "server.js"])).toStrictEqual({
      exec: ["node", "server.js"],
      extensions: [".env"],
      compilerOptions: [],
      dynamicConfig: false,
      outputExtensions: {}
    })
  })

  it("repeats what the definition says", () => {
    const Component = ContentMapper.make("component", {
      extensions: [".gts", ".gjs"],
      compilerOptions: ["jsx", "strict"],
      dynamicConfig: true,
      outputExtensions: { ".gts": ".js" }
    })
    expect(ContentMapper.manifest(Component, ["./server"])).toStrictEqual({
      exec: ["./server"],
      extensions: [".gts", ".gjs"],
      compilerOptions: ["jsx", "strict"],
      dynamicConfig: true,
      outputExtensions: { ".gts": ".js" }
    })
  })
})

describe("tsconfigJsonSchema", () => {
  it("describes the options of the entries for one package", () => {
    const Env = ContentMapper.make("env", {
      extensions: [".env"],
      options: Schema.Struct({ prefix: Schema.String, secrets: Schema.optionalKey(Schema.Array(Schema.String)) })
    })
    expect(ContentMapper.tsconfigJsonSchema(Env, "@acme/env")).toStrictEqual({
      $schema: "http://json-schema.org/draft-07/schema#",
      definitions: {},
      properties: {
        contentMappers: {
          items: {
            if: { required: ["package"], properties: { package: { const: "@acme/env" } } },
            // oxlint-disable-next-line unicorn/no-thenable -- a keyword of JSON Schema
            then: {
              properties: {
                options: {
                  type: "object",
                  properties: { prefix: { type: "string" }, secrets: { type: "array", items: { type: "string" } } },
                  required: ["prefix"],
                  additionalProperties: false
                }
              }
            }
          }
        }
      }
    })
  })

  it("puts schemas that have a name aside", () => {
    const Names = Schema.Array(Schema.String).annotate({ identifier: "Names" })
    const Env = ContentMapper.make("env", { extensions: [".env"], options: Schema.Struct({ secrets: Names }) })
    expect(ContentMapper.tsconfigJsonSchema(Env, "env")["definitions"]).toStrictEqual({
      Names: { type: "array", items: { type: "string" } }
    })
  })
})
