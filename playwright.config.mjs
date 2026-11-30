import { defineConfig, devices } from "@playwright/test";

const PORT = 4173;

export default defineConfig({
  testDir: "e2e",
  timeout: 30_000,
  fullyParallel: true,
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: `http://localhost:${PORT}`,
    // The app registers service-worker.js; block it so every test starts from the network.
    serviceWorkers: "block",
    timezoneId: "Europe/Berlin",
    locale: "tr-TR",
    trace: "retain-on-failure"
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] }, testIgnore: /mobile\.spec/ },
    // Mobile layouts (Chromium only, so no WebKit install is needed).
    { name: "mobile-iphone", use: { ...devices["iPhone 13"], browserName: "chromium" }, testMatch: /mobile\.spec/ },
    { name: "mobile-small", use: { ...devices["Galaxy S9+"], viewport: { width: 360, height: 740 }, browserName: "chromium" }, testMatch: /mobile\.spec/ }
  ],
  webServer: {
    // static server already used by `npm start`; no live-reload in tests
    command: `npx servor . index.html ${PORT}`,
    url: `http://localhost:${PORT}/index.html`,
    reuseExistingServer: !process.env.CI,
    timeout: 30_000
  }
});
