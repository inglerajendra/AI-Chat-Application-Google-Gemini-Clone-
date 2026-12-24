import pg from "pg";

const { Pool } = pg;

let poolInstance = null;
let poolSignature = "";

function readDbConfig(env = process.env) {
  const connectionString = (env.DATABASE_URL || "").trim();
  const sslEnabled = String(env.PGSSL || "").trim().toLowerCase() === "true";
  const ssl = sslEnabled ? { rejectUnauthorized: false } : undefined;

  if (connectionString) {
    return {
      signature: `url:${connectionString}:${sslEnabled}`,
      config: {
        connectionString,
        ssl,
        max: 10,
        idleTimeoutMillis: 30000,
        connectionTimeoutMillis: 5000,
      },
    };
  }

  const host = (env.PGHOST || "").trim();
  const database = (env.PGDATABASE || "").trim();
  const user = (env.PGUSER || "").trim();
  const password = env.PGPASSWORD || "";
  const port = Number(env.PGPORT) || 5432;

  if (host && database && user) {
    return {
      signature: `parts:${host}:${port}:${database}:${user}:${sslEnabled}`,
      config: {
        host,
        port,
        database,
        user,
        password,
        ssl,
        max: 10,
        idleTimeoutMillis: 30000,
        connectionTimeoutMillis: 5000,
      },
    };
  }

  return null;
}

export function isDatabaseConfigured(env = process.env) {
  return Boolean(readDbConfig(env));
}

export function getPool(env = process.env) {
  const resolved = readDbConfig(env);
  if (!resolved) {
    const err = new Error(
      "PostgreSQL is not configured. Set DATABASE_URL (or PGHOST, PGDATABASE, PGUSER, PGPASSWORD) in your .env file and run npm run db:init."
    );
    err.statusCode = 503;
    err.code = "DB_NOT_CONFIGURED";
    throw err;
  }

  if (!poolInstance || poolSignature !== resolved.signature) {
    if (poolInstance) {
      poolInstance.end().catch(() => {});
    }
    poolInstance = new Pool(resolved.config);
    poolSignature = resolved.signature;
    poolInstance.on("error", (err) => {
      console.error("[postgres] Unexpected idle client error:", err?.code || err?.message);
    });
  }

  return poolInstance;
}

export async function closePool() {
  if (poolInstance) {
    const toClose = poolInstance;
    poolInstance = null;
    poolSignature = "";
    await toClose.end();
  }
}

export function mapDatabaseError(err) {
  if (err?.code === "DB_NOT_CONFIGURED") {
    return { status: 503, message: err.message };
  }
  if (err?.code === "ECONNREFUSED") {
    return {
      status: 503,
      message:
        "Could not connect to PostgreSQL. Make sure the PostgreSQL server is running and check your .env settings.",
    };
  }
  if (err?.code === "28P01") {
    return {
      status: 503,
      message:
        "PostgreSQL authentication failed. Verify the username and password in your .env file.",
    };
  }
  if (err?.code === "3D000") {
    return {
      status: 503,
      message:
        "The configured PostgreSQL database does not exist. Create it first and then run npm run db:init.",
    };
  }
  if (err?.code === "42P01") {
    return {
      status: 503,
      message:
        "Database tables are missing. Run npm run db:init to initialize the schema.",
    };
  }
  if (err?.code === "22P02") {
    return {
      status: 400,
      message: "Invalid identifier format.",
    };
  }

  return {
    status: err?.statusCode || 500,
    message: "A database error occurred. Please try again.",
  };
}
