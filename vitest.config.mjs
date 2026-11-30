import { defineConfig } from "vitest/config";

// Fixed timezone so date helpers (toLocaleDateString, week bounds) are deterministic.
process.env.TZ = "Europe/Berlin";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.js"],
    environment: "node",
    testTimeout: 20000,
    hookTimeout: 20000
  }
});
