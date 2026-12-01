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

  it("a cell edit is saved to the DB right away (values above 5 are kept)", async () => {
    await openEzber();
    const input = cell("stu-ali", "Fil Suresi", "turkish");
    const neighbour = cell("stu-ali", "Kureyş Suresi", "turkish");
    input.value = "7";
    input.dispatchEvent(new app.window.Event("change"));
    await app.flush();
    const up = app.fake.queries({ table: "memorization_items", op: "upsert" }).at(-1);
    expect(up.payload).toMatchObject({ id: "stu-ali__fil", student_id: "stu-ali", turkish_level: 7 });
    expect(cell("stu-ali", "Fil Suresi", "turkish").value).toBe("7");
    expect(app.text("memorizationAutosaveMsg")).toBe('"Fil Suresi" kaydedildi.');
    // only the edited cell changes: the next cell (where Tab moved focus) is the same element
    expect(cell("stu-ali", "Kureyş Suresi", "turkish")).toBe(neighbour);
    expect(app.$('[data-total-sid="stu-ali"][data-total-field="turkish"]').textContent).toBe("7");
  });

  it("quick edits of the same item are saved in order: the last state wins on the server", async () => {
    await openEzber();
    const ar = cell("stu-ali", "Fil Suresi", "arabic");
    const tr = cell("stu-ali", "Fil Suresi", "turkish");
    const before = app.fake.queries({ table: "memorization_items", op: "upsert" }).length;
    ar.value = "3";
    ar.dispatchEvent(new app.window.Event("change"));
    tr.value = "4";
    tr.dispatchEvent(new app.window.Event("change"));
    tr.value = "4.5";
    tr.dispatchEvent(new app.window.Event("change"));
    await app.flush();
    const ups = app.fake.queries({ table: "memorization_items", op: "upsert" }).slice(before);
    // first save runs at once; the two edits made meanwhile are merged into one follow-up save
    expect(ups.length).toBe(2);
    expect(ups[0].payload).toMatchObject({ id: "stu-ali__fil", arabic_level: 3, turkish_level: 0 });
    expect(ups[1].payload).toMatchObject({ id: "stu-ali__fil", arabic_level: 3, turkish_level: 4.5 });
    expect(app.text("memorizationAutosaveMsg")).toBe('"Fil Suresi" kaydedildi.');
  });

  it("the same title in two categories: editing one row does not touch the other", async () => {
    await openEzber({ seed: baseSeed({ tables: { memorization_items: [
      { id: "stu-ali__ozel_fil", student_id: "stu-ali", category: "Özel Eklenen", title: "Fil Suresi", arabic_level: 1 }
    ] } }) });
    const inputs = app.$$('#teacherMemorizationMatrixWrap input[data-sid="stu-ali"][data-field="arabic"]')
      .filter(i => i.dataset.title === "Fil Suresi");
    expect(inputs.length).toBe(2);
    const custom = inputs.find(i => i.dataset.cat === "Özel Eklenen");
    const builtIn = inputs.find(i => i.dataset.cat !== "Özel Eklenen");
    const builtInBefore = builtIn.value;
    custom.value = "4";
    custom.dispatchEvent(new app.window.Event("change"));
    await app.flush();
    expect(custom.value).toBe("4");
    expect(builtIn.value).toBe(builtInBefore);
    const list = app.g("sinifEzberHaritasi")["stu-ali"].filter(m => m.title === "Fil Suresi");
    expect(list.find(m => m.category === "Özel Eklenen").arabic_level).toBe(4);
    expect(list.find(m => m.category !== "Özel Eklenen").arabic_level).toBe(Number(builtInBefore));
    const up = app.fake.queries({ table: "memorization_items", op: "upsert" }).at(-1);
    expect(up.payload).toMatchObject({ id: "stu-ali__ozel_fil", arabic_level: 4 });
  });

  it("tells the teacher when an autosave reaches only this device", async () => {
    await openEzber();
    app.fake.failNext("memorization_items", "permission denied", "upsert");
    await app.call("onMatrixCellEdit", "stu-ali", "stu-ali__nas", "Namaz Sure/Dua", "Nas Suresi", "arabic", "2");
    expect(app.text("memorizationAutosaveMsg")).toBe('"Nas Suresi" bu cihaza kaydedildi ama sunucuya kaydedilemedi: permission denied. "Tümünü kaydet" ile tekrar dene.');
    expect(JSON.parse(app.window.localStorage.getItem(memKey("stu-ali"))).find(m => m.title === "Nas Suresi").arabic_level).toBe(2);
  });

  it("editing a card saves it, keeps the card open and keeps levels above 5", async () => {
    await openEzber();
    app.set("memorizationStudentSelect", "stu-ali");
    await app.call("loadTeacherMemorization");
    const card = app.$('#teacherMemorizationList details[data-item-id="stu-ali__fil"]');
    card.open = true;
    app.call("onMemCardToggle", card);
    app.set("mem_ar_lvl_stu-ali__fil", "9");
    await app.call("handleMemFieldChange", "stu-ali__fil");
    const up = app.fake.queries({ table: "memorization_items", op: "upsert" }).at(-1);
    expect(up.payload).toMatchObject({ id: "stu-ali__fil", arabic_level: 9, solidity: 5 });
    expect(app.byId("mem_ar_lvl_stu-ali__fil").value).toBe("9");
    expect(app.$('#teacherMemorizationList details[data-item-id="stu-ali__fil"]')).toBe(card);
    expect(card.querySelector(".ezber-card-levels").textContent).toContain("Değer: 9");
    // a full re-render (e.g. filter) keeps it open
    app.call("renderTeacherMemorizationViews");
    expect(app.$('#teacherMemorizationList details[data-item-id="stu-ali__fil"]').open).toBe(true);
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
    expect(app.text("memorizationMsg")).toBe("Tüm ezber değişiklikleri kaydedildi.");
  });

  it("saveAll reports every DB error (also missing table/column) and keeps local data", async () => {
    await openEzber();
    app.fake.failNext("memorization_items", "permission denied", "upsert");
    await app.call("saveAllTeacherMemorization");
    expect(app.text("memorizationMsg")).toBe("Bu cihaza kaydedildi ama sunucuya kaydedilemedi: permission denied. İnternet bağlantını kontrol edip tekrar dene.");
    // the live table once lacked the level columns: that must never read as "saved"
    app.fake.failNext("memorization_items", "Could not find the 'arabic_level' column of 'memorization_items' in the schema cache", "upsert");
    await app.call("saveAllTeacherMemorization");
    expect(app.text("memorizationMsg")).toContain("sunucuya kaydedilemedi: Could not find the 'arabic_level' column");
    app.fake.failNext("memorization_items", 'relation "memorization_items" does not exist', "upsert");
    await app.call("saveAllTeacherMemorization");
    expect(app.text("memorizationMsg")).toContain('sunucuya kaydedilemedi: relation "memorization_items" does not exist');
    expect(JSON.parse(app.window.localStorage.getItem(memKey("stu-ali"))).length).toBe(31);
  });

  it("autosave shows a missing-column error instead of 'kaydedildi'", async () => {
    await openEzber();
    app.fake.failNext("memorization_items", "Could not find the 'arabic_level' column of 'memorization_items' in the schema cache", "upsert");
    await app.call("onMatrixCellEdit", "stu-ali", "stu-ali__fil", "Namaz Sure/Dua", "Fil Suresi", "arabic", "3");
    expect(app.text("memorizationAutosaveMsg")).toContain('"Fil Suresi" bu cihaza kaydedildi ama sunucuya kaydedilemedi');
  });

  it("add and delete report DB errors", async () => {
    await openEzber();
    app.set("memorizationStudentSelect", "stu-ali");
    await app.call("loadTeacherMemorization");
    app.set("newMemTitle", "Mülk Suresi");
    app.fake.failNext("memorization_items", "permission denied", "upsert");
    await app.call("addMemorizationItem");
    expect(app.text("memorizationMsg")).toBe('"Mülk Suresi" bu cihazda listeye eklendi ama sunucuya kaydedilemedi: permission denied. "Tümünü kaydet" ile tekrar dene.');
    app.fake.failNext("memorization_items", "permission denied", "delete");
    await app.call("deleteMemorizationItem", "stu-ali__fil");
    expect(app.text("memorizationMsg")).toBe('"Fil Suresi" bu cihazda kaldırıldı ama sunucudan kaldırılamadı: permission denied. Sayfa yenilenince geri gelir; tekrar dene.');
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
    expect(app.text("memorizationMsg")).toBe('"Mülk Suresi" listeye eklendi.');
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
    expect(app.text("memorizationMsg")).toBe('"Fil Suresi" listeden kaldırıldı.');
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
