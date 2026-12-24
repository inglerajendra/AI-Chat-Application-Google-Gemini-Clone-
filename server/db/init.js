import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadEnvFile } from "../env.js";
import { closePool, getPool, mapDatabaseError } from "./pool.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const schemaPath = path.join(__dirname, "schema.sql");

async function initDatabase() {
  loadEnvFile();
  const schemaSql = fs.readFileSync(schemaPath, "utf8");
  const pool = getPool(process.env);
  await pool.query(schemaSql);
  console.log("PostgreSQL schema initialized successfully (conversations, messages).");
}

initDatabase()
  .catch((err) => {
    const mapped = mapDatabaseError(err);
    console.error(`Database initialization failed: ${mapped.message}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closePool().catch(() => {});
  });
