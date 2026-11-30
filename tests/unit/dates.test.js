import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { loadApp } from "../helpers/loadApp.js";

// Fixed "now" = Wednesday 2026-11-25 (Europe/Berlin)
let app;
beforeAll(async () => { app = await loadApp(); });
afterAll(() => app.close());

describe("todayISO / addDaysISO", () => {
  it("todayISO returns local date as YYYY-MM-DD", () => {
    expect(app.call("todayISO")).toBe("2026-11-25");
  });

  it("addDaysISO adds and subtracts days, crossing month/year boundaries", () => {
    expect(app.call("addDaysISO", "2026-11-25", 1)).toBe("2026-11-26");
    expect(app.call("addDaysISO", "2026-11-30", 1)).toBe("2026-12-01");
    expect(app.call("addDaysISO", "2026-01-01", -1)).toBe("2025-12-31");
    expect(app.call("addDaysISO", "2024-02-28", 1)).toBe("2024-02-29"); // leap year
    expect(app.call("addDaysISO", "2026-03-28", 2)).toBe("2026-03-30"); // DST switch
  });
});

describe("getCurrentWeekBounds", () => {
  it("returns Monday..Sunday of the current week by default", () => {
    const w = app.call("getCurrentWeekBounds");
    expect(w.min).toBe("2026-11-23");
    expect(w.max).toBe("2026-11-29");
    expect(w.today).toBe("2026-11-25");
    expect(w.days.map(d => d.iso)).toEqual([
      "2026-11-23", "2026-11-24", "2026-11-25", "2026-11-26", "2026-11-27", "2026-11-28", "2026-11-29"
    ]);
    expect(w.days.map(d => d.label)).toEqual(["Pzt", "Sal", "Çar", "Per", "Cum", "Cmt", "Paz"]);
    expect(w.days[0].dayNum).toBe(23);
  });

  it("uses a reference date when given (Sunday belongs to the previous Monday)", () => {
    const w = app.call("getCurrentWeekBounds", "2026-11-29");
    expect(w.min).toBe("2026-11-23");
    expect(w.max).toBe("2026-11-29");
  });

  it("handles a Monday reference and weeks spanning months", () => {
    expect(app.call("getCurrentWeekBounds", "2026-11-30").min).toBe("2026-11-30");
    const w = app.call("getCurrentWeekBounds", "2026-12-31");
    expect(w.min).toBe("2026-12-28");
    expect(w.max).toBe("2027-01-03");
    // `today` is always the real current day, not the reference
    expect(w.today).toBe("2026-11-25");
  });
});

describe("clampDateToCurrentWeek", () => {
  it("returns the Monday of the given date's week", () => {
    expect(app.call("clampDateToCurrentWeek", "2026-11-27")).toBe("2026-11-23");
    expect(app.call("clampDateToCurrentWeek", "2026-11-10")).toBe("2026-11-09");
  });
  it("falls back to the current week when no date is given", () => {
    expect(app.call("clampDateToCurrentWeek", "")).toBe("2026-11-23");
  });
});

describe("formatDateTR", () => {
  it("formats ISO dates in Turkish locale", () => {
    expect(app.call("formatDateTR", "2026-11-25")).toBe("25.11.2026");
  });
  it("returns placeholder for empty value and echoes invalid input", () => {
    expect(app.call("formatDateTR", "")).toBe("Henüz okunmadı");
    expect(app.call("formatDateTR", null)).toBe("Henüz okunmadı");
    expect(app.call("formatDateTR", "geçersiz")).toBe("geçersiz");
  });
});

describe("normalizeAssignedDateKey", () => {
  it("extracts the YYYY-MM-DD prefix of timestamps", () => {
    expect(app.call("normalizeAssignedDateKey", "2026-11-25T08:30:00Z")).toBe("2026-11-25");
    expect(app.call("normalizeAssignedDateKey", "  2026-11-25 ")).toBe("2026-11-25");
  });
  it("returns 'tarihsiz' for empty and the raw string for unknown formats", () => {
    expect(app.call("normalizeAssignedDateKey", "")).toBe("tarihsiz");
    expect(app.call("normalizeAssignedDateKey", null)).toBe("tarihsiz");
    expect(app.call("normalizeAssignedDateKey", "25.11.2026")).toBe("25.11.2026");
  });
});

describe("computeStreakFromDates", () => {
  it("is 0 for empty / missing input", () => {
    expect(app.call("computeStreakFromDates", [])).toBe(0);
    expect(app.call("computeStreakFromDates", null)).toBe(0);
  });

  it("counts consecutive days ending today", () => {
    expect(app.call("computeStreakFromDates", ["2026-11-25", "2026-11-24", "2026-11-23"])).toBe(3);
  });

  it("counts a streak ending yesterday when today has no entry", () => {
    expect(app.call("computeStreakFromDates", ["2026-11-24", "2026-11-23"])).toBe(2);
  });

  it("is 0 when neither today nor yesterday has an entry", () => {
    expect(app.call("computeStreakFromDates", ["2026-11-22", "2026-11-21"])).toBe(0);
  });

  it("stops at the first gap and ignores duplicates/falsy values", () => {
    expect(app.call("computeStreakFromDates", ["2026-11-25", "2026-11-25", "", null, "2026-11-24", "2026-11-22"])).toBe(2);
  });
});
