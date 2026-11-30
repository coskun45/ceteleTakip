import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { loadApp } from "../helpers/loadApp.js";

let app;
beforeAll(async () => { app = await loadApp(); });
afterAll(() => app.close());
beforeEach(() => {
  app.window.localStorage.clear();
  app.setVar("aktifOgretmenUserId", null);
  app.setVar("sinifUyelikHaritasi", {});
  app.setVar("tumOgrenciListesi", []);
  app.setVar("seciliSinifId", "ALL");
});

describe("normalizeMemberMap", () => {
  it("normalizes arrays, single values, duplicates and empties", () => {
    expect(app.call("normalizeMemberMap", {
      s1: ["c1", "c1", "", null, 2],
      s2: "c3",
      s3: [],
      s4: null,
      "": ["c9"]
    })).toEqual({ s1: ["c1", "2"], s2: ["c3"] });
  });
  it("returns {} for non-objects", () => {
    expect(app.call("normalizeMemberMap", null)).toEqual({});
    expect(app.call("normalizeMemberMap", "x")).toEqual({});
  });
});

describe("local class storage is scoped per teacher", () => {
  it("uses 'default' scope without a logged-in teacher", () => {
    expect(app.call("getClassesStorageKey")).toBe("gelisim_takip_siniflar_v1_default");
    expect(app.call("getMembersStorageKey")).toBe("gelisim_takip_sinif_uyeleri_v1_default");
  });

  it("write/read classes round-trip and isolate teachers", () => {
    app.setVar("aktifOgretmenUserId", "t1");
    app.call("writeLocalClasses", [{ id: "c1", name: "A" }]);
    expect(app.call("readLocalClasses")).toEqual([{ id: "c1", name: "A" }]);
    app.setVar("aktifOgretmenUserId", "t2");
    expect(app.call("readLocalClasses")).toEqual([]);
  });

  it("write/read members normalizes values", () => {
    app.call("writeLocalClassMembers", { s1: "c1", s2: ["c1", "c2", "c2"] });
    expect(app.call("readLocalClassMembers")).toEqual({ s1: ["c1"], s2: ["c1", "c2"] });
  });

  it("returns empty on corrupted storage", () => {
    app.window.localStorage.setItem("gelisim_takip_siniflar_v1_default", "{oops");
    app.window.localStorage.setItem("gelisim_takip_sinif_uyeleri_v1_default", "{oops");
    expect(app.call("readLocalClasses")).toEqual([]);
    expect(app.call("readLocalClassMembers")).toEqual({});
  });
});

describe("class membership helpers", () => {
  beforeEach(() => {
    app.setVar("tumOgrenciListesi", [
      { id: "s1", full_name: "Ali", grade: 3 },
      { id: "s2", full_name: "Ayşe", grade: 4 },
      { id: "s3", full_name: "Can", grade: 5 }
    ]);
    app.setVar("sinifUyelikHaritasi", { s1: ["c1"], s2: ["c1", "c2"] });
    app.setVar("ogretmenSiniflari", [{ id: "c1", name: "Hafızlık" }, { id: "c2", name: "Elif-Ba" }]);
  });

  it("getStudentClassIds / isStudentInClass", () => {
    expect(app.call("getStudentClassIds", "s2")).toEqual(["c1", "c2"]);
    expect(app.call("getStudentClassIds", "s3")).toEqual([]);
    expect(app.call("isStudentInClass", "s1", "c1")).toBe(true);
    expect(app.call("isStudentInClass", "s1", "c2")).toBe(false);
  });

  it("getStudentsInClass", () => {
    expect(app.call("getStudentsInClass", "c1").map(s => s.id)).toEqual(["s1", "s2"]);
    expect(app.call("getStudentsInClass", "c2").map(s => s.id)).toEqual(["s2"]);
  });

  it("getFilteredStudents respects the active class filter", () => {
    expect(app.call("getFilteredStudents").length).toBe(3);
    app.setVar("seciliSinifId", "c2");
    expect(app.call("getFilteredStudents").map(s => s.id)).toEqual(["s2"]);
  });

  it("getStudentClassLabel lists class names or falls back to grade", () => {
    expect(app.call("getStudentClassLabel", { id: "s2", grade: 4 })).toBe("Hafızlık, Elif-Ba");
    expect(app.call("getStudentClassLabel", { id: "s3", grade: 5 })).toBe("5. sınıf");
  });

  it("updateActiveClassSummary describes the active filter", () => {
    app.call("updateActiveClassSummary");
    expect(app.text("activeClassSummary")).toBe("· Tüm sınıflar (3 öğrenci)");
    app.setVar("seciliSinifId", "c1");
    app.call("updateActiveClassSummary");
    expect(app.text("activeClassSummary")).toBe('· Aktif: "Hafızlık" (2 öğrenci)');
  });

  it("populateClassSelectors fills the top selector with counts and keeps a valid selection", () => {
    app.setVar("seciliSinifId", "c2");
    app.call("populateClassSelectors");
    const opts = Array.from(app.byId("activeTeacherClassSelect").options).map(o => [o.value, o.textContent]);
    expect(opts).toEqual([
      ["ALL", "📚 Tüm Sınıflarım (3)"],
      ["c1", "🏫 Hafızlık (2 öğrenci)"],
      ["c2", "🏫 Elif-Ba (1 öğrenci)"]
    ]);
    expect(app.byId("activeTeacherClassSelect").value).toBe("c2");
    // the student-add class checkboxes pre-check the active class
    const cbs = app.$$(".new-student-class-cb");
    expect(cbs.map(c => [c.value, c.checked])).toEqual([["c1", false], ["c2", true]]);
  });

  it("populateClassSelectors resets an unknown selection to ALL", () => {
    app.setVar("seciliSinifId", "silinmis");
    app.call("populateClassSelectors");
    expect(app.g("seciliSinifId")).toBe("ALL");
  });
});
