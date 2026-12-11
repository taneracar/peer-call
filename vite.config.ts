import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import type { Server } from "node:http";
import { defineConfig, type Plugin } from "vitest/config";
import { attachSignaling } from "./server/signal.ts";

// Runs the signaling socket inside the Vite dev/preview server, so one command starts everything.
function signaling(): Plugin {
  return {
    name: "peer-call-signaling",
    configureServer(server) {
      if (server.httpServer) attachSignaling(server.httpServer as Server);
    },
    configurePreviewServer(server) {
      attachSignaling(server.httpServer as Server);
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), signaling()],
  server: { port: 5212, strictPort: true },
  preview: { port: 5212, strictPort: true },
  test: {
    environment: "jsdom",
    include: ["src/**/*.test.{ts,tsx}", "server/**/*.test.ts", "shared/**/*.test.ts"],
    setupFiles: ["src/test/setup.ts"],
  },
});
