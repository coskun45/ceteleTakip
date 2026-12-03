// Haftalık ödev takibi: saf yardımcılar (durum türetme, sayaçlar, hafta hesapları, sıralama).
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { loadApp } from "../helpers/loadApp.js";

let app;
beforeAll(async () => { app = await loadApp(); });
afterAll(() => app.close());
beforeEach(() => app.window.localStorage.clear());

const st = (hw, sub, reviews) => app.call("getWeeklyHomeworkStatus", hw, sub, reviews);

describe("getWeeklyHomeworkStatus", () => {
  it("Atanmadı when the student has no homework row", () => {
    expect(st(null, null, [])).toBe("unassigned");
  });
  it("Yapmadı when nothing was submitted", () => {
    expect(st({ id: "h1" }, null, [])).toBe("missing");
  });
  it("Onay bekliyor when submitted but not reviewed (sending ≠ approval)", () => {
    expect(st({ id: "h1" }, { id: "s1", status: "submitted" }, [])).toBe("pending");
    expect(st({ id: "h1" }, { id: "s1", status: "pending" }, [])).toBe("pending");
  });
  it("Onaylandı only after the teacher approves", () => {
    expect(st({ id: "h1" }, { id: "s1", status: "reviewed" }, [{ decision: "approved", created_at: "2026-11-24T10:00:00Z" }])).toBe("approved");
    expect(st({ id: "h1" }, { id: "s1", status: "completed" }, [])).toBe("approved");
  });
  it("Düzeltilecek when the teacher asked for a revision", () => {
    expect(st({ id: "h1" }, { id: "s1", status: "revision_requested" }, [{ decision: "revision", created_at: "2026-11-24T10:00:00Z" }])).toBe("revise");
  });
  it("Tekrar gönderildi when resubmitted after a revision review (not counted as done)", () => {
    const reviews = [{ decision: "revision", created_at: "2026-11-23T10:00:00Z" }];
    expect(st({ id: "h1" }, { id: "s1", status: "submitted" }, reviews)).toBe("resubmitted");
  });
  it("latest review wins: approved → revision → resubmitted", () => {
    const reviews = [
      { decision: "approved", created_at: "2026-11-20T10:00:00Z" },
      { decision: "revision", created_at: "2026-11-23T10:00:00Z" }
    ];
    expect(st({ id: "h1" }, { id: "s1", status: "submitted" }, reviews)).toBe("resubmitted");
  });
});

describe("countWeeklyStatuses", () => {
  it("counts each status; total excludes unassigned", () => {
    const c = app.call("countWeeklyStatuses", ["approved", "approved", "missing", "pending", "resubmitted", "revise", "unassigned"]);
    expect({ ...c }).toEqual({ total: 6, approved: 2, missing: 1, pending: 1, resubmitted: 1, revise: 1, unassigned: 1 });
  });
  it("empty list", () => {
    expect(app.call("countWeeklyStatuses", []).total).toBe(0);
  });
});

describe("week helpers", () => {
  it("rounds any day to the Monday of its week", () => {
    expect(app.call("weeklyHwWeekStart", "2026-11-23")).toBe("2026-11-23"); // Pazartesi
    expect(app.call("weeklyHwWeekStart", "2026-11-25")).toBe("2026-11-23");
    expect(app.call("weeklyHwWeekStart", "2026-11-29")).toBe("2026-11-23"); // Pazar
    expect(app.call("weeklyHwWeekStart", "2026-11-30")).toBe("2026-11-30");
  });
  it("formats the week range in Turkish style", () => {
    expect(app.call("formatWeekRangeTR", "2026-11-23")).toBe("23.11.2026 – 29.11.2026");
    expect(app.call("formatWeekRangeTR", "2026-12-28")).toBe("28.12.2026 – 03.01.2027");
  });
  it("normalizes titles for duplicate checks like the SQL rule (trim, single spaces, lower())", () => {
    expect(app.call("normalizeWeeklyHwTitle", "  Yasin   Suresi ")).toBe(app.call("normalizeWeeklyHwTitle", "yasin suresi"));
    // Locale'siz küçük harf: SQL lower() ile aynı ("KITAP" → "kitap", Türkçe "kıtap" değil).
    expect(app.call("normalizeWeeklyHwTitle", "KITAP")).toBe("kitap");
  });
});

describe("groupWeeklyAssignmentsByWeek", () => {
  it("newest week first, assignments in creation order", () => {
    const groups = app.call("groupWeeklyAssignmentsByWeek", [
      { id: "a1", week_start: "2026-11-09", created_at: "2026-11-09T08:00:00Z" },
      { id: "a2", week_start: "2026-11-23", created_at: "2026-11-24T08:00:00Z" },
      { id: "a3", week_start: "2026-11-16", created_at: "2026-11-16T08:00:00Z" },
      { id: "a4", week_start: "2026-11-23", created_at: "2026-11-23T08:00:00Z" }
    ]);
    expect(groups.map(g => g.weekStart)).toEqual(["2026-11-23", "2026-11-16", "2026-11-09"]);
    expect(groups[0].items.map(a => a.id)).toEqual(["a4", "a2"]);
  });
});
