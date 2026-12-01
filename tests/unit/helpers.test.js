// Pure helper functions that had no direct test yet. They are small, but many screens build on them,
// so a change in their behaviour should fail here first (with a clear message) instead of somewhere deep
// inside an integration test.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { loadApp } from "../helpers/loadApp.js";

let app;
beforeAll(async () => { app = await loadApp(); });
afterAll(() => app.close());
beforeEach(() => {
  app.window.localStorage.clear();
  app.window.location.hash = "";
});

describe("memorization levels (half steps, no upper cap)", () => {
  it.each([
    [0, 0], [3, 3], [5, 5], [7, 7], [12.3, 12.5], [-2, 0],
    [2.5, 2.5], [2.4, 2.5], [2.2, 2], [2.75, 3], [4.76, 5],
    ["3", 3], ["1.5", 1.5], ["", 0], [null, 0], [undefined, 0], ["abc", 0], [NaN, 0], [Infinity, 0]
  ])("clampMemLevel(%j) → %j", (input, expected) => {
    expect(app.call("clampMemLevel", input)).toBe(expected);
  });

  it("MEM_LEVEL_MAX is 5", () => {
    expect(app.g("MEM_LEVEL_MAX")).toBe(5);
  });

  it.each([
    [2.5, "2,5"], [3, "3"], [0, "0"], [9, "9"], ["x", "0"], [1.26, "1,5"]
  ])("formatMemLevel(%j) → %s (Turkish decimal comma)", (input, expected) => {
    expect(app.call("formatMemLevel", input)).toBe(expected);
  });
});

describe("memItemPayload", () => {
  it("builds the DB row: clamped levels, legacy solidity/last_read_date mirror the Arabic level", () => {
    const payload = app.call("memItemPayload", {
      id: "s1__fil", category: "Namaz Sure/Dua", title: "Fil Suresi",
      arabic_level: 3.5, arabic_last_date: "2026-11-20", turkish_level: 9, turkish_last_date: "", notes: undefined
    }, "s1");
    expect(payload).toMatchObject({
      id: "s1__fil", student_id: "s1", category: "Namaz Sure/Dua", title: "Fil Suresi",
      arabic_level: 3.5, arabic_last_date: "2026-11-20",
      turkish_level: 9, turkish_last_date: null,
      solidity: 4, last_read_date: "2026-11-20", notes: ""
    });
    expect(payload.updated_at).toBe(new app.window.Date().toISOString());
  });

  it("keeps levels above 5 but the legacy solidity column stays within 0..5", () => {
    const payload = app.call("memItemPayload", { id: "x", title: "T", category: "C", arabic_level: 12 }, "s1");
    expect(payload.arabic_level).toBe(12);
    expect(payload.solidity).toBe(5);
  });

  it("empty dates become null (the DB date column rejects '')", () => {
    const payload = app.call("memItemPayload", { id: "x", title: "T", category: "C" }, "s1");
    expect(payload.arabic_last_date).toBeNull();
    expect(payload.turkish_last_date).toBeNull();
    expect(payload.last_read_date).toBeNull();
    expect(payload.arabic_level).toBe(0);
    expect(payload.solidity).toBe(0);
  });

  it("isMemDbSaved: any error message means 'not saved'", () => {
    expect(app.call("isMemDbSaved", "")).toBe(true);
    expect(app.call("isMemDbSaved", null)).toBe(true);
    expect(app.call("isMemDbSaved", "column arabic_level does not exist")).toBe(false);
  });
});

describe("getNameInitials", () => {
  it.each([
    ["Ali Yılmaz", "AY"],
    ["ali", "A"],
    ["  ayşe   nur kaya ", "AK"],
    ["ismail özdemir", "İÖ"], // Turkish upper case: i → İ
    ["ali.veli@test.local", "AV"],
    ["", "?"],
    [null, "?"],
    ["@domain", "?"]
  ])("%j → %s", (name, expected) => {
    expect(app.call("getNameInitials", name)).toBe(expected);
  });
});

