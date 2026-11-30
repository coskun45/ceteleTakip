// Regression tests for the code-review fixes (role lookup errors, empty-class scope,
// DB-side revision marker, video/audio detection, recorder double-start, orphan uploads).
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { loadApp } from "../helpers/loadApp.js";
import { baseSeed, TEACHER } from "../helpers/fixtures.js";

let app;
beforeAll(async () => { app = await loadApp({ seed: baseSeed() }); });
afterAll(() => app.close());
beforeEach(() => app.window.localStorage.clear());

describe("getUserRoleFromDB", () => {
  it("returns the role when profiles has one", async () => {
    expect(await app.call("getUserRoleFromDB", TEACHER.id)).toBe("teacher");
  });
  it("returns null for a user with no role and no student row", async () => {
    expect(await app.call("getUserRoleFromDB", "nobody")).toBe(null);
  });
  it("reports a lookup failure instead of 'no role' when the query errors", async () => {
    app.fake.failNext("profiles", "network down");
    app.fake.failNext("students", "network down");
    expect(await app.call("getUserRoleFromDB", "nobody")).toBe(app.g("ROLE_LOOKUP_FAILED"));
  });
});

describe("getScopeStudentPool", () => {
  it("falls back to all students only when no class is selected", () => {
    app.setVar("tumOgrenciListesi", [{ id: "a" }, { id: "b" }]);
    app.setVar("gorunenOgrenciListesi", []);
    app.setVar("seciliSinifId", "ALL");
    expect(app.g("getScopeStudentPool()").length).toBe(2);
  });
  it("returns an empty pool for a selected empty class", () => {
    app.setVar("tumOgrenciListesi", [{ id: "a" }, { id: "b" }]);
    app.setVar("gorunenOgrenciListesi", []);
    app.setVar("seciliSinifId", "class-empty");
    expect(app.g("getScopeStudentPool()").length).toBe(0);
    app.setVar("seciliSinifId", "ALL");
  });
});

describe("DB-side revision marker", () => {
  it("marks a submitted row with the marker as needing revision on any device", () => {
    const marker = app.g("REVISION_NOTE_MARKER");
    const sub = { id: "s1", status: "submitted", teacher_note: marker + "Tekrar oku" };
    expect(app.call("isSubmissionNeedsRevision", sub)).toBe(true);
    expect(app.call("getRevisionNote", sub)).toBe("Tekrar oku");
  });
  it("does not treat a reviewed row as needing revision", () => {
    const marker = app.g("REVISION_NOTE_MARKER");
    expect(app.call("isSubmissionNeedsRevision", { id: "s2", status: "reviewed", teacher_note: marker + "x" })).toBe(false);
  });
  it("strips the marker for display", () => {
    expect(app.call("stripRevisionMarker", app.g("REVISION_NOTE_MARKER") + "Not")).toBe("Not");
    expect(app.call("stripRevisionMarker", "Not")).toBe("Not");
  });
});

describe("renderAttachmentsHTML media detection", () => {
  it("renders video/webm as a video player", async () => {
    const html = await app.call("renderAttachmentsHTML", { path: "x/ekran.webm", name: "ekran.webm", type: "video/webm" });
    expect(html).toContain("<video");
    expect(html).not.toContain("<audio");
  });
  it("renders a typeless .webm screen recording as video", async () => {
    const html = await app.call("renderAttachmentsHTML", { path: "x/ekran_kaydi_ders.webm", name: "ders.webm" });
    expect(html).toContain("<video");
  });
  it("renders a typeless student file named like a recording as video", async () => {
    const html = await app.call("renderAttachmentsHTML", { path: "x/screen_recording.webm", name: "screen_recording.webm" });
    expect(html).toContain("<video");
  });
  it("still renders the app's own typeless voice recordings as audio", async () => {
    const html = await app.call("renderAttachmentsHTML", { path: "x/ogretmen_ses_1_1.webm", name: "ogretmen_ses_1_1.webm" });
    expect(html).toContain("<audio");
  });
  it("renders audio/webm as audio", async () => {
    const html = await app.call("renderAttachmentsHTML", { path: "x/a.webm", name: "a.webm", type: "audio/webm" });
    expect(html).toContain("<audio");
  });
});

describe("recorder double-start guard", () => {
  it("starts only one microphone stream when the record button is pressed twice quickly", async () => {
    let calls = 0;
    const md = app.window.navigator.mediaDevices;
    const original = md.getUserMedia;
    md.getUserMedia = async () => { calls++; await new Promise(r => app.window.setTimeout(r, 5)); return { getTracks: () => [{ stop() {} }] }; };
    try {
      const p1 = app.call("sesKaydet");
      const p2 = app.call("sesKaydet");
      await Promise.all([p1, p2]);
      expect(calls).toBe(1);
      app.call("sesDurdur");
    } finally {
      md.getUserMedia = original;
    }
  });
});

describe("mergeTeacherAudiosIntoSubmission", () => {
  it("returns false when the submission update fails", async () => {
    app.fake.failNext("homework_submissions", "rls denied", "update");
    const ok = await app.call("mergeTeacherAudiosIntoSubmission", "missing-sub", [{ path: "p/a.webm", name: "a.webm", type: "audio/webm" }]);
    expect(ok).toBe(false);
  });
  it("returns true when there is nothing to merge", async () => {
    expect(await app.call("mergeTeacherAudiosIntoSubmission", "s", [])).toBe(true);
  });
});
