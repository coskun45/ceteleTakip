import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { loadApp, ANA_OGRETMEN_ID } from "../helpers/loadApp.js";

let app;
beforeAll(async () => { app = await loadApp(); });
afterAll(() => app.close());
beforeEach(() => app.window.localStorage.clear());

describe("isTeacherAccount", () => {
  it.each([
    ["teacher", "u1", true],
    ["admin", "u1", true],
    [null, ANA_OGRETMEN_ID, true],
    ["student", ANA_OGRETMEN_ID, true],
    ["student", "u1", false],
    [null, "u1", false],
    ["Teacher", "u1", false] // role is lower-cased by getUserRoleFromDB before reaching here
  ])("role=%s user=%s → %s", (role, uid, expected) => {
    expect(app.call("isTeacherAccount", role, uid)).toBe(expected);
  });
});

describe("attendance helpers", () => {
  it("normalizeAttendanceMap returns {} for non-objects", () => {
    expect(app.call("normalizeAttendanceMap", null)).toEqual({});
    expect(app.call("normalizeAttendanceMap", "x")).toEqual({});
    expect(app.call("normalizeAttendanceMap", { s1: "Katıldı" })).toEqual({ s1: "Katıldı" });
  });

  it.each([
    [undefined, "status-done", "✓ Katıldı"],
    ["Katıldı", "status-done", "✓ Katıldı"],
    ["Geç Geldi", "status-todo", "🕒 Geç Geldi"],
    ["İzinli", "status-pending", "📄 İzinli"],
    ["Katılmadı", "status-absent", "✕ Katılmadı"],
    ["bilinmeyen", "status-absent", "✕ Katılmadı"]
  ])("attendanceBadgeHTML(%s)", (status, cls, label) => {
    const html = app.call("attendanceBadgeHTML", status);
    expect(html).toContain(cls);
    expect(html).toContain(label);
  });

  it("local lesson sessions round-trip", () => {
    expect(app.call("readLocalLessonSessions")).toEqual([]);
    app.call("writeLocalLessonSessions", [{ id: "l1" }]);
    expect(app.call("readLocalLessonSessions")).toEqual([{ id: "l1" }]);
  });
});

describe("monthly archive storage", () => {
  it("round-trips and tolerates corruption", () => {
    expect(app.call("readMonthlyArchive")).toEqual({});
    app.call("writeMonthlyArchive", { "2026-11": { rows: [] } });
    expect(app.call("readMonthlyArchive")).toEqual({ "2026-11": { rows: [] } });
    app.window.localStorage.setItem("gelisim_takip_aylik_arsiv_v1", "nope");
    expect(app.call("readMonthlyArchive")).toEqual({});
  });
});

