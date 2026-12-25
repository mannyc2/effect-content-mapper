/**
 * Mappers to start from. The page shows the source of their modules.
 */
import env from "../../../../examples/env-mapper/src/mapper.ts?raw"
import page from "../../../../examples/page-mapper/src/mapper.ts?raw"
import type { Project } from "../Project.ts"
import messages from "./messages.ts?raw"
import queries from "./queries.ts?raw"

export interface Example {
  /** What the address of the page ends with. */
  readonly id: string
  readonly title: string
  readonly project: Project
}

export const examples: readonly [Example, ...Array<Example>] = [
  {
    id: "env",
    title: "Settings in .env",
    project: {
      mapper: env,
      fileName: "app.env",
      text: `# The port the server listens on
PORT=3000
DATABASE_URL=postgres://localhost/app
VERBOSE=false
API_KEY=change-me
`,
      options: `{
  "secrets": ["API_KEY"]
}`
    }
  },
  {
    id: "queries",
    title: "SQL queries",
    project: {
      mapper: queries,
      fileName: "users.sql",
      text: `-- name: findUser
select user_id, user_name
from users
where user_id = :id;

-- name: findOrders
select order_id, total
from orders
where user_id = :user and total = :total;
`,
      options: `{
  "tables": {
    "users": { "user_id": "number", "user_name": "string" },
    "orders": { "order_id": "number", "user_id": "number", "total": "number" }
  }
}`
    }
  },
  {
    id: "messages",
    title: "Messages",
    project: {
      mapper: messages,
      fileName: "en.messages",
      text: `greeting = Hello {name}!
unread = {name}, you have {count: number} new messages
goodbye = See you soon
`,
      options: ""
    }
  },
  {
    id: "page",
    title: "A template language",
    project: {
      mapper: page,
      fileName: "home.page",
      text: `<script>
  export const title = "Home"
  const userName = "Ada"
</script>

<h1>{{ title }}</h1>
<p>Hello {{ user-name }}!</p>
<p>{{! user-name.age }}</p>
<p>{{? title.length }}</p>
`,
      options: ""
    }
  }
]
