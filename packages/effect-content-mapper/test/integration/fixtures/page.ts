/**
 * The mapper in `examples/page-mapper`, as TypeScript starts it.
 */
import { fileURLToPath } from "node:url"
import { Page } from "../../../../../examples/page-mapper/src/mapper.ts"

const server = fileURLToPath(new URL("../../../../../examples/page-mapper/src/server.ts", import.meta.url))

export const page = (options?: typeof Page.options.Encoded) =>
  ({ mapper: Page, options, exec: ["node", server] }) as const
