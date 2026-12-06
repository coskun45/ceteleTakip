// Supabase egress tasarrufu: öğretmenin ödev listeleri
// - sınıf seçiliyken yalnızca o sınıfın öğrencilerinin satırları sunucudan istenir,
// - yalnızca "Ödevler" sayfası açıkken yenilenir (sınıf değişince arka planda yüklenmez).
import { describe, it, expect, afterEach } from "vitest";
import { teacherApp, appErrors, baseSeed, MAIN_TEACHER } from "../helpers/fixtures.js";

let app;
afterEach(() => {
  if (app) expect(appErrors(app)).toEqual([]);
  app?.close();
  app = null;
});

function seed() {
  const s = baseSeed({ tables: {
    teacher_classes: [
      { id: "c-a", teacher_id: MAIN_TEACHER.id, name: "A", created_at: "2026-01-01" },
      { id: "c-b", teacher_id: MAIN_TEACHER.id, name: "B", created_at: "2026-01-02" }
    ],
    class_students: [
      { id: "m1", class_id: "c-a", student_id: "stu-ali" },
      { id: "m2", class_id: "c-b", student_id: "stu-ayse" }
    ],
    homeworks: [
      { id: 2, student_id: "stu-ali", title: "Ali ikinci", assigned_at: "2026-11-20" },
      { id: 1, student_id: "stu-ali", title: "Ali birinci", assigned_at: "2026-11-20" },
      { id: 3, student_id: "stu-ali", title: "Ali üçüncü", assigned_at: "2026-11-24" },
      { id: 10, student_id: "stu-ayse", title: "Ayşe ödevi", assigned_at: "2026-11-24" }
    ],
    homework_submissions: []
  } });
  return s;
}

const listQueries = a => a.fake.state.calls.filter(c =>
  c.type === "query" && c.op === "select" &&
  (c.table === "homeworks" || c.table === "homework_submissions") &&
  // ödev listesinin sorguları: ekleri de okuyan geniş sütun listesi
  String(c.cols || "").includes("file_path")
);

async function selectClass(id) {
  const sel = app.byId("activeTeacherClassSelect");
  sel.value = id;
  await app.call("onActiveTeacherClassChange");
  await app.flush();
}

describe("teacher homework lists (egress)", () => {
  it("with a class selected, only that class's students are queried, in the original order", async () => {
    app = await teacherApp({ user: MAIN_TEACHER, seed: seed() });
    await app.call("teacherTab", "odevler");
    await app.flush();
    await selectClass("c-a");
    app.fake.state.calls.length = 0;
    await app.call("loadHomeworks");
    await app.flush();

    const qs = listQueries(app);
    expect(qs.length).toBeGreaterThan(0);
    for (const q of qs) {
      expect(q.filters).toContainEqual(["in", "student_id", ["stu-ali"]]);
    }
    const text = app.text("odevlerBolumu");
    expect(text).not.toContain("Ayşe ödevi");
    // numaralar tek sorgudaki sırayla aynı: tarih artan, eşitlikte id artan
    const titles = app.$$("#odevlerBolumu .hw-num-badge").map(b => b.parentElement.textContent.replace(/\s+/g, " ").trim());
    expect(titles.find(t => t.includes("Ali birinci"))).toContain("#1");
    expect(titles.find(t => t.includes("Ali ikinci"))).toContain("#2");
    expect(titles.find(t => t.includes("Ali üçüncü"))).toContain("#3");
  });

  it("with all classes selected, the list is read without a student filter", async () => {
    app = await teacherApp({ user: MAIN_TEACHER, seed: seed() });
    await app.call("teacherTab", "odevler");
    await app.flush();
    app.fake.state.calls.length = 0;
    await app.call("loadHomeworks");
    await app.flush();
    const qs = listQueries(app);
    expect(qs.length).toBeGreaterThan(0);
    for (const q of qs) expect(q.filters.some(f => f[0] === "in")).toBe(false);
    expect(app.text("odevlerBolumu")).toContain("Ayşe ödevi");
  });

  it("changing class while the homework page is closed does not load the homework lists", async () => {
    app = await teacherApp({ user: MAIN_TEACHER, seed: seed() });
    expect(app.visible("odevlerBolumu")).toBe(false);
    app.fake.state.calls.length = 0;
    await selectClass("c-a");
    expect(listQueries(app)).toEqual([]);
    expect(app.fake.state.calls.filter(c => c.op === "createSignedUrl")).toEqual([]);

    // sayfa açılınca güncel liste yüklenir
    await app.call("teacherTab", "odevler");
    await app.flush();
    expect(listQueries(app).length).toBeGreaterThan(0);
    expect(app.text("odevlerBolumu")).toContain("Ali birinci");
    expect(app.text("odevlerBolumu")).not.toContain("Ayşe ödevi");
  });

  it("changing class while the homework page is open refreshes it", async () => {
    app = await teacherApp({ user: MAIN_TEACHER, seed: seed() });
    await app.call("teacherTab", "odevler");
    await app.flush();
    expect(app.text("odevlerBolumu")).toContain("Ayşe ödevi");
    await selectClass("c-a");
    expect(app.text("odevlerBolumu")).not.toContain("Ayşe ödevi");
    expect(app.text("odevlerBolumu")).toContain("Ali birinci");
  });

  it("a failed read in class mode shows an error instead of an empty list", async () => {
    app = await teacherApp({ user: MAIN_TEACHER, seed: seed() });
    await app.call("teacherTab", "odevler");
    await app.flush();
    await selectClass("c-a");
    app.fake.failNext("homeworks", "network down");
    await app.call("loadHomeworks");
    await app.flush();
    expect(app.text("odevlerBolumu")).toContain("Ödevler şu anda yüklenemedi");
    expect(app.text("odevlerBolumu")).not.toContain("Bu başlıkta ödev bulunmuyor");
  });
});

describe("client-side sort matches Postgres ORDER BY", () => {
  it("nulls last for ascending, first for descending; byte order; id tiebreak", async () => {
    app = await teacherApp({ user: MAIN_TEACHER, seed: seed() });
    const cmp = (rows, asc) => rows.slice().sort((a, b) =>
      app.call("compareLikePostgres", a.t, b.t, asc) || app.call("compareIdLike", a.id, b.id)
    ).map(r => r.id);
    const rows = [
      { id: 3, t: "2026-11-20T10:00:00+00:00" },
      { id: 1, t: null },
      { id: 2, t: "2026-11-20T10:00:00.5+00:00" },
      { id: 4, t: "2026-11-20T10:00:00+00:00" }
    ];
    // '+' (0x2B) < '.' (0x2E): tam saniye, kesirliden önce gelir (Postgres metin/zaman sırası)
    expect(cmp(rows, true)).toEqual([3, 4, 2, 1]);
    expect(cmp(rows, false)).toEqual([1, 2, 3, 4]);
    expect(app.call("compareIdLike", 9, 10)).toBeLessThan(0);
  });
});
