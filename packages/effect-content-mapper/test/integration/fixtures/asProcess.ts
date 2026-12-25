/**
 * The mappers next to this file, as TypeScript starts them.
 */
import type * as ContentMapper from "effect-content-mapper/ContentMapper"
import { fileURLToPath } from "node:url"

const urlOf = (file: string) => new URL(file, import.meta.url).href

/** What `ContentMapperTest.project` needs to know about a mapper. */
export const asProcess = <M extends ContentMapper.Any>(
  { mapper }: { readonly mapper: M },
  options?: M["options"]["Encoded"]
) => ({ mapper, options, exec: ["node", fileURLToPath(urlOf("serve.ts")), urlOf(`${mapper.name}.ts`)] as const })