describe("app icon (central, per-version URLs)", () => {
  const custom = { icon_version: 3, icon_paths: { "512": "icons/k1/icon-512.png", "192": "icons/k1/icon-192.png", "180": "icons/k1/icon-180.png", "32": "icons/k1/icon-32.png", maskable512: "icons/k1/icon-maskable-512.png" } };

  it("default: PNG favicon + PNG apple-touch-icon (iOS does not accept SVG) and 🚀 badge", () => {
    app.call("applyAppIconToPage", null);
    expect(app.byId("dynamicFavicon").getAttribute("href")).toBe("icon-32.png");
    expect(app.byId("dynamicFavicon").type).toBe("image/png");
    expect(app.byId("dynamicAppleIcon").getAttribute("href")).toBe("apple-touch-icon.png");
    expect(app.text("headerAppIconBadge")).toBe("🚀");
  });

  it("custom icon: favicon, apple-touch-icon and header logo use versioned public URLs", () => {
    app.call("applyAppIconToPage", custom);
    expect(app.byId("dynamicFavicon").href).toBe("https://fake.storage/public/icons/k1/icon-32.png?v=3");
    expect(app.byId("dynamicAppleIcon").href).toBe("https://fake.storage/public/icons/k1/icon-180.png?v=3");
    expect(app.byId("headerAppIconBadge").querySelector("img").getAttribute("src")).toBe("https://fake.storage/public/icons/k1/icon-192.png?v=3");
  });

  it("applySavedAppIcon uses the cached central icon and drops the old per-device setting", () => {
    app.window.localStorage.setItem("gelisim_takip_custom_icon_v1", JSON.stringify({ type: "emoji", emoji: "📚" }));
    app.window.localStorage.setItem("gelisim_takip_app_icon_v2", JSON.stringify(custom));
    app.call("applySavedAppIcon");
    expect(app.window.localStorage.getItem("gelisim_takip_custom_icon_v1")).toBe(null);
    expect(app.byId("dynamicAppleIcon").href).toContain("icon-180.png?v=3");
  });

  it("computeAppIconLayout: cover + zoom + pan, maskable stays inside Android's circular safe zone", () => {
    // 1000x500 görsel, 100 px kare: yüksekliğe göre ölçeklenir (cover), yatayda ortalanır
    expect(app.call("computeAppIconLayout", 1000, 500, 100, {})).toEqual({ inset: 0, area: 100, x: -50, y: 0, w: 200, h: 100 });
    // sağa sürükleme görselin sol kenarını, sola sürükleme sağ kenarını gösterir
    expect(app.call("computeAppIconLayout", 1000, 500, 100, { offX: 1 }).x).toBe(0);
    expect(app.call("computeAppIconLayout", 1000, 500, 100, { offX: -1 }).x).toBe(-100);
    // yakınlaştırma 2x
    expect(app.call("computeAppIconLayout", 500, 500, 100, { zoom: 2 })).toMatchObject({ w: 200, h: 200, x: -50, y: -50 });
    // maskable: çapı %80 olan güvenli dairenin içindeki kare (~%22 kenar boşluğu); daha büyük boşluk korunur
    expect(app.call("computeAppIconLayout", 500, 500, 100, { maskable: true })).toMatchObject({ inset: 22, area: 56 });
    expect(app.call("computeAppIconLayout", 500, 500, 100, { maskable: true, padding: 30 })).toMatchObject({ inset: 30, area: 40 });
    // içerik karesinin köşesi güvenli dairenin (yarıçap 40) içinde
    const L = app.call("computeAppIconLayout", 500, 500, 100, { maskable: true });
    expect(Math.hypot(L.inset - 50, L.inset - 50)).toBeLessThanOrEqual(40);
  });

  it("rejects unsupported or oversized source images with a clear message", async () => {
    await app.call("loadAppIconSource", { files: [new app.window.File(["x"], "a.pdf", { type: "application/pdf" })], value: "" });
    expect(app.text("appIconError")).toContain("PNG, JPG veya WEBP");
    const big = new app.window.File(["x"], "a.png", { type: "image/png" });
    Object.defineProperty(big, "size", { value: 11 * 1024 * 1024 });
    await app.call("loadAppIconSource", { files: [big], value: "" });
    expect(app.text("appIconError")).toContain("En fazla 10 MB");
  });
});

describe("notifications UI", () => {
  it("updateNotificationPermissionUI reflects permission state", () => {
    const N = app.window.Notification;
    N.permission = "granted";
    app.call("updateNotificationPermissionUI");
    expect(app.text("pushPermissionStatus")).toContain("AÇIK");
    N.permission = "denied";
    app.call("updateNotificationPermissionUI");
    expect(app.text("pushPermissionStatus")).toContain("engellenmiş");
    N.permission = "default";
    app.call("updateNotificationPermissionUI");
    expect(app.text("pushPermissionStatus")).toContain("henüz verilmedi");
  });

  it("setHeaderNotificationCount shows count and color", () => {
    app.call("setHeaderNotificationCount", 3);
    expect(app.text("headerNotifCount")).toBe("3");
    expect(app.byId("headerNotifCount").style.background).toBe("rgb(239, 68, 68)");
    app.call("setHeaderNotificationCount", -5);
    expect(app.text("headerNotifCount")).toBe("0");
  });

  it("triggerDeviceNotification shows toast and native notification when granted", () => {
    app.window.Notification.permission = "granted";
    // no service worker in jsdom → falls back to new Notification
    app.call("triggerDeviceNotification", "Başlık", "Gövde");
    expect(app.text("toastBanner")).toBe("🔔 Başlık: Gövde");
    expect(app.log.notifications.at(-1)).toEqual({ title: "Başlık", options: { body: "Gövde" } });
  });

  it("openNotificationCenter without login shows hint toast", () => {
    app.call("openNotificationCenter");
    expect(app.text("toastBanner")).toBe("🔔 Giriş yaptığında gelen bildirim sayısı ve detayları burada görünür.");
  });
});

describe("showToast", () => {
  it("shows then hides after 2.8s", async () => {
    app.call("showToast", "Merhaba");
    const el = app.byId("toastBanner");
    expect(el.textContent).toBe("Merhaba");
    expect(el.classList.contains("show")).toBe(true);
    await new Promise(r => setTimeout(r, 2900));
    expect(el.classList.contains("show")).toBe(false);
  });
});
