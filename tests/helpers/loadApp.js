// Loads the real index.html into jsdom, with the Supabase CDN bundle replaced by
// tests/fake-supabase.js. The application code itself is executed unchanged.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { JSDOM, VirtualConsole } from "jsdom";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
// APP_HTML lets you run the suite against another copy of the page (e.g. a deliberately broken one
// to check that the tests catch regressions) without touching index.html.
const INDEX_HTML = readFileSync(process.env.APP_HTML || path.join(root, "index.html"), "utf8");
const FAKE_SUPABASE_SRC = readFileSync(path.join(root, "tests", "fake-supabase.js"), "utf8");

export const ANA_OGRETMEN_ID = "40b5f596-62ce-42f8-a84a-f66f2043339e";

/** Default fixed "now": Wednesday 2026-11-25 10:00 local time (TZ fixed in vitest config). */
export const DEFAULT_NOW = "2026-11-25T10:00:00";

function installFixedDate(win, nowIso) {
  const RealDate = win.Date;
  const fixed = new RealDate(nowIso).getTime();
  class FixedDate extends RealDate {
    constructor(...args) {
      if (args.length === 0) super(fixed);
      else super(...args);
    }
    static now() {
      return fixed;
    }
  }
  win.Date = FixedDate;
}

function installBrowserStubs(win, opts, log) {
  win.confirm = msg => {
    log.confirms.push(String(msg));
    return opts.confirm === undefined ? true : typeof opts.confirm === "function" ? opts.confirm(msg) : opts.confirm;
  };
  win.alert = msg => { log.alerts.push(String(msg)); };
  win.prompt = (msg, def) => {
    log.prompts.push(String(msg));
    return opts.prompt === undefined ? def ?? null : typeof opts.prompt === "function" ? opts.prompt(msg) : opts.prompt;
  };

  // Service worker HEAD check in DOMContentLoaded handler: report "not found".
  win.fetch = async () => ({ ok: false, status: 404 });

  win.requestAnimationFrame = cb => win.setTimeout(() => cb(Date.now()), 0);
  win.cancelAnimationFrame = id => win.clearTimeout(id);
  win.HTMLElement.prototype.scrollIntoView = function () {};
  win.HTMLMediaElement.prototype.play = function () { return Promise.resolve(); };
  win.HTMLMediaElement.prototype.pause = function () {};
  win.HTMLMediaElement.prototype.load = function () {};
  win.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} });

  let blobCounter = 0;
  log.blobs = [];
  win.URL.createObjectURL = blob => {
    const url = "blob:fake/" + ++blobCounter;
    log.blobs.push({ url, blob });
    return url;
  };
  win.URL.revokeObjectURL = () => {};

  // Notifications
  const NotificationStub = function (title, options) { log.notifications.push({ title, options }); };
  NotificationStub.permission = opts.notificationPermission || "default";
  NotificationStub.requestPermission = async () => NotificationStub.permission;
  win.Notification = NotificationStub;

  // Audio recording
  class MediaRecorderStub {
    constructor(stream, options) {
      this.stream = stream;
      this.mimeType = (options && options.mimeType) || "audio/webm";
      this.state = "inactive";
      this.ondataavailable = null;
      this.onstop = null;
    }
    start() { this.state = "recording"; }
    stop() {
      this.state = "inactive";
      const blob = new win.Blob(["fake-audio"], { type: this.mimeType });
      if (this.ondataavailable) this.ondataavailable({ data: blob });
      if (this.onstop) this.onstop();
    }
    static isTypeSupported() { return true; }
  }
  win.MediaRecorder = MediaRecorderStub;
  Object.defineProperty(win.navigator, "mediaDevices", {
    configurable: true,
    value: {
      getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] })
    }
  });
}

/**
 * @param {object} [opts]
 * @param {object} [opts.seed]   fake supabase seed: { tables, users, session }
 * @param {object} [opts.localStorage]  key -> value (objects are JSON.stringified)
 * @param {string|null} [opts.now]  fixed local date-time; null disables date freezing
 * @param {boolean|function} [opts.confirm]  return value of window.confirm
 */
export async function loadApp(opts = {}) {
  const log = { alerts: [], confirms: [], prompts: [], notifications: [], errors: [], blobs: [] };
  const virtualConsole = new VirtualConsole();
  virtualConsole.on("jsdomError", e => log.errors.push(e));
  // Uncomment for debugging: virtualConsole.forwardTo(console);

  // Strip the CDN script (jsdom would not load it anyway, but keep intent explicit).
  const html = INDEX_HTML.replace(/<script src="https:\/\/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js@2"><\/script>/, "");

  const dom = new JSDOM(html, {
    url: "http://localhost:8080/index.html",
    runScripts: "dangerously",
    pretendToBeVisual: true,
    virtualConsole,
    beforeParse(win) {
      if (opts.now !== null) installFixedDate(win, opts.now || DEFAULT_NOW);
      installBrowserStubs(win, opts, log);
      for (const [k, v] of Object.entries(opts.localStorage || {})) {
        win.localStorage.setItem(k, typeof v === "string" ? v : JSON.stringify(v));
      }
      win.__FAKE_SUPABASE_SEED__ = opts.seed || {};
      win.eval(FAKE_SUPABASE_SRC);
    }
  });

  const win = dom.window;
  const doc = win.document;

  // Wait for DOMContentLoaded and the app's async session-restore handler.
  if (doc.readyState === "loading") {
    await new Promise(r => doc.addEventListener("DOMContentLoaded", r, { once: true }));
  }
  await flush(win);

  const app = {
    dom,
    window: win,
    document: doc,
    fake: win.__fakeDb,
    log,
    /** Read a top-level const/let binding of the app script, e.g. g("aktifOgrenciId") */
    g: name => win.eval(name),
    /** Assign a top-level let binding of the app script, e.g. setVar("seciliSinifId", "c1") */
    setVar(name, value) {
      win.__testTmp = value;
      win.eval(`${name} = window.__testTmp`);
      delete win.__testTmp;
    },
    /** Call a global app function */
    call: (name, ...args) => win[name](...args),
    $: sel => doc.querySelector(sel),
    $$: sel => Array.from(doc.querySelectorAll(sel)),
    byId: id => doc.getElementById(id),
    set(id, value) {
      const el = doc.getElementById(id);
      if (!el) throw new Error("No element #" + id);
      if (el.type === "checkbox") el.checked = !!value;
      else el.value = value;
      el.dispatchEvent(new win.Event("input", { bubbles: true }));
      el.dispatchEvent(new win.Event("change", { bubbles: true }));
      return el;
    },
    text: id => (doc.getElementById(id)?.textContent || "").trim(),
    visible(id) {
      const el = doc.getElementById(id);
      return !!el && el.style.display !== "none" && !el.hidden;
    },
    flush: () => flush(win),
    close: () => win.close()
  };
  return app;
}

/** Let pending promises + 0ms timers run (several rounds for chained awaits). */
export async function flush(win, rounds = 20) {
  for (let i = 0; i < rounds; i++) {
    await new Promise(r => win.setTimeout(r, 0));
  }
}
