import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import fs from "node:fs";
import { openDb } from "../db/schema.js";
import { createApp } from "./routes.js";
import { config } from "../config.js";

if (!fs.existsSync(config.dbPath)) {
  console.error(`No index at ${config.dbPath}. Run "npm run index" first.`);
  process.exit(1);
}

const db = openDb(config.dbPath);
const app = createApp(db);

// Serve built web assets when present.
app.use("/*", serveStatic({ root: "./dist/web" }));
app.get("/*", serveStatic({ path: "./dist/web/index.html" }));

const port = Number(process.env.PORT ?? 8787);
serve({ fetch: app.fetch, port });
console.log(`Study Companion running at http://localhost:${port}`);
