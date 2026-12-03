// Uygulama simgesi: merkezi ayar (yönetici), versiyonlu URL'ler, sekme/ana ekran/logo güncellemesi.
// Gerçek yetki kuralları supabase/tests/reviews_branding_rls.sql içinde test edilir.
import { describe, it, expect, afterEach } from "vitest";
import { teacherApp, studentApp, appErrors, baseSeed, MAIN_TEACHER } from "../helpers/fixtures.js";
import { loadApp } from "../helpers/loadApp.js";

let app;
afterEach(() => {
  if (app) expect(appErrors(app)).toEqual([]);
  app?.close();
  app = null;
});

const PATHS = { "512": "icons/k1/icon-512.png", "192": "icons/k1/icon-192.png", "180": "icons/k1/icon-180.png", "32": "icons/k1/icon-32.png", maskable512: "icons/k1/icon-maskable-512.png" };
const seedWithIcon = (branding) => baseSeed({ tables: { app_branding: [{ id: 1, icon_version: 0, icon_paths: null, ...branding }] } });

// jsdom'da canvas yok: PNG üretimini ve görsel yüklemeyi taklit et.
function fakeEditor(app) {
  app.window.renderAppIconPngs = async () => {
    const out = {};
    for (const o of app.g("APP_ICON_OUTPUTS")) out[o.key] = new app.window.Blob(["png"], { type: "image/png" });
    return out;
  };
  app.setVar("appIconEditor", { img: { width: 600, height: 600 }, zoom: 1, offX: 0, offY: 0, padding: 0, bg: "#16a34a" });
}

describe("app icon is central", () => {
  it("2,6: on load, every user (even before login) gets the central icon in the tab and the header", async () => {
    app = await loadApp({ seed: seedWithIcon({ icon_version: 4, icon_paths: PATHS }) });
    await app.flush();
    expect(app.byId("dynamicFavicon").href).toBe("https://fake.storage/public/icons/k1/icon-32.png?v=4");
    expect(app.byId("dynamicAppleIcon").href).toBe("https://fake.storage/public/icons/k1/icon-180.png?v=4");
    expect(app.byId("headerAppIconBadge").querySelector("img").getAttribute("src")).toContain("icon-192.png?v=4");
    expect(JSON.parse(app.window.localStorage.getItem("gelisim_takip_app_icon_v2")).icon_version).toBe(4);
  });

  it("missing table / network error keeps the default icon (no crash)", async () => {
    app = await loadApp({ seed: baseSeed() });
    await app.flush();
    expect(app.byId("dynamicAppleIcon").getAttribute("href")).toBe("apple-touch-icon.png");
    expect(app.text("headerAppIconBadge")).toBe("🚀");
  });
});

