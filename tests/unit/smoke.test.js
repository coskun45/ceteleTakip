import { describe, it, expect } from "vitest";
import { loadApp } from "../helpers/loadApp.js";

describe("app bootstrap", () => {
  it("loads index.html, exposes globals, shows login screen", async () => {
    const app = await loadApp();
    expect(typeof app.window.todayISO).toBe("function");
    expect(app.todayISO = app.call("todayISO")).toBe("2026-11-25");
    expect(app.g("aktifOgrenciId")).toBe(null);
    expect(app.visible("login")).toBe(true);
    expect(app.log.errors.map(e => e.message)).toEqual([]);
    app.close();
  });
});
