import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { createApp } from "./server/app.js";

function apiServerPlugin(env) {
  const mergedEnv = {
    ...env,
    ...process.env,
  };
  const apiApp = createApp({ env: mergedEnv, serveStatic: false });

  const attachMiddleware = (server) => {
    server.middlewares.use((req, res, next) => {
      const url = req.url || "";
      if (url === "/api" || url.startsWith("/api/") || url.startsWith("/api?")) {
        return apiApp(req, res, next);
      }
      return next();
    });
  };

  return {
    name: "express-api-server",
    configureServer: attachMiddleware,
    configurePreviewServer: attachMiddleware,
  };
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  // Load server-only env vars without exposing them to client bundles.
  const env = loadEnv(mode, process.cwd(), "");

  return {
    plugins: [react(), apiServerPlugin(env)],
  };
});
