// Supabase egress tasarrufu: imzalı URL'ler önbellekten yeniden kullanılır (tarayıcı önbelleği
// işe yarasın), medya listede otomatik indirilmez (görsel butonla, ses/video preload="none").
// Güvenlik: önbellek giriş yapan kullanıcıya bağlıdır; başka kullanıcıya asla sızmaz.
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from "vitest";
import { loadApp } from "../helpers/loadApp.js";
import { teacherApp, studentApp, baseSeed, TEACHER, STUDENT_USER } from "../helpers/fixtures.js";

const KEY = "gelisim_takip_imzali_url_v2";
const signedCalls = a => a.fake.state.calls.filter(c => c.op === "createSignedUrl");

function jwtUrl(path, expSec) {
  const b64 = o => Buffer.from(JSON.stringify(o)).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `https://x.supabase.co/storage/v1/object/sign/b/${path}?token=${b64({ alg: "HS256" })}.${b64({ url: path, exp: expSec })}.sig`;
}

describe("signed URL cache (unit)", () => {
  let app;
  beforeAll(async () => { app = await loadApp({ seed: baseSeed() }); });
  afterAll(() => app.close());
  beforeEach(() => {
    app.call("clearSignedUrlCache");
    app.call("bindSignedUrlCacheToUser", "u1");
    app.fake.state.calls.length = 0;
  });

  it("asks the server once per file and reuses the same URL afterwards", async () => {
    const a = await app.call("resolveAccessibleFileUrl", "s/stu-ali/foto.jpg");
    const b = await app.call("resolveAccessibleFileUrl", "/s/stu-ali/foto.jpg");
    expect(a).toBe("https://fake.storage/signed/s/stu-ali/foto.jpg");
    expect(b).toBe(a);
    expect(signedCalls(app).length).toBe(1);
  });

  it("is not used at all before a user is bound (not logged in)", async () => {
    app.call("clearSignedUrlCache");
    await app.call("resolveAccessibleFileUrl", "s/stu-ali/foto.jpg");
    await app.call("resolveAccessibleFileUrl", "s/stu-ali/foto.jpg");
    expect(signedCalls(app).length).toBe(2);
    app.call("saveSignedUrlCache");
    expect(app.window.localStorage.getItem(KEY)).toBe(null);
  });

  it("writes to localStorage once per batch, not once per file", async () => {
    const ls = app.window.localStorage;
    const proto = app.window.Storage.prototype;
    const orig = proto.setItem;
    let writes = 0;
    proto.setItem = function (k, v) { if (k === KEY) writes++; return orig.call(this, k, v); };
    try {
      for (let i = 0; i < 20; i++) await app.call("resolveAccessibleFileUrl", `s/stu-ali/f${i}.jpg`);
      expect(writes).toBe(0);
      app.call("saveSignedUrlCache");
      expect(writes).toBe(1);
      expect(Object.keys(JSON.parse(ls.getItem(KEY)).items).length).toBe(20);
    } finally {
      proto.setItem = orig;
    }
  });

  it("uses the token's real expiry (JWT exp) and drops entries that are about to expire", async () => {
    const nowSec = Math.floor(app.window.Date.now() / 1000);
    expect(app.call("signedUrlExpiryMs", jwtUrl("a.jpg", nowSec + 600))).toBe((nowSec + 600) * 1000);
    expect(app.call("signedUrlExpiryMs", "https://fake.storage/signed/a.jpg")).toBe(null);

    const db = app.g("db");
    const orig = db.storage.from;
    db.storage.from = () => ({ createSignedUrl: async p => { app.fake.state.calls.push({ op: "createSignedUrl", path: p }); return { data: { signedUrl: jwtUrl(p, nowSec + 600) }, error: null }; } });
    try {
      await app.call("resolveAccessibleFileUrl", "s/stu-ali/kisa.jpg");
      await app.call("resolveAccessibleFileUrl", "s/stu-ali/kisa.jpg");
    } finally {
      db.storage.from = orig;
    }
    // 10 dakika kalan URL yeniden kullanılmaz
    expect(signedCalls(app).length).toBe(2);
  });

  it("ignores entries whose expiry is further away than possible (clock moved back)", () => {
    const now = app.window.Date.now();
    expect(app.call("isSignedUrlEntryUsable", { url: "x", exp: now + 20 * 3600e3 }, now)).toBe(true);
    expect(app.call("isSignedUrlEntryUsable", { url: "x", exp: now + 60 * 3600e3 }, now)).toBe(false);
    expect(app.call("isSignedUrlEntryUsable", { url: "x", exp: now + 30 * 60e3 }, now)).toBe(false);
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

  it("binding another user clears the previous user's cache", async () => {
    await app.call("resolveAccessibleFileUrl", "s/stu-ali/foto.jpg");
    app.call("saveSignedUrlCache");
    app.call("bindSignedUrlCacheToUser", "u2");
    expect(app.window.localStorage.getItem(KEY)).toBe(null);
    app.fake.state.calls.length = 0;
    await app.call("resolveAccessibleFileUrl", "s/stu-ali/foto.jpg");
    expect(signedCalls(app).length).toBe(1);
  });
});

describe("signed URL cache (login flows)", () => {
  let app;
  afterEach(() => { app?.close(); app = null; });

  it("persists across page loads for the same user (saved session)", async () => {
    app = await teacherApp();
    await app.call("resolveAccessibleFileUrl", "s/stu-ali/ses.m4a");
    app.call("saveSignedUrlCache");
    const stored = JSON.parse(app.window.localStorage.getItem(KEY));
    expect(stored.owner).toBe(TEACHER.id);
    app.close();

    app = await loadApp({
      seed: { ...baseSeed(), session: { access_token: "t", user: { id: TEACHER.id, email: TEACHER.email } } },
      localStorage: { [KEY]: stored }
    });
    await app.flush();
    app.fake.state.calls.length = 0;
    expect(await app.call("resolveAccessibleFileUrl", "s/stu-ali/ses.m4a")).toBe("https://fake.storage/signed/s/stu-ali/ses.m4a");
    expect(signedCalls(app)).toEqual([]);
  });

  it("another user logging in on the same device never gets the previous user's URLs", async () => {
    const other = { owner: TEACHER.id, items: { "s/stu-ali/gizli.jpg": { url: "https://onceki-kullanici/url", exp: Date.UTC(2026, 10, 25, 20) } } };
    app = await studentApp({ localStorage: { [KEY]: other } });
    expect(app.window.localStorage.getItem(KEY)).toBe(null);
    expect(await app.call("resolveAccessibleFileUrl", "s/stu-ali/gizli.jpg")).toBe("https://fake.storage/signed/s/stu-ali/gizli.jpg");
    expect(app.g("signedUrlCacheOwner")).toBe(STUDENT_USER.id);
  });

  it("is cleared on logout", async () => {
    app = await teacherApp();
    await app.call("resolveAccessibleFileUrl", "s/stu-ali/foto.jpg");
    app.call("saveSignedUrlCache");
    expect(app.window.localStorage.getItem(KEY)).not.toBe(null);
    await app.call("logout");
    expect(app.window.localStorage.getItem(KEY)).toBe(null);
    expect(app.g("signedUrlCacheOwner")).toBe(null);
  });

  it("is cleared when the session ends outside logout() (other tab, failed token refresh)", async () => {
    app = await teacherApp();
    await app.call("resolveAccessibleFileUrl", "s/stu-ali/foto.jpg");
    app.call("saveSignedUrlCache");
    await app.g("db").auth.signOut(); // logout() olmadan: auth olayı tetiklenir
    expect(app.window.localStorage.getItem(KEY)).toBe(null);
    app.fake.state.calls.length = 0;
    await app.call("resolveAccessibleFileUrl", "s/stu-ali/foto.jpg");
    expect(signedCalls(app).length).toBe(1);
  });
});

describe("media is not downloaded until the user asks", () => {
  let app;
  beforeAll(async () => { app = await loadApp({ seed: baseSeed() }); });
  afterAll(() => app.close());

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

  it("audio and video players do not preload; video shows an inline 'tap to play' poster", async () => {
    const html = await app.call("renderAttachmentsHTML", null, [
      { path: "x/a.m4a", name: "a.m4a", type: "audio/mp4" },
      { path: "x/v.mp4", name: "v.mp4", type: "video/mp4" }
    ]);
    expect(html).toContain('<audio controls preload="none"');
    expect(html).toContain('<video controls preload="none"');
    expect(html).not.toContain('preload="metadata"');
    const box = app.window.document.createElement("div");
    box.innerHTML = html;
    expect(box.querySelector("video").getAttribute("poster")).toMatch(/^data:image\/svg\+xml,/);
  });
});
