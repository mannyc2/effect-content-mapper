import * as ContentMapperPlugin from "effect-content-mapper/ContentMapperPlugin"
import { Env, EnvLive } from "env-content-mapper"
import { defineConfig } from "rolldown"

export default defineConfig({
  input: "src/main.ts",
  output: { dir: "dist" },
  platform: "node",
  external: [/^effect/],
  plugins: [ContentMapperPlugin.make(Env, EnvLive, { options: { secrets: ["API_KEY"] } })]
})