describe("normalizeSearchText (Turkish-insensitive search)", () => {
  it.each([
    ["İSMAİL", "ismail"],
    ["Işık", "isik".replace("s", "ş")], // ı → i, ş stays
    ["KUR'AN", "kur'an"],
    [null, ""],
    [42, "42"]
  ])("%j → %j", (input, expected) => {
    expect(app.call("normalizeSearchText", input)).toBe(expected);
  });

  it("dotted and dotless i match each other", () => {
    const n = s => app.call("normalizeSearchText", s);
    expect(n("Hümeze")).toBe(n("HÜMEZE"));
    expect(n("Fatiha")).toBe(n("FATİHA"));
    expect(n("ılık")).toBe(n("ILIK"));
  });
});

describe("jsAttr (safe values inside inline onclick handlers)", () => {
  it("quotes the value and HTML-escapes it", () => {
    expect(app.call("jsAttr", "abc")).toBe("&quot;abc&quot;");
    expect(app.call("jsAttr", "Kur'an")).toBe("&quot;Kur&#39;an&quot;");
    expect(app.call("jsAttr", null)).toBe("&quot;&quot;");
    expect(app.call("jsAttr", 5)).toBe("&quot;5&quot;");
  });

  it("round-trips through a real onclick attribute without breaking out", () => {
    const doc = app.document;
    const nasty = `O'Brien "x" </script><img src=x onerror=alert(1)>`;
    const host = doc.createElement("div");
    host.innerHTML = `<button onclick="window.__jsAttrResult = ${app.call("jsAttr", nasty)}">x</button>`;
    doc.body.appendChild(host);
    host.querySelector("button").click();
    expect(app.window.__jsAttrResult).toBe(nasty);
    expect(host.querySelector("img")).toBeNull();
    host.remove();
  });
});

describe("navigation helpers", () => {
  it.each([
    ["#o/odevler", { role: "o", key: "odevler" }],
    ["#s/cetele", { role: "s", key: "cetele" }],
    ["#x/odevler", null],
    ["#o/Odevler", null],
    ["#o/odevler/1", null],
    ["", null]
  ])("parseNavHash(%j)", (hash, expected) => {
    app.window.location.hash = hash;
    expect(app.call("parseNavHash")).toEqual(expected);
  });

  it.each([
    ["📚 Ödevler", { ico: "📚", text: "Ödevler" }],
    ["👩‍🏫 Öğretmen Ekle", { ico: "👩‍🏫", text: "Öğretmen Ekle" }],
    ["Ödevler", { ico: "", text: "Ödevler" }],
    ["", { ico: "", text: "" }],
    [null, { ico: "", text: "" }]
  ])("splitNavLabel(%j)", (label, expected) => {
    expect(app.call("splitNavLabel", label)).toEqual(expected);
  });

  it("every page label has an icon + text (the menu relies on it)", () => {
    for (const p of [...app.g("TEACHER_PAGE_ORDER"), ...app.g("STUDENT_PAGE_ORDER")]) {
      const { ico, text } = app.call("splitNavLabel", p.label);
      expect(ico, p.key).not.toBe("");
      expect(text, p.key).not.toBe("");
    }
  });

  it("page keys are unique and URL-hash friendly", () => {
    for (const order of [app.g("TEACHER_PAGE_ORDER"), app.g("STUDENT_PAGE_ORDER")]) {
      const keys = order.map(p => p.key);
      expect(new Set(keys).size).toBe(keys.length);
      keys.forEach(k => expect(k).toMatch(/^[a-z]+$/));
    }
  });

  it("every page's focusId exists in the page", () => {
    for (const p of [...app.g("TEACHER_PAGE_ORDER"), ...app.g("STUDENT_PAGE_ORDER")]) {
      if (p.focusId) expect(app.byId(p.focusId), `${p.key} → #${p.focusId}`).toBeTruthy();
    }
  });
});

