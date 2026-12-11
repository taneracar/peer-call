import { defineConfig, devices } from "@playwright/test";

// Chromium's fake capture devices give a moving test pattern and a beep, so a
// real RTCPeerConnection carries real (synthetic) media between two pages.
const media = {
  launchOptions: { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] },
  permissions: ["camera", "microphone"],
};

export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  timeout: 45_000,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: { baseURL: "http://localhost:5212", trace: "retain-on-failure" },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], ...media } },
    { name: "mobile", use: { ...devices["Pixel 7"], ...media } },
  ],
  // PEER_CALL_PROD=1 runs against the production server (server/main.ts serving dist/),
  // so the standalone signaling path is tested too, not only the Vite plugin.
  webServer: process.env.PEER_CALL_PROD
    ? { command: "node server/main.ts", env: { PORT: "5212" }, port: 5212, reuseExistingServer: false }
    : { command: "npx vite --port 5212 --strictPort", port: 5212, reuseExistingServer: !process.env.CI },
});