describe("admin: Uygulama Ayarları → Uygulama Simgesi", () => {
  it("is admin-only (hidden from teachers and students)", async () => {
    app = await teacherApp();
    expect(app.$$("[data-tab='uygulamaayar']").every(el => el.style.display === "none" || el.closest("[style*='display: none']"))).toBe(true);
    await app.call("teacherTab", "uygulamaayar");
    await app.flush();
    expect(app.visible("uygulamaAyarBolumu")).toBe(false);
    app.close();
    app = await studentApp();
    expect(app.visible("uygulamaAyarBolumu")).toBe(false);
  });

  it("1,7,9: admin saves a new icon (all sizes uploaded, version bumped, logo/favicon updated) and can reset", async () => {
    app = await teacherApp({ user: MAIN_TEACHER, seed: seedWithIcon({}) });
    await app.call("teacherTab", "uygulamaayar");
    await app.flush();
    expect(app.visible("uygulamaAyarBolumu")).toBe(true);
    expect(app.text("currentAppIconInfo")).toBe("Varsayılan simge");

    fakeEditor(app);
    await app.call("saveAppIcon");
    await app.flush();

    const ups = app.fake.state.calls.filter(c => c.type === "storage" && c.op === "upload");
    expect(ups.every(u => u.bucket === "app-assets")).toBe(true);
    expect(ups.map(u => u.path.split("/").pop())).toEqual(["icon-512.png", "icon-192.png", "icon-180.png", "icon-32.png", "icon-maskable-512.png"]);
    const folder = ups[0].path.split("/").slice(0, 2).join("/");
    expect(ups.every(u => u.path.startsWith(folder + "/"))).toBe(true);

    const row = app.fake.rows("app_branding")[0];
    expect(row.icon_version).toBe(1);
    expect(row.icon_paths["180"]).toBe(folder + "/icon-180.png");
    expect(app.byId("dynamicFavicon").href).toBe(`https://fake.storage/public/${folder}/icon-32.png?v=1`);
    expect(app.byId("dynamicAppleIcon").href).toBe(`https://fake.storage/public/${folder}/icon-180.png?v=1`);
    expect(app.byId("headerAppIconBadge").querySelector("img")).not.toBeNull();
    expect(app.text("currentAppIconInfo")).toContain("Özel simge (sürüm 1");
    expect(app.text("iconChangeMsg")).toContain("Yeni simge kaydedildi");
    // yönetici kendi cihazında "simge değişti" uyarısı görmez
    expect(app.window.localStorage.getItem("gelisim_takip_app_icon_seen_v2")).toBe("1");

    // önceki simge dosyaları sıfırlamadan sonra silinir (public bucket'ta sahipsiz kalmasın)
    const before = Object.keys(app.fake.state.storage).filter(k => k.startsWith("icons/"));
    expect(before).toHaveLength(5);
    await app.call("resetAppIconToDefault");
    await app.flush();
    expect(Object.keys(app.fake.state.storage).filter(k => k.startsWith("icons/"))).toEqual([]);
    expect(app.fake.rows("app_branding")[0]).toMatchObject({ icon_version: 2, icon_paths: null });
    expect(app.byId("dynamicAppleIcon").getAttribute("href")).toBe("apple-touch-icon.png");
    expect(app.text("headerAppIconBadge")).toBe("🚀");
  });

  it("upload failure: clear message, partial uploads removed, setting unchanged", async () => {
    app = await teacherApp({ user: MAIN_TEACHER, seed: seedWithIcon({}) });
    await app.call("teacherTab", "uygulamaayar");
    fakeEditor(app);
    let n = 0;
    const realFrom = app.g("db").storage.from;
    app.g("db").storage.from = bucket => {
      const b = realFrom(bucket);
      const up = b.upload;
      b.upload = (...a) => (++n === 3 ? Promise.resolve({ data: null, error: { message: "Failed to fetch" } }) : up(...a));
      return b;
    };
    await app.call("saveAppIcon");
    expect(app.text("appIconError")).toContain("Simge yüklenemedi: İnternet bağlantısı");
    expect(app.fake.state.storage).toEqual({});
    expect(app.fake.rows("app_branding")[0].icon_version).toBe(0);
  });

  it("a non-admin teacher cannot save even by calling the function", async () => {
    app = await teacherApp({ seed: seedWithIcon({}) });
    fakeEditor(app);
    await app.call("saveAppIcon");
    expect(app.log.alerts).toEqual(["Uygulama simgesini yalnızca yönetici değiştirebilir."]);
    expect(app.fake.rows("app_branding")[0].icon_version).toBe(0);
  });
});

describe("installed app: icon-changed notice", () => {
  it("8: shows a one-time re-add notice on iPhone when the icon version changed", async () => {
    app = await loadApp({
      seed: seedWithIcon({ icon_version: 5, icon_paths: PATHS }),
      localStorage: { gelisim_takip_app_icon_seen_v2: "4" }
    });
    // Açılışta sekme modunda olduğu için "görülen" sürüm güncellendi. Kurulu iPhone uygulamasını taklit et:
    // simge (sürüm 5) uygulama kurulduktan sonra (sürüm 4 iken) değişmiş olsun.
    app.window.localStorage.setItem("gelisim_takip_app_icon_seen_v2", "4");
    Object.defineProperty(app.window.navigator, "userAgent", { value: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)", configurable: true });
    app.window.navigator.standalone = true;
    await app.call("refreshAppBranding");
    const banner = app.byId("iconUpdateBanner");
    expect(banner).not.toBeNull();
    expect(banner.textContent).toContain("Ana Ekrana Ekle");
    banner.querySelector("button").click();
    expect(app.window.localStorage.getItem("gelisim_takip_app_icon_seen_v2")).toBe("5");
    expect(app.byId("iconUpdateBanner")).toBeNull();
  });

  it("installing after the icon changed (seen while in a browser tab) shows no notice", async () => {
    app = await loadApp({ seed: seedWithIcon({ icon_version: 2, icon_paths: PATHS }), localStorage: { gelisim_takip_app_icon_seen_v2: "1" } });
    await app.flush();
    // sekmede açıldı: görülen sürüm 2'ye güncellendi, kullanıcı simgeyi güncel haliyle ekler
    expect(app.window.localStorage.getItem("gelisim_takip_app_icon_seen_v2")).toBe("2");
    app.window.navigator.standalone = true;
    await app.call("refreshAppBranding");
    expect(app.byId("iconUpdateBanner")).toBeNull();
  });

  it("no notice in a normal browser tab or on first launch", async () => {
    app = await loadApp({ seed: seedWithIcon({ icon_version: 5, icon_paths: PATHS }) });
    await app.flush();
    expect(app.byId("iconUpdateBanner")).toBeNull();
    expect(app.window.localStorage.getItem("gelisim_takip_app_icon_seen_v2")).toBe("5");
  });
});