describe("homework helpers", () => {
  it("hasRevisionMarker only matches the marker at the start", () => {
    const marker = app.g("REVISION_NOTE_MARKER");
    expect(app.call("hasRevisionMarker", marker + "tekrar yap")).toBe(true);
    expect(app.call("hasRevisionMarker", "not " + marker)).toBe(false);
    expect(app.call("hasRevisionMarker", null)).toBe(false);
    expect(app.call("hasRevisionMarker", 5)).toBe(false);
  });

  it.each([
    [null, 0],
    ["", 0],
    ["kein datum", 0],
    ["2026-11-25T10:00:00Z", Date.parse("2026-11-25T10:00:00Z")]
  ])("hwTimeValue(%j)", (input, expected) => {
    expect(app.call("hwTimeValue", input)).toBe(expected);
  });

  it("hwActivityTime is the newer of assignment and submission", () => {
    const hw = { assigned_at: "2026-11-20T10:00:00Z" };
    expect(app.call("hwActivityTime", hw, null)).toBe(Date.parse("2026-11-20T10:00:00Z"));
    expect(app.call("hwActivityTime", hw, { submitted_at: "2026-11-22T08:00:00Z" })).toBe(Date.parse("2026-11-22T08:00:00Z"));
    expect(app.call("hwActivityTime", { assigned_at: "2026-11-23T08:00:00Z" }, { submitted_at: "2026-11-22T08:00:00Z" })).toBe(Date.parse("2026-11-23T08:00:00Z"));
    expect(app.call("hwActivityTime", null, null)).toBe(0);
  });

  it("submissionSearchText contains answer, teacher note and file name but no attachment tags", () => {
    const text = app.call("submissionSearchText", {
      answer_text: "Cevabım burada",
      teacher_note: "Güzel olmuş",
      file_name: "odev.pdf"
    }, "done");
    expect(text).toContain("Cevabım burada");
    expect(text).toContain("Güzel olmuş");
    expect(text).toContain("odev.pdf");
    expect(app.call("submissionSearchText", null, "done")).toBe("");
  });

  it.each([
    ["2026-11-20", "due-late", "5 gün gecikti"],
    ["2026-11-24", "due-late", "1 gün gecikti"],
    ["2026-11-25", "due-soon", "Bugün son gün"],
    ["2026-11-26", "due-soon", "1 gün kaldı"],
    ["2026-11-27", "due-soon", "2 gün kaldı"],
    ["2026-11-30", "due-chip", "5 gün kaldı"]
  ])("dueDateChipHTML(%s) (today is 2026-11-25)", (due, cls, label) => {
    const html = app.call("dueDateChipHTML", due);
    expect(html).toContain(cls);
    expect(html).toContain(label);
  });

  it("dueDateChipHTML is empty without a valid date", () => {
    expect(app.call("dueDateChipHTML", "")).toBe("");
    expect(app.call("dueDateChipHTML", null)).toBe("");
    expect(app.call("dueDateChipHTML", "kaputt")).toBe("");
  });

  it("getReviewScopeKey is stable per submission", () => {
    expect(app.call("getReviewScopeKey", 12)).toBe("rev_audio_12");
    expect(app.call("getReviewScopeKey", "abc")).toBe("rev_audio_abc");
  });
});

describe("audio & message helpers", () => {
  it.each([
    ["audio/mp4", "audio/mp4", "m4a"],
    ["audio/x-m4a", "audio/mp4", "m4a"],
    ["audio/ogg;codecs=opus", "audio/ogg", "ogg"],
    ["AUDIO/WEBM;codecs=opus", "audio/webm", "webm"],
    ["", "audio/webm", "webm"],
    [null, "audio/webm", "webm"]
  ])("normalizeAudioMimeAndExt(%j)", (mime, type, ext) => {
    expect(app.call("normalizeAudioMimeAndExt", mime)).toEqual({ type, ext });
  });

  it("formatMsgTime shows time only when the value has one", () => {
    const withTime = app.call("formatMsgTime", "2026-11-25T14:05:00");
    expect(withTime).toContain("14:05");
    const dateOnly = app.call("formatMsgTime", "2026-11-25");
    expect(dateOnly).toContain("2026");
    expect(dateOnly).not.toMatch(/\d\d:\d\d/);
    expect(app.call("formatMsgTime", "")).toBe("");
    expect(app.call("formatMsgTime", "kein datum")).toBe("kein datum");
  });

  it("msgText escapes and falls back", () => {
    expect(app.call("msgText", "<b>hi</b>")).toBe("<p>&lt;b&gt;hi&lt;/b&gt;</p>");
    expect(app.call("msgText", "", "yedek")).toBe("<p>yedek</p>");
    expect(app.call("msgText", null)).toBe("<p></p>");
  });
});
