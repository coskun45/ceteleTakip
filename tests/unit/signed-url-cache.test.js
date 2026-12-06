// Supabase egress tasarrufu: imzalı URL'ler önbellekten yeniden kullanılır (tarayıcı önbelleği
// işe yarasın), medya listede otomatik indirilmez (görsel butonla, ses/video preload="none").
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { loadApp } from "../helpers/loadApp.js";
import { baseSeed } from "../helpers/fixtures.js";

const KEY = "gelisim_takip_imzali_url_v1";
let app;
const signedCalls = a => a.fake.state.calls.filter(c => c.op === "createSignedUrl");

beforeAll(async () => { app = await loadApp({ seed: baseSeed() }); });
afterAll(() => app.close());
beforeEach(() => {
  app.call("clearSignedUrlCache");
  app.fake.state.calls.length = 0;
});

describe("signed URL cache", () => {
  it("asks the server once per file and reuses the same URL afterwards", async () => {
    const a = await app.call("resolveAccessibleFileUrl", "s/stu-ali/foto.jpg");
    const b = await app.call("resolveAccessibleFileUrl", "/s/stu-ali/foto.jpg");
    expect(a).toBe("https://fake.storage/signed/s/stu-ali/foto.jpg");
    expect(b).toBe(a);
    expect(signedCalls(app).length).toBe(1);
  });

  it("persists across page loads", async () => {
    await app.call("resolveAccessibleFileUrl", "s/stu-ali/ses.m4a");
    const stored = JSON.parse(app.window.localStorage.getItem(KEY));
    const app2 = await loadApp({ seed: baseSeed(), localStorage: { [KEY]: stored } });
    try {
      app2.fake.state.calls.length = 0;
      expect(await app2.call("resolveAccessibleFileUrl", "s/stu-ali/ses.m4a")).toBe("https://fake.storage/signed/s/stu-ali/ses.m4a");
      expect(signedCalls(app2)).toEqual([]);
    } finally {
      app2.close();
    }
  });

  it("does not reuse a URL that is about to expire", async () => {
    const now = app.window.Date.now();
    const app2 = await loadApp({
      seed: baseSeed(),
      localStorage: { [KEY]: { "s/stu-ali/eski.jpg": { url: "https://eski/url", exp: now + 30 * 60 * 1000 } } }
    });
    try {
      app2.fake.state.calls.length = 0;
      expect(await app2.call("resolveAccessibleFileUrl", "s/stu-ali/eski.jpg")).toBe("https://fake.storage/signed/s/stu-ali/eski.jpg");
      expect(signedCalls(app2).length).toBe(1);
    } finally {
      app2.close();
    }
  });

  it("does not cache failures", async () => {
    const db = app.g("db");
    const orig = db.storage.from;
    db.storage.from = () => ({ createSignedUrl: async () => ({ data: null, error: { message: "Object not found" } }) });
    try {
      expect(await app.call("resolveAccessibleFileUrl", "s/stu-ali/yok.pdf")).toBe(null);
    } finally {
      db.storage.from = orig;
    }
    expect(await app.call("resolveAccessibleFileUrl", "s/stu-ali/yok.pdf")).toBe("https://fake.storage/signed/s/stu-ali/yok.pdf");
  });

  it("is cleared on logout", async () => {
    await app.call("resolveAccessibleFileUrl", "s/stu-ali/foto.jpg");
    expect(app.window.localStorage.getItem(KEY)).not.toBe(null);
    await app.call("logout");
    expect(app.window.localStorage.getItem(KEY)).toBe(null);
    app.fake.state.calls.length = 0;
    await app.call("resolveAccessibleFileUrl", "s/stu-ali/foto.jpg");
    expect(signedCalls(app).length).toBe(1);
  });
});

describe("media is not downloaded until the user asks", () => {
  it("images render as a button and appear on click", async () => {
    const html = await app.call("renderAttachmentsHTML", { path: "x/foto.jpg", name: "foto.jpg", type: "image/jpeg" });
    const box = app.window.document.createElement("div");
    box.innerHTML = html;
    app.window.document.body.appendChild(box);
    expect(box.querySelector("img")).toBe(null);
    box.querySelector("button.media-lazy-img-btn").click();
    expect(box.querySelector("img.attachment-preview-img").getAttribute("src")).toBe("https://fake.storage/signed/x/foto.jpg");
    box.remove();
  });

  it("audio and video players do not preload", async () => {
    const html = await app.call("renderAttachmentsHTML", null, [
      { path: "x/a.m4a", name: "a.m4a", type: "audio/mp4" },
      { path: "x/v.mp4", name: "v.mp4", type: "video/mp4" }
    ]);
    expect(html).toContain('<audio controls preload="none"');
    expect(html).toContain('<video controls preload="none"');
    expect(html).not.toContain('preload="metadata"');
  });
});
