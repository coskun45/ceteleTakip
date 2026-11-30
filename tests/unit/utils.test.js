import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { loadApp } from "../helpers/loadApp.js";

let app;
beforeAll(async () => { app = await loadApp({ now: null }); });
afterAll(() => app.close());

describe("escapeHTML", () => {
  it("escapes all HTML-special characters", () => {
    expect(app.call("escapeHTML", `<img src=x onerror="alert('x')">&`)).toBe(
      "&lt;img src=x onerror=&quot;alert(&#39;x&#39;)&quot;&gt;&amp;"
    );
  });
  it("handles null/undefined/numbers", () => {
    expect(app.call("escapeHTML", null)).toBe("");
    expect(app.call("escapeHTML", undefined)).toBe("");
    expect(app.call("escapeHTML", 42)).toBe("42");
  });
});

describe("withTimeout", () => {
  it("resolves with the promise value when it settles in time", async () => {
    await expect(app.call("withTimeout", Promise.resolve("ok"), 50)).resolves.toBe("ok");
  });
  it("rejects with 'Zaman aşımı' when the promise is too slow", async () => {
    const slow = new Promise(r => setTimeout(() => r("late"), 200));
    await expect(app.call("withTimeout", slow, 10)).rejects.toThrow("Zaman aşımı");
  });
  it("propagates the original rejection", async () => {
    await expect(app.call("withTimeout", Promise.reject(new Error("boom")), 50)).rejects.toThrow("boom");
  });
});

describe("safeQuery", () => {
  const fallback = msg => ({ value: null, errorMsg: msg });

  it("returns {value, errorMsg:null} on success", async () => {
    const res = await app.call("safeQuery", () => Promise.resolve({ data: [1], error: null }), fallback);
    expect(res.errorMsg).toBe(null);
    expect(res.value.data).toEqual([1]);
  });
  it("calls fallback with the supabase error message", async () => {
    const res = await app.call("safeQuery", () => Promise.resolve({ data: null, error: { message: "RLS" } }), fallback);
    expect(res).toEqual({ value: null, errorMsg: "RLS" });
  });
  it("calls fallback with the thrown error message", async () => {
    const res = await app.call("safeQuery", () => Promise.reject(new Error("network")), fallback);
    expect(res).toEqual({ value: null, errorMsg: "network" });
  });
});

describe("slugifyActivityKey", () => {
  it("transliterates Turkish characters and snake-cases", () => {
    expect(app.call("slugifyActivityKey", "Kur'an Okuma Çalışması")).toBe("kur_an_okuma_calismasi");
    expect(app.call("slugifyActivityKey", "  ĞÜŞİÖÇ ğüşıöç ")).toBe("gusioc_gusioc");
    expect(app.call("slugifyActivityKey", "Namaz (5 vakit)")).toBe("namaz_5_vakit");
  });
  it("generates a 'hedef_' key when the text has no usable characters", () => {
    expect(app.call("slugifyActivityKey", "!!!")).toMatch(/^hedef_[a-z0-9]+$/);
    expect(app.call("slugifyActivityKey", "")).toMatch(/^hedef_[a-z0-9]+$/);
  });
});

describe("blob URL tracking", () => {
  it("trackBlobUrl registers, revokeTrackedUrl/revokeAllBlobUrls clear", () => {
    const blob = new app.window.Blob(["x"]);
    const u1 = app.call("trackBlobUrl", blob);
    const u2 = app.call("trackBlobUrl", blob);
    expect(app.g("activeBlobUrls").size).toBe(2);
    app.call("revokeTrackedUrl", u1);
    expect(app.g("activeBlobUrls").has(u1)).toBe(false);
    expect(app.g("activeBlobUrls").has(u2)).toBe(true);
    app.call("revokeAllBlobUrls");
    expect(app.g("activeBlobUrls").size).toBe(0);
  });
});

describe("createAccordionNode", () => {
  it("toggles body visibility and arrow on click", () => {
    const { wrap, body, btn } = app.call("createAccordionNode", "<b>Başlık</b>", "<p>İçerik</p>", false);
    expect(wrap.className).toBe("sub-accordion-card");
    expect(body.style.display).toBe("none");
    expect(body.innerHTML).toBe("<p>İçerik</p>");
    btn.click();
    expect(body.style.display).toBe("block");
    expect(btn.querySelector(".sub-arrow").textContent).toBe("▲");
    btn.click();
    expect(body.style.display).toBe("none");
  });
});

describe("createFourBucketsAccordionContainer", () => {
  it("renders 4 homework buckets with counts and empty placeholders", () => {
    const doc = app.document;
    const item = doc.createElement("div");
    item.textContent = "Ödev A";
    const c = app.call("createFourBucketsAccordionContainer", { todo: [item], done: [] }, true);
    const headers = Array.from(c.querySelectorAll(".hw-bucket-header-btn"));
    expect(headers.map(h => h.querySelector("span").textContent)).toEqual([
      "🟠 Yapılacaklar", "↩️ Düzeltilecekler", "🔵 Onay Bekleyen", "✅ Tamamlanan"
    ]);
    expect(headers.map(h => h.querySelector(".status-badge").textContent)).toEqual(["1", "0", "0", "0"]);
    const bodies = c.querySelectorAll(".hw-bucket-body");
    expect(bodies[0].textContent).toContain("Ödev A");
    expect(bodies[1].textContent).toContain("Bu başlıkta kayıt bulunmuyor.");
  });
});
