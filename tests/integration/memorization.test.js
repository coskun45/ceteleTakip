import { describe, it, expect, afterEach } from "vitest";
import { teacherApp, studentApp, appErrors, baseSeed } from "../helpers/fixtures.js";

let app;
afterEach(() => {
  if (app) expect(appErrors(app)).toEqual([]);
  app?.close();
  app = null;
});

const memKey = sid => "gelisim_takip_ezber_v2_" + sid;
const cell = (sid, title, field) =>
  app.$$(`#teacherMemorizationMatrixWrap input[data-sid="${sid}"][data-field="${field}"]`).find(i => i.dataset.title === title);

async function openEzber(opts) {
  app = await teacherApp(opts);
  await app.call("teacherTab", "ezber");
  await app.flush();
}

describe("teacher memorization matrix", () => {
  it("shows the default curriculum for every student (editable cells, all zero)", async () => {
    await openEzber();
    expect(cell("stu-ali", "Fil Suresi", "arabic").value).toBe("0");
    expect(cell("stu-ayse", "Humeze Suresi", "turkish")).toBeUndefined(); // title is "Hümeze Suresi"
    expect(cell("stu-ayse", "Hümeze Suresi", "turkish").value).toBe("0");
    expect(app.$$("#teacherMemorizationMatrixWrap input[data-sid='stu-ali'][data-field='arabic']").length).toBe(31);
    // the initial curriculum is cached in localStorage per student
    expect(JSON.parse(app.window.localStorage.getItem(memKey("stu-ali"))).length).toBe(31);
  });

  it("merges DB rows (by category+title) and appends custom items", async () => {
    await openEzber({ seed: baseSeed({ tables: { memorization_items: [
      { id: "db1", student_id: "stu-ali", category: "Namaz Sure/Dua", title: "Fil Suresi", arabic_level: 4, arabic_last_date: "2026-11-01", turkish_level: 2 },
      { id: "db2", student_id: "stu-ali", category: "Özel Eklenen", title: "Yasin Suresi", arabic_level: 1 }
    ] } }) });
    expect(cell("stu-ali", "Fil Suresi", "arabic").value).toBe("4");
    expect(cell("stu-ali", "Fil Suresi", "turkish").value).toBe("2");
    expect(cell("stu-ali", "Yasin Suresi", "arabic").value).toBe("1");
    expect(cell("stu-ayse", "Yasin Suresi", "arabic").value).toBe("0");
  });

  it("editing a cell updates the student's list, sets today's date and persists locally", async () => {
    await openEzber();
    const input = cell("stu-ayse", "Kevser Suresi", "arabic");
    input.value = "3";
    input.dispatchEvent(new app.window.Event("change"));
    await app.flush();
    const item = app.g("sinifEzberHaritasi")["stu-ayse"].find(m => m.title === "Kevser Suresi");
    expect(item).toMatchObject({ arabic_level: 3, arabic_last_date: "2026-11-25" });
    expect(JSON.parse(app.window.localStorage.getItem(memKey("stu-ayse"))).find(m => m.title === "Kevser Suresi").arabic_level).toBe(3);
    // the matrix re-renders with the new value
    expect(cell("stu-ayse", "Kevser Suresi", "arabic").value).toBe("3");
  });

  it("saveAllTeacherMemorization upserts every item of every student", async () => {
    await openEzber();
    app.call("onMatrixCellEdit", "stu-ali", "stu-ali__nas", "Namaz Sure/Dua", "Nas Suresi", "turkish", "5");
    await app.call("saveAllTeacherMemorization");
    const up = app.fake.queries({ table: "memorization_items", op: "upsert" }).at(-1);
    expect(up.options).toEqual({ onConflict: "id" });
    expect(up.payload.length).toBe(62);
    expect(up.payload.find(r => r.id === "stu-ali__nas")).toMatchObject({
      student_id: "stu-ali", title: "Nas Suresi", turkish_level: 5, turkish_last_date: "2026-11-25", solidity: 0
    });
    expect(app.text("memorizationMsg")).toBe("✅ Tüm ezber değişiklikleri başarıyla kaydedildi!");
  });

  it("saveAll reports DB errors but keeps local data; ignores missing table/column errors", async () => {
    await openEzber();
    app.fake.failNext("memorization_items", "permission denied", "upsert");
    await app.call("saveAllTeacherMemorization");
    expect(app.text("memorizationMsg")).toBe("Veritabanına kaydedilirken uyarı: permission denied (Yerel çizelge güncellendi)");
    app.fake.failNext("memorization_items", 'relation "memorization_items" does not exist', "upsert");
    await app.call("saveAllTeacherMemorization");
    expect(app.text("memorizationMsg")).toBe("✅ Tüm ezber değişiklikleri başarıyla kaydedildi!");
  });

  it("addMemorizationItem adds a custom item for the selected student", async () => {
    await openEzber();
    app.set("memorizationStudentSelect", "stu-ali");
    await app.call("loadTeacherMemorization");
    app.set("newMemCategory", "Özel Eklenen");
    app.set("newMemTitle", "Mülk Suresi");
    app.set("newMemArabicLevel", "2");
    app.set("newMemNotes", "ilk 5 ayet");
    await app.call("addMemorizationItem");
    const row = app.fake.rows("memorization_items")[0];
    expect(row).toMatchObject({
      student_id: "stu-ali", category: "Özel Eklenen", title: "Mülk Suresi", arabic_level: 2,
      arabic_last_date: "2026-11-25", solidity: 2, notes: "ilk 5 ayet"
    });
    expect(row.id).toMatch(/^stu-ali__custom_/);
    expect(app.text("memorizationMsg")).toContain('✅ "Mülk Suresi" ezber çizelgesine eklendi.');
    expect(app.byId("newMemTitle").value).toBe("");
    expect(cell("stu-ali", "Mülk Suresi", "arabic").value).toBe("2");
  });

  it("addMemorizationItem requires a title", async () => {
    await openEzber();
    await app.call("addMemorizationItem");
    expect(app.text("memorizationMsg")).toBe("Lütfen eklenecek sure veya duanın adını yazın.");
  });

  it("deleteMemorizationItem removes it after confirm", async () => {
    await openEzber();
    app.set("memorizationStudentSelect", "stu-ali");
    await app.call("loadTeacherMemorization");
    await app.call("deleteMemorizationItem", "stu-ali__fil");
    expect(app.g("aktifEzberListesi").some(m => m.id === "stu-ali__fil")).toBe(false);
    expect(app.fake.queries({ table: "memorization_items", op: "delete" })[0].filters).toEqual([["eq", "id", "stu-ali__fil"]]);
    expect(app.text("memorizationMsg")).toBe("🗑️ Kayıt çizelgeden kaldırıldı.");
  });

  it("category filter and search narrow the matrix rows", async () => {
    await openEzber();
    app.set("teacherMemFilterCat", "Duha Sonrası");
    app.call("renderTeacherMemorizationViews");
    expect(app.$$("#teacherMemorizationMatrixWrap input[data-sid='stu-ali'][data-field='arabic']").length).toBe(12);
    app.set("teacherMemFilterCat", "ALL");
    app.set("teacherMemSearch", "kunut");
    app.call("renderTeacherMemorizationViews");
    expect(app.$$("#teacherMemorizationMatrixWrap input[data-sid='stu-ali'][data-field='arabic']").map(i => i.dataset.title)).toEqual([
      "Kunut Duası - 1 (Allahümme İnnâ Nesteînüke)", "Kunut Duası - 2 (Allahümme İyyâke Na'büdü)"
    ]);
  });

  it("falls back to localStorage when the DB is unavailable", async () => {
    const saved = [{ id: "stu-ali__fil", category: "Namaz Sure/Dua", title: "Fil Suresi", arabic_level: 5 }];
    app = await teacherApp({ localStorage: { [memKey("stu-ali")]: saved } });
    app.fake.failNext("memorization_items", "offline", "select");
    const list = await app.call("fetchMemorizationForStudent", "stu-ali");
    expect(list).toEqual([expect.objectContaining({ id: "stu-ali__fil", arabic_level: 5, student_id: "stu-ali" })]);
  });
});

describe("student memorization view", () => {
  it("shows a read-only matrix with the student's levels", async () => {
    app = await studentApp({ seed: baseSeed({ tables: { memorization_items: [
      { id: "db1", student_id: "stu-ali", category: "Namaz Sure/Dua", title: "İhlas Suresi", arabic_level: 5, turkish_level: 3 }
    ] } }) });
    app.call("ogrenciTab", "ezber");
    await app.flush();
    const wrap = app.byId("studentMemorizationMatrixWrap");
    expect(wrap.querySelectorAll("input").length).toBe(0);
    expect(wrap.textContent).toContain("İhlas Suresi");
    expect(app.g("aktifEzberListesi").find(m => m.title === "İhlas Suresi")).toMatchObject({ arabic_level: 5, turkish_level: 3 });
  });
});
