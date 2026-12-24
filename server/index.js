import { loadEnvFile } from "./env.js";
import { createApp } from "./app.js";
import { closePool } from "./db/pool.js";

loadEnvFile();

const app = createApp({ env: process.env, serveStatic: true });
const port = Number(process.env.PORT) || 3001;

const server = app.listen(port, () => {
  console.log(`Gemini Clone server listening on http://localhost:${port}`);
});

async function shutdown() {
  server.close(async () => {
    await closePool().catch(() => {});
    process.exit(0);
  });
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
