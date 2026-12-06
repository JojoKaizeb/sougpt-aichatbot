import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "tests/browser",
  workers: 1,
  use: {
    baseURL: "http://localhost:5173",
    launchOptions: { executablePath: process.env.CHROME_PATH },
  },
  webServer: [
    {
      command:
        "node_modules/.bin/vite preview apps/web --port 5173 --strictPort",
      url: "http://localhost:5173",
    },
    {
      command:
        "node_modules/.bin/vite preview apps/artifact-runtime --port 5174 --strictPort",
      url: "http://localhost:5174",
    },
  ],
});
