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

describe("app icon", () => {
  it("saveEmojiAppIcon stores emoji, updates header badge + favicon", () => {
    app.set("customIconEmoji", "📚");
    app.call("saveEmojiAppIcon");
    expect(JSON.parse(app.window.localStorage.getItem("gelisim_takip_custom_icon_v1"))).toEqual({ type: "emoji", emoji: "📚" });
    expect(app.text("headerAppIconBadge")).toBe("📚");
    expect(app.byId("dynamicFavicon").href).toContain(encodeURIComponent("📚"));
    expect(app.text("iconChangeMsg")).toBe('✅ Uygulama simgesi "📚" olarak güncellendi.');
  });

  it("resetAppIconToDefault removes the stored icon and shows 🚀", () => {
    app.window.localStorage.setItem("gelisim_takip_custom_icon_v1", JSON.stringify({ type: "emoji", emoji: "📚" }));
    app.call("resetAppIconToDefault");
    expect(app.window.localStorage.getItem("gelisim_takip_custom_icon_v1")).toBe(null);
    expect(app.text("headerAppIconBadge")).toBe("🚀");
  });

  it("applySavedAppIcon renders an image icon", () => {
    app.window.localStorage.setItem("gelisim_takip_custom_icon_v1", JSON.stringify({ type: "image", src: "data:image/png;base64,AAA" }));
    app.call("applySavedAppIcon");
    expect(app.byId("headerAppIconBadge").querySelector("img").getAttribute("src")).toBe("data:image/png;base64,AAA");
    expect(app.byId("dynamicFavicon").href).toBe("data:image/png;base64,AAA");
  });

  it("handleCustomIconFileUpload rejects files > 2MB", () => {
    const big = { size: 3 * 1024 * 1024 };
    app.call("handleCustomIconFileUpload", { files: [big] });
    expect(app.text("toastBanner")).toBe("⚠️ Lütfen 2 MB'den küçük bir simge görseli seçin.");
  });

  it("handleCustomIconFileUpload stores a small image as data URL", async () => {
    const file = new app.window.File(["png"], "icon.png", { type: "image/png" });
    app.call("handleCustomIconFileUpload", { files: [file] });
    await app.flush();
    const saved = JSON.parse(app.window.localStorage.getItem("gelisim_takip_custom_icon_v1"));
    expect(saved.type).toBe("image");
    expect(saved.src).toMatch(/^data:image\/png;base64,/);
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
