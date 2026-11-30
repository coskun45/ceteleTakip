import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { loadApp } from "../helpers/loadApp.js";

const REV_KEY = "gelisim_takip_odev_duzeltme_v2";
let app;
beforeAll(async () => { app = await loadApp(); });
afterAll(() => app.close());
beforeEach(() => app.window.localStorage.clear());

const revMap = () => JSON.parse(app.window.localStorage.getItem(REV_KEY) || "{}");

describe("classifyHomeworkStatus", () => {
  it("todo when there is no submission", () => {
    expect(app.call("classifyHomeworkStatus", { id: "h1" }, null)).toBe("todo");
  });
  it("pending when submitted but not reviewed", () => {
    expect(app.call("classifyHomeworkStatus", {}, { id: "s1", status: "submitted" })).toBe("pending");
  });
  it("done when reviewed or completed", () => {
    expect(app.call("classifyHomeworkStatus", {}, { id: "s1", status: "reviewed" })).toBe("done");
    expect(app.call("classifyHomeworkStatus", {}, { id: "s1", status: "completed" })).toBe("done");
  });
  it("revise when status requests revision", () => {
    expect(app.call("classifyHomeworkStatus", {}, { id: "s1", status: "revision_requested" })).toBe("revise");
    expect(app.call("classifyHomeworkStatus", {}, { id: "s1", status: "needs_revision" })).toBe("revise");
  });
  it("revise when a local revision note exists for a pending submission", () => {
    app.call("markSubmissionForRevision", "s9", "Tekrar yaz");
    expect(app.call("classifyHomeworkStatus", {}, { id: "s9", status: "submitted" })).toBe("revise");
  });
});

describe("revision map (localStorage)", () => {
  it("markSubmissionForRevision stores by submission and by homework+student", () => {
    app.call("markSubmissionForRevision", "s1", "  Düzelt lütfen  ", "h1", "st1");
    const map = revMap();
    expect(map.sub_s1).toMatchObject({ needsRevision: true, note: "Düzelt lütfen" });
    expect(map.hw_h1_st1).toMatchObject({ needsRevision: true, note: "Düzelt lütfen" });
    expect(map.sub_s1.updatedAt).toBe("2026-11-25T09:00:00.000Z");
  });

  it("uses a default note when empty", () => {
    app.call("markSubmissionForRevision", "s2", "   ");
    expect(revMap().sub_s2.note).toBe("Öğretmen ödevini gözden geçirip düzeltmeni istedi.");
  });

  it("clearSubmissionRevision removes all related keys", () => {
    app.call("markSubmissionForRevision", "s1", "x", "h1", "st1");
    app.call("clearSubmissionRevision", "s1", "h1", "st1");
    expect(revMap()).toEqual({});
  });

  it("getRevisionEntry finds entry by submission id or homework+student", () => {
    app.call("markSubmissionForRevision", "old", "Not A", "h1", "st1");
    expect(app.call("getRevisionEntry", { id: "old" }).note).toBe("Not A");
    // new submission for same homework/student (no submitted_at) still matches
    expect(app.call("getRevisionEntry", { id: "new", homework_id: "h1", student_id: "st1" }).note).toBe("Not A");
    expect(app.call("getRevisionEntry", { id: "other" })).toBe(null);
    expect(app.call("getRevisionEntry", null)).toBe(null);
  });

  it("auto-clears the revision when the student resubmitted after it", () => {
    app.call("markSubmissionForRevision", "s1", "Not", "h1", "st1"); // updatedAt 09:00Z
    const resubmitted = { id: "s1", homework_id: "h1", student_id: "st1", submitted_at: "2026-11-25T09:10:00Z" };
    expect(app.call("getRevisionEntry", resubmitted)).toBe(null);
    expect(revMap()).toEqual({});
  });

  it("keeps the revision when submission is older than (or within 1.5s of) the revision", () => {
    app.call("markSubmissionForRevision", "s1", "Not");
    expect(app.call("getRevisionEntry", { id: "s1", submitted_at: "2026-11-25T09:00:01Z" })).not.toBe(null);
    expect(app.call("getRevisionEntry", { id: "s1", submitted_at: "2026-11-24T09:00:00Z" })).not.toBe(null);
  });

  it("isSubmissionNeedsRevision: reviewed/completed always false", () => {
    app.call("markSubmissionForRevision", "s1", "Not");
    expect(app.call("isSubmissionNeedsRevision", { id: "s1", status: "reviewed" })).toBe(false);
    expect(app.call("isSubmissionNeedsRevision", { id: "s1", status: "submitted" })).toBe(true);
    expect(app.call("isSubmissionNeedsRevision", null)).toBe(false);
  });

  it("getRevisionNote prefers local note, then teacher_note, then default", () => {
    app.call("markSubmissionForRevision", "s1", "Lokal not");
    expect(app.call("getRevisionNote", { id: "s1", teacher_note: "DB notu" })).toBe("Lokal not");
    expect(app.call("getRevisionNote", { id: "s2", teacher_note: "DB notu" })).toBe("DB notu");
    expect(app.call("getRevisionNote", { id: "s3" })).toBe("Lütfen ödevinizi kontrol edip düzelterek tekrar gönderin.");
  });

  it("survives corrupted localStorage", () => {
    app.window.localStorage.setItem(REV_KEY, "{bozuk json");
    expect(app.call("readRevisionMap")).toEqual({});
  });
});

describe("packAttachmentsTag / unpackAttachmentsTag", () => {
  const atts = [
    { path: "a/b.webm", name: "ses 1.webm", type: "audio/webm" },
    { path: "c/d.pdf", name: "ödev]].pdf", type: "application/pdf" }
  ];

  it("pack returns empty string for no attachments", () => {
    expect(app.call("packAttachmentsTag", "EKLER", [])).toBe("");
    expect(app.call("packAttachmentsTag", "EKLER", null)).toBe("");
  });

  it("round-trips text + attachments (also with ']]' inside JSON)", () => {
    const raw = "Cevabım burada" + app.call("packAttachmentsTag", "EKLER", atts);
    expect(raw).toBe("Cevabım burada\n[[EKLER:" + JSON.stringify(atts) + "]]");
    const res = app.call("unpackAttachmentsTag", "EKLER", raw);
    expect(res.cleanText).toBe("Cevabım burada");
    expect(res.attachments).toEqual(atts);
    expect(res.parseOk).toBe(true);
  });

  it("returns the text unchanged when the tag is missing", () => {
    expect(app.call("unpackAttachmentsTag", "EKLER", "  sadece metin ")).toEqual({
      cleanText: "sadece metin", attachments: [], parseOk: true
    });
    expect(app.call("unpackAttachmentsTag", "EKLER", null).cleanText).toBe("");
  });

  it("keeps text after the tag and only reads the requested tag", () => {
    const raw = "Önce" + app.call("packAttachmentsTag", "SES", [{ p: 1 }]) + " sonra";
    expect(app.call("unpackAttachmentsTag", "SES", raw)).toEqual({ cleanText: "Önce sonra", attachments: [{ p: 1 }], parseOk: true });
    expect(app.call("unpackAttachmentsTag", "EKLER", raw).attachments).toEqual([]);
  });

  it("reports parseOk=false for a broken tag", () => {
    const res = app.call("unpackAttachmentsTag", "EKLER", "Metin\n[[EKLER:{bozuk]]");
    expect(res.parseOk).toBe(false);
    expect(res.attachments).toEqual([]);
  });
});
