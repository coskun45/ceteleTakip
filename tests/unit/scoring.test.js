import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { loadApp } from "../helpers/loadApp.js";

let app;
beforeAll(async () => { app = await loadApp(); });
afterAll(() => app.close());

describe("calculateEarnedPoints", () => {
  it("multiplies amount by points_per_unit", () => {
    expect(app.call("calculateEarnedPoints", 3, { points_per_unit: 5 })).toBe(15);
  });
  it("caps by max_points when > 0", () => {
    expect(app.call("calculateEarnedPoints", 10, { points_per_unit: 5, max_points: 30 })).toBe(30);
    expect(app.call("calculateEarnedPoints", 10, { points_per_unit: 5, max_points: 0 })).toBe(50);
  });
  it("rounds to one decimal and tolerates missing values", () => {
    expect(app.call("calculateEarnedPoints", 3, { points_per_unit: 0.333 })).toBe(1);
    expect(app.call("calculateEarnedPoints", 1, { points_per_unit: 0.25 })).toBe(0.3);
    expect(app.call("calculateEarnedPoints", null, null)).toBe(0);
    expect(app.call("calculateEarnedPoints", "4", { points_per_unit: "2" })).toBe(8);
  });
});

describe("getBadgeFromScore", () => {
  it.each([
    [250, 0, "🏆 Haftanın Şampiyonu"],
    [0, 95, "🏆 Haftanın Şampiyonu"],
    [249, 94, "⭐ Gelişim Yıldızı"],
    [120, 0, "⭐ Gelişim Yıldızı"],
    [0, 75, "⭐ Gelişim Yıldızı"],
    [119, 74, "🔥 İstikrarlı Öğrenci"],
    [40, 0, "🔥 İstikrarlı Öğrenci"],
    [0, 40, "🔥 İstikrarlı Öğrenci"],
    [39, 39, "🌱 Başlangıç Filizi"],
    [0, 0, "🌱 Başlangıç Filizi"]
  ])("points=%s pct=%s → %s", (pts, pct, badge) => {
    expect(app.call("getBadgeFromScore", pts, pct)).toBe(badge);
  });
});

describe("levelBadgeHTML", () => {
  it("renders stars and class by level", () => {
    expect(app.call("levelBadgeHTML", 0)).toContain("status-none"); // not started is neutral, not an alert
    expect(app.call("levelBadgeHTML", 0)).toContain("☆☆☆☆☆");
    expect(app.call("levelBadgeHTML", 1)).toContain("status-todo");
    expect(app.call("levelBadgeHTML", 3)).toContain("status-pending");
    const five = app.call("levelBadgeHTML", 5);
    expect(five).toContain("status-done");
    expect(five).toContain("5/5");
    expect(five).toContain("★★★★★");
  });
  it("shows half steps, rounds stars, floors negatives, shows raw value above 5", () => {
    expect(app.call("levelBadgeHTML", 3.6)).toContain("3,5/5");
    expect(app.call("levelBadgeHTML", 3.6)).toContain("★★★★☆");
    expect(app.call("levelBadgeHTML", -2)).toContain("0/5");
    expect(app.call("levelBadgeHTML", 12)).toBe('<span class="status-badge status-done">Seviye: <b>Değer: 12</b></span>');
    expect(app.call("levelBadgeHTML", 7.5, "Arapça")).toContain("Arapça: <b>Değer: 7,5</b>");
  });
});

describe("enforceTrackerInputLimit", () => {
  const input = v => {
    const el = app.document.createElement("input");
    el.value = v;
    return el;
  };
  it("resets invalid / negative values to 0", () => {
    const a = input("-3");
    app.call("enforceTrackerInputLimit", a, 10);
    expect(a.value).toBe("0");
    const b = input("abc");
    app.call("enforceTrackerInputLimit", b, 10);
    expect(b.value).toBe("0");
  });
  it("caps to the weekly maximum and shows a toast", () => {
    const el = input("15");
    app.call("enforceTrackerInputLimit", el, 10, "Kitap", "sayfa");
    expect(el.value).toBe("10");
    expect(app.text("toastBanner")).toBe("⚠️ Kitap haftada en fazla 10 sayfa olabilir.");
  });
  it("leaves valid values and uncapped activities untouched", () => {
    const el = input("7");
    app.call("enforceTrackerInputLimit", el, 10);
    expect(el.value).toBe("7");
    const el2 = input("700");
    app.call("enforceTrackerInputLimit", el2, 0);
    expect(el2.value).toBe("700");
  });
});

describe("addQuickAmount", () => {
  let el;
  const make = (value, dataset = {}) => {
    app.byId("quickTestInput")?.remove();
    el = app.document.createElement("input");
    el.id = "quickTestInput";
    el.value = value;
    Object.assign(el.dataset, dataset);
    app.document.body.appendChild(el);
  };

  it("adds delta and never goes below zero", () => {
    make("2");
    app.call("addQuickAmount", "quickTestInput", 3);
    expect(el.value).toBe("5");
    app.call("addQuickAmount", "quickTestInput", -10);
    expect(el.value).toBe("0");
  });
  it("caps at maxAmount", () => {
    make("8");
    app.call("addQuickAmount", "quickTestInput", 5, 10);
    expect(el.value).toBe("10");
    expect(app.text("toastBanner")).toContain("en fazla 10 adet");
  });
  it("caps at remaining weekly amount when the input has a weekly cap", () => {
    make("1", { hasWeeklyCap: "1", maxWeeklyRemain: "3" });
    app.call("addQuickAmount", "quickTestInput", 5);
    expect(el.value).toBe("3");
  });
  it("does nothing for an unknown input id", () => {
    expect(() => app.call("addQuickAmount", "doesNotExist", 1)).not.toThrow();
  });
});
