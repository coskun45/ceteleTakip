import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { loadApp } from "../helpers/loadApp.js";

let app;
beforeAll(async () => { app = await loadApp(); });
afterAll(() => app.close());

const MB = 1024 * 1024;
const file = (name, type, size) => {
  const f = new app.window.File(["x"], name, { type });
  Object.defineProperty(f, "size", { value: size });
  return f;
};

describe("validateReviewMediaFile", () => {
  const v = (...a) => app.call("validateReviewMediaFile", ...a);
  it("accepts allowed photos and videos within limits", () => {
    expect(v("image", file("a.jpg", "image/jpeg", 2 * MB), 0)).toBe("");
    expect(v("image", file("a.heic", "", 3 * MB), 9)).toBe("");
    expect(v("video", file("v.mov", "video/quicktime", 50 * MB), 2)).toBe("");
  });
  it("rejects wrong type, too large, too many, empty", () => {
    expect(v("image", file("v.mp4", "video/mp4", 1), 0)).toContain("bir fotoğraf değil");
    expect(v("video", file("a.jpg", "image/jpeg", 1), 0)).toContain("bir video değil");
    expect(v("image", file("a.png", "image/png", 16 * MB), 0)).toContain("15 MB'tan büyük");
    expect(v("video", file("v.mp4", "video/mp4", 50 * MB + 1), 0)).toContain("50 MB'tan büyük");
    expect(v("image", file("a.jpg", "image/jpeg", 10), 10)).toBe("En fazla 10 fotoğraf eklenebilir.");
    expect(v("image", file("a.jpg", "image/jpeg", 0), 0)).toContain("boş");
  });
  it("formats sizes in Turkish", () => {
    expect(app.call("formatBytesTR", 1536 * 1024)).toBe("1,5 MB");
    expect(app.call("formatBytesTR", 72 * MB)).toBe("72 MB");
    expect(app.call("formatBytesTR", 2048)).toBe("2 KB");
  });
});

describe("uploadFileWithProgress", () => {
  function stubXhr({ status = 200, body = "{}", progress = [0.25, 1] } = {}) {
    const sent = [];
    class FakeXhr {
      constructor() { this.headers = {}; this.upload = {}; }
      open(method, url) { this.method = method; this.url = url; }
      setRequestHeader(k, v) { this.headers[k] = v; }
      send(blob) {
        sent.push(this);
        progress.forEach(p => this.upload.onprogress && this.upload.onprogress({ lengthComputable: true, loaded: p * 100, total: 100 }));
        this.status = status;
        this.responseText = body;
        if (status === 0) this.onerror(); else this.onload();
      }
    }
    app.window.XMLHttpRequest = FakeXhr;
    return sent;
  }
  const withSession = () => { app.g("db").auth.getSession = async () => ({ data: { session: { access_token: "tok" } } }); };

  it("large files go through XHR to the private bucket with the user's token and report progress", async () => {
    withSession();
    const sent = stubXhr();
    const seen = [];
    await app.call("uploadFileWithProgress", "s/stu 1/odev_degerlendirme/r1/video_1.mp4", file("v.mp4", "video/mp4", 5 * MB), "video/mp4", p => seen.push(p));
    expect(sent).toHaveLength(1);
    expect(sent[0].method).toBe("POST");
    expect(sent[0].url).toBe(app.g("SUPABASE_URL") + "/storage/v1/object/ogrenci-dosyalari/s/stu%201/odev_degerlendirme/r1/video_1.mp4");
    expect(sent[0].headers.Authorization).toBe("Bearer tok");
    expect(sent[0].headers["x-upsert"]).toBe("false");
    expect(sent[0].headers["Content-Type"]).toBe("video/mp4");
    expect(seen).toEqual([0.25, 1, 1]);
  });

  it("turns server and network errors into clear messages", async () => {
    withSession();
    stubXhr({ status: 413, body: JSON.stringify({ message: "The object exceeded the maximum allowed size" }) });
    await expect(app.call("uploadFileWithProgress", "s/x/y/z.mp4", file("v.mp4", "video/mp4", 5 * MB), "video/mp4"))
      .rejects.toThrow("Dosya sunucunun kabul ettiği boyuttan büyük (en fazla 50 MB).");
    stubXhr({ status: 0 });
    await expect(app.call("uploadFileWithProgress", "s/x/y/z.mp4", file("v.mp4", "video/mp4", 5 * MB), "video/mp4"))
      .rejects.toThrow("İnternet bağlantısı kesildi");
    stubXhr({ status: 403, body: JSON.stringify({ message: "new row violates row-level security policy" }) });
    await expect(app.call("uploadFileWithProgress", "s/x/y/z.mp4", file("v.mp4", "video/mp4", 5 * MB), "video/mp4"))
      .rejects.toThrow("yetkiniz yok");
  });

  it("small files use the regular supabase-js upload", async () => {
    const sent = stubXhr();
    await app.call("uploadFileWithProgress", "s/x/y/a.jpg", file("a.jpg", "image/jpeg", 1000), "image/jpeg");
    expect(sent).toHaveLength(0);
    expect(app.fake.state.storage["s/x/y/a.jpg"]).toBeTruthy();
  });
});
