import fs from "node:fs";
import path from "node:path";
import express from "express";
import { getRootDir } from "./env.js";
import { isDatabaseConfigured } from "./db/pool.js";
import { handleGeminiChat } from "./geminiHandler.js";
import { createConversationsRouter } from "./routes/conversations.js";

export function createApp({
  env = process.env,
  serveStatic = false,
  conversationRepository,
} = {}) {
  const app = express();
  app.disable("x-powered-by");

  // Preserve Gemini multimodal handler's own streaming body parser & 25 MB limit
  app.all("/api/chat", (req, res) => {
    handleGeminiChat(req, res, env);
  });

  // Parse JSON strictly for conversation REST APIs
  app.use(
    "/api/conversations",
    express.json({ limit: "2mb" }),
    createConversationsRouter({ env, repository: conversationRepository })
  );

  app.get("/api/health", (_req, res) => {
    res.status(200).json({
      status: "ok",
      databaseConfigured: isDatabaseConfigured(env),
      geminiConfigured: Boolean((env.GEMINI_API_KEY || "").trim()),
    });
  });

  // Handle unknown /api routes cleanly
  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "API endpoint not found." });
  });

  // JSON body parse & unexpected error handler
  app.use((err, req, res, next) => {
    if (err?.type === "entity.too.large") {
      return res.status(413).json({ error: "Request body is too large." });
    }
    if (err instanceof SyntaxError && err?.status === 400 && "body" in err) {
      return res.status(400).json({ error: "Invalid JSON request body." });
    }
    if (req.path.startsWith("/api/")) {
      console.error("[server] Unexpected API error:", err?.message || err);
      return res.status(500).json({ error: "Internal server error." });
    }
    return next(err);
  });

  if (serveStatic) {
    const distDir = path.join(getRootDir(), "dist");
    app.use(express.static(distDir));
    app.use((req, res, next) => {
      if (req.method !== "GET" && req.method !== "HEAD") {
        return next();
      }
      const indexPath = path.join(distDir, "index.html");
      if (!fs.existsSync(indexPath)) {
        return res
          .status(404)
          .type("text/plain")
          .send("Build output not found. Run npm run build first.");
      }
      return res.sendFile(indexPath);
    });
  }

  return app;
}
