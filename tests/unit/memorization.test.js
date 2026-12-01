import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { loadApp } from "../helpers/loadApp.js";

let app;
beforeAll(async () => { app = await loadApp(); });
afterAll(() => app.close());
beforeEach(() => app.window.localStorage.clear());

describe("DEFAULT_MEMORIZATION_CURRICULUM", () => {
  it("contains the 31 default items in two categories", () => {
    const cur = app.g("DEFAULT_MEMORIZATION_CURRICULUM");
    expect(cur.length).toBe(31);
    expect(new Set(cur.map(c => c.category))).toEqual(new Set(["Namaz Sure/Dua", "Duha Sonrası"]));
    expect(new Set(cur.map(c => c.id)).size).toBe(31);
  });
});

describe("normalizeMemItem", () => {
  it("keeps modern fields", () => {
    expect(app.call("normalizeMemItem", {
      id: "x", category: "Duha Sonrası", title: "Tin Suresi",
      arabic_level: 3, arabic_last_date: "2026-11-01", turkish_level: 2, turkish_last_date: "2026-11-02", notes: "iyi"
    }, "s1")).toEqual({
      id: "x", student_id: "s1", category: "Duha Sonrası", title: "Tin Suresi",
      arabic_level: 3, arabic_last_date: "2026-11-01", turkish_level: 2, turkish_last_date: "2026-11-02", notes: "iyi"
    });
  });

  it("migrates legacy solidity/last_read_date into arabic fields (clamped 0..5)", () => {
    const res = app.call("normalizeMemItem", { title: "Fil Suresi", solidity: 9, last_read_date: "2026-10-10" }, "s1");
    expect(res.arabic_level).toBe(5);
    expect(res.arabic_last_date).toBe("2026-10-10");
    expect(res.turkish_level).toBe(0);
    expect(res.turkish_last_date).toBe("");
  });

  it("generates defaults: id from slug, category, empty notes", () => {
    const res = app.call("normalizeMemItem", { title: "Özel Dua" }, "s7");
    expect(res.id).toBe("s7__ozel_dua");
    expect(res.category).toBe("Namaz Sure/Dua");
    expect(res.notes).toBe("");
  });

  it("keeps levels above 5 (no silent truncation), floors negatives, half steps", () => {
    const res = app.call("normalizeMemItem", { title: "t", arabic_level: 8, turkish_level: -1 }, "s");
    expect(res.arabic_level).toBe(8);
    expect(res.turkish_level).toBe(0);
    expect(app.call("normalizeMemItem", { title: "t", arabic_level: 3.3, turkish_level: "2.75" }, "s")).toMatchObject({ arabic_level: 3.5, turkish_level: 3 });
    expect(app.call("normalizeMemItem", { title: "t", arabic_level: "abc" }, "s").arabic_level).toBe(0);
  });
});

describe("buildInitialMemorizationForStudent", () => {
  it("creates one item per curriculum entry with student-scoped ids", () => {
    const list = app.call("buildInitialMemorizationForStudent", "s1");
    expect(list.length).toBe(31);
    expect(list[0]).toMatchObject({ id: "s1__subhaneke", student_id: "s1", title: "Sübhaneke Duası", arabic_level: 0 });
  });
});

describe("buildUnifiedCurriculumRows", () => {
  const lists = {
    s1: [{ category: "Özel Eklenen", title: "Yasin Suresi", notes: "" }],
    s2: [{ category: "Namaz Sure/Dua", title: "Fil Suresi", notes: "Tecvid çalışılacak" }]
  };

  it("returns default curriculum + custom items, deduplicated", () => {
    const rows = app.call("buildUnifiedCurriculumRows", lists);
    expect(rows.length).toBe(32);
    expect(rows[rows.length - 1]).toEqual({ category: "Özel Eklenen", title: "Yasin Suresi" });
  });

  it("filters by category", () => {
    const rows = app.call("buildUnifiedCurriculumRows", lists, "Duha Sonrası");
    expect(rows.length).toBe(12);
    expect(rows.every(r => r.category === "Duha Sonrası")).toBe(true);
  });

  it("searches in titles (case-insensitive) and in student notes", () => {
    expect(app.call("buildUnifiedCurriculumRows", lists, "ALL", "YASIN").map(r => r.title)).toEqual(["Yasin Suresi"]);
    expect(app.call("buildUnifiedCurriculumRows", lists, "ALL", "tecvid").map(r => r.title)).toEqual(["Fil Suresi"]);
    expect(app.call("buildUnifiedCurriculumRows", lists, "ALL", "yok-boyle-bir-sey")).toEqual([]);
  });
});

describe("local memorization storage", () => {
  it("round-trips per student and returns null when missing/corrupt", () => {
    expect(app.call("readLocalMemorization", "s1")).toBe(null);
    app.call("writeLocalMemorization", "s1", [{ id: "a" }]);
    expect(app.call("readLocalMemorization", "s1")).toEqual([{ id: "a" }]);
    app.window.localStorage.setItem("gelisim_takip_ezber_v2_s2", "{bad");
    expect(app.call("readLocalMemorization", "s2")).toBe(null);
  });
});
