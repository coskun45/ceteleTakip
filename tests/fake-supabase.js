/*
 * In-memory fake of the subset of supabase-js v2 used by index.html.
 *
 * Plain browser script (no imports) so the SAME file is used by:
 *   - jsdom integration/unit tests (injected via window.eval in tests/helpers/loadApp.js)
 *   - Playwright E2E tests (served instead of the supabase-js CDN bundle)
 *
 * Usage inside a page:
 *   window.__FAKE_SUPABASE_SEED__ = { tables: {...}, users: [...], session: {...} };
 *   <script src="fake-supabase.js"></script>   // defines window.supabase + window.__fakeDb
 */
(function (global) {
  "use strict";

  function clone(v) {
    return v === undefined ? undefined : JSON.parse(JSON.stringify(v));
  }

  function createFakeBackend(seed) {
    seed = seed || {};
    const state = {
      tables: clone(seed.tables || {}),
      users: clone(seed.users || []), // { id, email, password }
      initialSession: clone(seed.session || null),
      storage: {}, // path -> { size, contentType }
      calls: [], // every query/auth/rpc/storage call, for assertions
      failures: [], // { table, op, error } queued errors
      rpcHandlers: {},
      idCounter: 1
    };

    function nextId(table) {
      return table + "-" + state.idCounter++;
    }

    function table(name) {
      if (!state.tables[name]) state.tables[name] = [];
      return state.tables[name];
    }

    function takeFailure(tableName, op) {
      const idx = state.failures.findIndex(
        f => (f.table === tableName || f.table === "*") && (!f.op || f.op === op)
      );
      if (idx === -1) return null;
      return state.failures.splice(idx, 1)[0].error;
    }

    function cmp(a, b) {
      if (a === b) return 0;
      if (a === null || a === undefined) return -1;
      if (b === null || b === undefined) return 1;
      return a < b ? -1 : 1;
    }

    function project(row, cols) {
      if (!cols || cols.trim() === "*") return clone(row);
      const out = {};
      cols.split(",").map(c => c.trim()).filter(Boolean).forEach(c => {
        out[c] = row[c] === undefined ? null : clone(row[c]);
      });
      return out;
    }

    /*
     * Sınıf bazlı yetkinin (Supabase RLS) basit bir taklidi. Yalnızca seed'de teacher_class_access
     * tablosu varsa ve oturumdaki kullanıcı "teacher" rolündeyse uygulanır. Gerçek kurallar
     * supabase/migrations/20261205_class_based_access.sql içindedir ve supabase/tests/ ile test edilir.
     */
    const STUDENT_SCOPED = ["homeworks", "homework_submissions", "daily_activity_logs", "daily_activity_entries",
      "memorization_items", "memory_records", "student_activity_targets", "student_target_assignments",
      "student_weekly_target_snapshots", "weekly_goals", "general_knowledge", "homework_reviews", "homework_review_media"];
    const CLASS_SCOPED = ["lesson_materials", "lesson_notes", "lesson_sessions"];

    function rlsScope(uid) {
      if (!uid || !Array.isArray(state.tables.teacher_class_access)) return null;
      const prof = (state.tables.profiles || []).find(p => String(p.id) === String(uid));
      if (!prof || String(prof.role).toLowerCase() !== "teacher") return null;
      const classIds = new Set(prof.is_active === false ? [] : state.tables.teacher_class_access
        .filter(a => String(a.teacher_id) === String(uid)).map(a => String(a.class_id)));
      const studentIds = new Set((state.tables.class_students || [])
        .filter(m => classIds.has(String(m.class_id))).map(m => String(m.student_id)));
      return { classIds, studentIds };
    }

    function rlsVisible(tableName, row, scope) {
      if (!scope) return true;
      if (tableName === "teacher_classes") return scope.classIds.has(String(row.id));
      if (tableName === "class_students") return scope.classIds.has(String(row.class_id));
      if (tableName === "students") return scope.studentIds.has(String(row.id));
      if (STUDENT_SCOPED.includes(tableName)) return scope.studentIds.has(String(row.student_id));
      if (CLASS_SCOPED.includes(tableName)) return row.class_id != null && scope.classIds.has(String(row.class_id));
      // 20261209: haftalık ödev yalnızca sınıflarından birine yetkili öğretmene görünür.
      if (tableName === "homework_assignment_classes") return scope.classIds.has(String(row.class_id));
      if (tableName === "homework_assignments") {
        return (state.tables.homework_assignment_classes || []).some(ac =>
          String(ac.assignment_id) === String(row.id) && scope.classIds.has(String(ac.class_id)));
      }
      return true;
    }

    class QueryBuilder {
      constructor(tableName, getUid) {
        this.getUid = getUid || (() => null);
        this.tableName = tableName;
        this.op = "select";
        this.payload = null;
        this.options = {};
        this.cols = "*";
        this.returning = false;
        this.filters = [];
        this.orders = [];
        this.limitN = null;
        this.rangeArgs = null;
        this.singleMode = null; // "single" | "maybe"
      }

      select(cols, opts) {
        if (this.op === "select") {
          this.cols = cols || "*";
          this.options = opts || {};
        } else {
          this.returning = true;
          this.cols = cols || "*";
        }
        return this;
      }
      insert(rows, opts) { this.op = "insert"; this.payload = rows; this.options = opts || {}; return this; }
      upsert(rows, opts) { this.op = "upsert"; this.payload = rows; this.options = opts || {}; return this; }
      update(patch, opts) { this.op = "update"; this.payload = patch; this.options = opts || {}; return this; }
      delete(opts) { this.op = "delete"; this.options = opts || {}; return this; }

      _f(fn, desc) { this.filters.push({ fn, desc }); return this; }
      eq(c, v) { return this._f(r => r[c] === v || (r[c] != null && v != null && String(r[c]) === String(v)), ["eq", c, v]); }
      neq(c, v) { return this._f(r => !(r[c] === v || (r[c] != null && v != null && String(r[c]) === String(v))), ["neq", c, v]); }
      gt(c, v) { return this._f(r => r[c] != null && r[c] > v, ["gt", c, v]); }
      gte(c, v) { return this._f(r => r[c] != null && r[c] >= v, ["gte", c, v]); }
      lt(c, v) { return this._f(r => r[c] != null && r[c] < v, ["lt", c, v]); }
      lte(c, v) { return this._f(r => r[c] != null && r[c] <= v, ["lte", c, v]); }
      in(c, arr) {
        const set = (arr || []).map(String);
        return this._f(r => r[c] != null && set.includes(String(r[c])), ["in", c, arr]);
      }
      is(c, v) { return this._f(r => (v === null ? r[c] == null : r[c] === v), ["is", c, v]); }
      not(c, operator, v) {
        if (operator === "is") return this._f(r => (v === null ? r[c] != null : r[c] !== v), ["not", c, operator, v]);
        if (operator === "eq") return this._f(r => r[c] !== v, ["not", c, operator, v]);
        throw new Error("fake-supabase: unsupported not() operator " + operator);
      }
      match(obj) {
        Object.keys(obj || {}).forEach(k => this.eq(k, obj[k]));
        return this;
      }
      ilike(c, pattern) {
        const re = new RegExp("^" + String(pattern).replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/%/g, ".*") + "$", "i");
        return this._f(r => re.test(String(r[c] ?? "")), ["ilike", c, pattern]);
      }
      order(c, opts) { this.orders.push({ c, asc: !opts || opts.ascending !== false }); return this; }
      limit(n) { this.limitN = n; return this; }
      range(from, to) { this.rangeArgs = [from, to]; return this; }
      single() { this.singleMode = "single"; return this; }
      maybeSingle() { this.singleMode = "maybe"; return this; }

      then(resolve, reject) {
        let result;
        try {
          result = this._execute();
        } catch (e) {
          result = { data: null, error: { message: String(e && e.message || e) }, count: null };
        }
        return Promise.resolve(result).then(resolve, reject);
      }
      catch(reject) { return this.then(undefined, reject); }
      finally(fn) { return this.then(v => { fn(); return v; }, e => { fn(); throw e; }); }

      _matches(row) {
        if (this._scope === undefined) this._scope = rlsScope(this.getUid());
        return rlsVisible(this.tableName, row, this._scope) && this.filters.every(f => f.fn(row));
      }

      _execute() {
        state.calls.push({
          type: "query",
          table: this.tableName,
          op: this.op,
          cols: this.cols,
          payload: clone(this.payload),
          options: clone(this.options),
          filters: this.filters.map(f => f.desc)
        });

        const failure = takeFailure(this.tableName, this.op);
        if (failure) return { data: null, error: clone(failure), count: null };

        const rows = table(this.tableName);
        let affected = [];

        if (this.op === "select") {
          affected = rows.filter(r => this._matches(r));
        } else if (this.op === "insert") {
          const list = Array.isArray(this.payload) ? this.payload : [this.payload];
          // Gerçek tablodaki UNIQUE (class_id, student_id) kısıtı.
          const pairKey = r => String(r.class_id) + "|" + String(r.student_id);
          if (this.tableName === "class_students" && (
              list.some(p => rows.some(r => pairKey(r) === pairKey(p))) ||
              new Set(list.map(pairKey)).size !== list.length)) {
            return { data: null, error: { message: 'duplicate key value violates unique constraint "class_students_class_student_uniq"', code: "23505" }, count: null };
          }
          list.forEach(p => {
            const row = Object.assign({ id: nextId(this.tableName), created_at: new Date().toISOString() }, clone(p));
            rows.push(row);
            affected.push(row);
          });
        } else if (this.op === "upsert") {
          const list = Array.isArray(this.payload) ? this.payload : [this.payload];
          const keys = String(this.options.onConflict || "id").split(",").map(s => s.trim());
          list.forEach(p => {
            const existing = rows.find(r => keys.every(k => p[k] !== undefined && String(r[k]) === String(p[k])));
            if (existing) {
              if (!this.options.ignoreDuplicates) Object.assign(existing, clone(p));
              affected.push(existing);
            } else {
              const row = Object.assign({ id: nextId(this.tableName), created_at: new Date().toISOString() }, clone(p));
              rows.push(row);
              affected.push(row);
            }
          });
        } else if (this.op === "update") {
          rows.forEach(r => {
            if (this._matches(r)) {
              Object.assign(r, clone(this.payload));
              affected.push(r);
            }
          });
        } else if (this.op === "delete") {
          // 20261209 tetikleyicisi: haftalık ödeve bağlı satırı yalnızca yönetici silebilir.
          if (this.tableName === "homeworks" && !isAdminUid(this.getUid()) &&
              rows.some(r => r.assignment_id != null && this._matches(r))) {
            return { data: null, error: { message: "Haftalık takipteki ödev silinemez; Haftalık Takip sayfasından arşivleyin.", code: "42501" }, count: null };
          }
          for (let i = rows.length - 1; i >= 0; i--) {
            if (this._matches(rows[i])) affected.unshift(rows.splice(i, 1)[0]);
          }
          // 20261209: haftalık ödev silinince sınıf satırları da silinir (ON DELETE CASCADE).
          if (this.tableName === "homework_assignments" && affected.length) {
            const ids = new Set(affected.map(r => String(r.id)));
            const list = state.tables.homework_assignment_classes;
            if (Array.isArray(list)) for (let i = list.length - 1; i >= 0; i--) if (ids.has(String(list[i].assignment_id))) list.splice(i, 1);
          }
          // ON DELETE CASCADE: sınıf silinince üyelikler ve öğretmen yetkileri de silinir.
          if (this.tableName === "teacher_classes" && affected.length) {
            const ids = new Set(affected.map(r => String(r.id)));
            ["class_students", "teacher_class_access"].forEach(t => {
              const list = state.tables[t];
              if (!Array.isArray(list)) return;
              for (let i = list.length - 1; i >= 0; i--) if (ids.has(String(list[i].class_id))) list.splice(i, 1);
            });
          }
        }

        if (this.orders.length) {
          affected = affected.slice().sort((a, b) => {
            for (const o of this.orders) {
              const c = cmp(a[o.c], b[o.c]);
              if (c !== 0) return o.asc ? c : -c;
            }
            return 0;
          });
        }
        if (this.rangeArgs) affected = affected.slice(this.rangeArgs[0], this.rangeArgs[1] + 1);
        if (this.limitN != null) affected = affected.slice(0, this.limitN);

        const count = affected.length;
        const wantsData = this.op === "select" || this.returning;
        let data = wantsData ? affected.map(r => project(r, this.cols)) : null;

        if (this.op === "select" && this.options.head) data = null;

        if (this.singleMode) {
          if (!data || data.length === 0) {
            if (this.singleMode === "maybe") return { data: null, error: null, count };
            return { data: null, error: { message: "JSON object requested, multiple (or no) rows returned", code: "PGRST116" }, count };
          }
          if (data.length > 1) {
            return { data: null, error: { message: "JSON object requested, multiple (or no) rows returned", code: "PGRST116" }, count };
          }
          data = data[0];
        }
        return { data, error: null, count };
      }
    }

    function profileOf(uid) {
      return (table("profiles")).find(p => String(p.id) === String(uid));
    }
    function isAdminUid(uid) {
      const p = profileOf(uid);
      return !!p && String(p.role).toLowerCase() === "admin";
    }
    const DENIED = { data: null, error: { message: "permission denied", code: "42501" } };

    function addDays(iso, n) {
      const d = new Date(String(iso).slice(0, 10) + "T12:00:00Z");
      d.setUTCDate(d.getUTCDate() + n);
      return d.toISOString().slice(0, 10);
    }
    // ISO hafta başı (Pazartesi), SQL'deki isodow hesabıyla aynı.
    function weekStartOf(iso) {
      const d = new Date(String(iso).slice(0, 10) + "T12:00:00Z");
      const isodow = ((d.getUTCDay() + 6) % 7) + 1;
      return addDays(iso, -(isodow - 1));
    }

    // Yeni yetki RPC'lerinin sade karşılıkları (gerçekleri SQL migration'ında).
    const DEFAULT_RPC = {
      // 20261207_app_branding.sql → admin_set_app_icon karşılığı.
      admin_set_app_icon(args, st, uid) {
        if (!isAdminUid(uid)) return DENIED;
        const t = table("app_branding");
        if (!t.length) t.push({ id: 1, icon_version: 0, icon_paths: null, bg_color: null });
        const row = t[0];
        row.icon_version = (row.icon_version || 0) + 1;
        row.icon_paths = clone(args.p_icon_paths || null);
        row.bg_color = args.p_bg_color || null;
        row.updated_at = new Date().toISOString();
        row.updated_by = uid;
        return { data: row.icon_version, error: null };
      },
      // 20261206_homework_reviews.sql → teacher_submit_homework_review karşılığı.
      teacher_submit_homework_review(args, st, uid) {
        const prof = profileOf(uid);
        if (prof && String(prof.role).toLowerCase() === "student") return DENIED;
        const sub = table("homework_submissions").find(r => String(r.id) === String(args.p_submission_id));
        if (!sub) return { data: null, error: { message: "Ödev teslimi bulunamadı." } };
        const scope = rlsScope(uid);
        if (scope && !scope.studentIds.has(String(sub.student_id))) return DENIED;
        if (!["approved", "revision"].includes(args.p_decision)) return { data: null, error: { message: "Geçersiz karar." } };
        const prefix = "s/" + sub.student_id + "/odev_degerlendirme/" + args.p_review_id + "/";
        const media = args.p_media || [];
        for (const m of media) {
          if (!m.path || m.path.indexOf(prefix) !== 0 || m.path.length <= prefix.length) return { data: null, error: { message: "Geçersiz dosya yolu.", code: "42501" } };
          if (!["image", "audio", "video"].includes(m.kind)) return { data: null, error: { message: "Geçersiz dosya türü" } };
          if (/^image\/hei[cf]$/i.test(m.mime || "") || /\.(heic|heif)$/i.test(m.path)) return { data: null, error: { message: "HEIC fotoğraf kabul edilmez; JPG olarak gönderin." } };
        }
        const note = args.p_note && String(args.p_note).trim() ? String(args.p_note).trim() : null;
        table("homework_reviews").push({
          id: args.p_review_id, submission_id: sub.id, homework_id: sub.homework_id, student_id: sub.student_id,
          teacher_id: uid, teacher_name: (prof && prof.full_name) || "Öğretmen", decision: args.p_decision,
          points: args.p_points, note, submission_submitted_at: sub.submitted_at || null,
          created_at: new Date().toISOString()
        });
        media.forEach((m, i) => table("homework_review_media").push({
          id: nextId("homework_review_media"), review_id: args.p_review_id, student_id: sub.student_id,
          homework_id: sub.homework_id, teacher_id: uid, kind: m.kind, file_path: m.path, file_name: m.name || null,
          mime_type: m.mime || null, size_bytes: m.size == null ? null : m.size, sort_order: i, created_at: new Date().toISOString()
        }));
        Object.assign(sub, {
          status: args.p_decision === "approved" ? "reviewed" : "revision_requested",
          teacher_points: args.p_points,
          teacher_note: args.p_decision === "approved" ? note : (note || "Öğretmen ödevini inceledi ve düzeltme istedi.")
        });
        return { data: args.p_review_id, error: null };
      },
      teacher_register_student(args, st, uid) {
        const classIds = args.p_class_ids || [];
        if (!isAdminUid(uid) && !classIds.length) return { data: null, error: { message: "Öğrenciyi yetkili olduğunuz en az bir sınıfa eklemelisiniz." } };
        const profiles = table("profiles");
        const existing = profiles.find(p => p.id === args.p_user_id);
        if (existing) Object.assign(existing, { full_name: args.p_full_name, role: "student" });
        else profiles.push({ id: args.p_user_id, full_name: args.p_full_name, role: "student" });
        const sid = nextId("students");
        table("students").push({ id: sid, user_id: args.p_user_id, full_name: args.p_full_name, grade: args.p_grade, quran_level: args.p_level });
        classIds.forEach(cid => table("class_students").push({ id: nextId("class_students"), class_id: cid, student_id: sid }));
        return { data: sid, error: null };
      },
      admin_upsert_teacher_profile(args, st, uid) {
        if (!isAdminUid(uid)) return DENIED;
        const profiles = table("profiles");
        const existing = profiles.find(p => p.id === args.p_id);
        if (existing) Object.assign(existing, { full_name: args.p_full_name, role: "teacher", is_active: true });
        else profiles.push({ id: args.p_id, full_name: args.p_full_name, role: "teacher", is_active: true });
        return { data: null, error: null };
      },
      admin_set_teacher_classes(args, st, uid) {
        if (!isAdminUid(uid)) return DENIED;
        const acc = table("teacher_class_access");
        for (let i = acc.length - 1; i >= 0; i--) if (acc[i].teacher_id === args.p_teacher) acc.splice(i, 1);
        (args.p_class_ids || []).forEach(cid => acc.push({ teacher_id: args.p_teacher, class_id: cid }));
        return { data: null, error: null };
      },
      admin_set_teacher_active(args, st, uid) {
        if (!isAdminUid(uid)) return DENIED;
        const p = profileOf(args.p_teacher);
        if (!p) return { data: null, error: { message: "Öğretmen bulunamadı." } };
        p.is_active = !!args.p_active;
        if (!args.p_active) {
          const acc = table("teacher_class_access");
          for (let i = acc.length - 1; i >= 0; i--) if (acc[i].teacher_id === args.p_teacher) acc.splice(i, 1);
        }
        return { data: null, error: null };
      },
      admin_list_teachers(args, st, uid) {
        if (!isAdminUid(uid)) return { data: [], error: null };
        const data = table("profiles")
          .filter(p => ["teacher", "admin"].includes(String(p.role).toLowerCase()))
          .map(p => ({
            id: p.id, full_name: p.full_name, role: p.role, is_active: p.is_active !== false,
            email: (state.users.find(u => u.id === p.id) || {}).email || null,
            class_ids: table("teacher_class_access").filter(a => a.teacher_id === p.id).map(a => a.class_id)
          }));
        return { data: clone(data), error: null };
      },
      // Öğrenciyi sınıfa ekler; diğer sınıf üyeliklerine dokunmaz (öğrenci birden çok sınıfta olabilir).
      teacher_add_student_to_class(args, st, uid) {
        const scope = rlsScope(uid);
        const cid = String(args.p_class_id), sid = String(args.p_student_id);
        if (scope && (!scope.classIds.has(cid) || !scope.studentIds.has(sid))) return DENIED;
        if (!table("teacher_classes").some(c => String(c.id) === cid)) return { data: null, error: { message: "Sınıf bulunamadı." } };
        if (!table("students").some(s => String(s.id) === sid)) return { data: null, error: { message: "Öğrenci bulunamadı." } };
        const cs = table("class_students");
        if (!cs.some(m => String(m.student_id) === sid && String(m.class_id) === cid)) {
          cs.push({ id: nextId("class_students"), class_id: cid, student_id: sid });
        }
        return { data: null, error: null };
      },
      // p_from_class_id verilirse yalnızca o sınıftan çıkarır; verilmezse (eski istemci) diğer tüm sınıflardan.
      teacher_move_student_class(args, st, uid) {
        const scope = rlsScope(uid);
        const cid = String(args.p_class_id), sid = String(args.p_student_id);
        const from = args.p_from_class_id == null ? null : String(args.p_from_class_id);
        if (scope && (!scope.classIds.has(cid) || !scope.studentIds.has(sid))) return DENIED;
        if (scope && from && !scope.classIds.has(from)) return DENIED;
        const cs = table("class_students");
        for (let i = cs.length - 1; i >= 0; i--) {
          if (String(cs[i].student_id) !== sid || String(cs[i].class_id) === cid) continue;
          if (from === null || String(cs[i].class_id) === from) cs.splice(i, 1);
        }
        if (!cs.some(m => String(m.student_id) === sid && String(m.class_id) === cid)) {
          cs.push({ id: nextId("class_students"), class_id: cid, student_id: sid });
        }
        return { data: null, error: null };
      },
      teacher_delete_student(args, st, uid) {
        if (!isAdminUid(uid)) return DENIED;
        const sid = String(args.p_student_id);
        const list = table("students");
        const i = list.findIndex(r => String(r.id) === sid);
        if (i >= 0) list.splice(i, 1);
        const cs = table("class_students");
        for (let j = cs.length - 1; j >= 0; j--) if (String(cs[j].student_id) === sid) cs.splice(j, 1);
        return { data: null, error: null };
      },
      // 20261209_weekly_homework_tracking.sql → haftalık ödev RPC'leri.
      teacher_create_weekly_homework(args, st, uid) {
        const prof = profileOf(uid);
        if (!prof || String(prof.role).toLowerCase() === "student") return DENIED;
        const title = String(args.p_title || "").trim();
        if (!title) return { data: null, error: { message: "Ödev başlığı gerekli." } };
        if (!args.p_week_start) return { data: null, error: { message: "Ödevin verildiği hafta gerekli." } };
        const week = weekStartOf(args.p_week_start);
        if (args.p_due_date && args.p_due_date < week) return { data: null, error: { message: "Son teslim tarihi haftanın başlangıcından önce olamaz." } };
        const classIds = Array.from(new Set((args.p_class_ids || []).map(String).filter(Boolean)));
        if (!classIds.length) return { data: null, error: { message: "En az bir sınıf seçin." } };
        const assignments = table("homework_assignments");
        if (args.p_request_id) {
          const same = assignments.find(a => a.client_request_id === args.p_request_id);
          if (same) return { data: same.id, error: null };
        }
        const scope = rlsScope(uid);
        for (const cid of classIds) {
          if (scope && !scope.classIds.has(cid)) return { data: null, error: { message: "Bu sınıfa ödev verme yetkiniz yok.", code: "42501" } };
          if (!table("teacher_classes").some(c => String(c.id) === cid)) return { data: null, error: { message: "Sınıf bulunamadı." } };
        }
        const norm = s => String(s || "").trim().replace(/\s+/g, " ").toLowerCase();
        const acs = table("homework_assignment_classes");
        const dup = assignments.some(a => !a.archived_at && a.week_start === week && norm(a.title) === norm(title) &&
          acs.some(ac => ac.assignment_id === a.id && classIds.includes(String(ac.class_id))));
        if (dup) return { data: null, error: { message: "Bu hafta seçilen sınıfa aynı başlıklı ödev zaten verilmiş.", code: "23505" } };
        const id = nextId("homework_assignments");
        const today = new Date().toLocaleDateString("en-CA");
        assignments.push({
          id, title, description: args.p_description || "", week_start: week, week_end: addDays(week, 6),
          due_date: args.p_due_date || null, file_path: args.p_file_path || null, file_name: args.p_file_path ? (args.p_file_name || null) : null,
          created_by: uid, created_by_name: prof.full_name || "Öğretmen", client_request_id: args.p_request_id || null,
          created_at: new Date().toISOString(), archived_at: null, archived_by: null
        });
        classIds.forEach(cid => acs.push({ assignment_id: id, class_id: cid, class_name: (table("teacher_classes").find(c => String(c.id) === cid) || {}).name || null }));
        const assignedAt = today >= week && today <= addDays(week, 6) ? today : week;
        const seen = new Set();
        table("class_students").filter(m => classIds.includes(String(m.class_id))).forEach(m => {
          const sid = String(m.student_id);
          if (seen.has(sid)) return;
          seen.add(sid);
          table("homeworks").push({
            id: nextId("homeworks"), student_id: m.student_id, title, description: args.p_description || "",
            file_path: args.p_file_path || null, file_name: args.p_file_path ? (args.p_file_name || null) : null,
            assigned_at: assignedAt, due_date: args.p_due_date || null, assignment_id: id, class_id: String(m.class_id),
            created_at: new Date().toISOString()
          });
        });
        return { data: id, error: null };
      },
      teacher_assign_weekly_homework_missing(args, st, uid) {
        const prof = profileOf(uid);
        if (!prof || String(prof.role).toLowerCase() === "student") return DENIED;
        const a = table("homework_assignments").find(x => String(x.id) === String(args.p_assignment_id));
        if (!a) return { data: null, error: { message: "Haftalık ödev bulunamadı." } };
        const scope = rlsScope(uid);
        const classIds = table("homework_assignment_classes").filter(ac => ac.assignment_id === a.id).map(ac => String(ac.class_id))
          .filter(cid => !scope || scope.classIds.has(cid));
        if (!classIds.length) return DENIED;
        if (a.archived_at) return { data: null, error: { message: "Arşivlenmiş ödeve öğrenci eklenemez." } };
        const hws = table("homeworks");
        let n = 0;
        table("class_students").filter(m => classIds.includes(String(m.class_id))).forEach(m => {
          if (hws.some(h => h.assignment_id === a.id && String(h.student_id) === String(m.student_id))) return;
          hws.push({
            id: nextId("homeworks"), student_id: m.student_id, title: a.title, description: a.description,
            file_path: a.file_path, file_name: a.file_name, assigned_at: new Date().toLocaleDateString("en-CA"),
            due_date: a.due_date, assignment_id: a.id, class_id: String(m.class_id), created_at: new Date().toISOString()
          });
          n++;
        });
        return { data: n, error: null };
      },
      teacher_set_weekly_homework_archived(args, st, uid) {
        const prof = profileOf(uid);
        if (!prof || String(prof.role).toLowerCase() === "student") return DENIED;
        const a = table("homework_assignments").find(x => String(x.id) === String(args.p_assignment_id));
        if (!a) return { data: null, error: { message: "Haftalık ödev bulunamadı." } };
        const scope = rlsScope(uid);
        const classIds = table("homework_assignment_classes").filter(ac => ac.assignment_id === a.id).map(ac => String(ac.class_id));
        const allowed = !scope || classIds.every(c => scope.classIds.has(c)) ||
          (a.created_by === uid && classIds.some(c => scope.classIds.has(c)));
        if (!allowed) return DENIED;
        a.archived_at = args.p_archived === false ? null : (a.archived_at || new Date().toISOString());
        a.archived_by = args.p_archived === false ? null : (a.archived_by || uid);
        return { data: null, error: null };
      },
      admin_set_class_id(args, st, uid) {
        if (!isAdminUid(uid)) return DENIED;
        const row = table(args.p_table).find(r => String(r.id) === String(args.p_id));
        if (row) row.class_id = args.p_class_id;
        return { data: null, error: null };
      }
    };

    function createClient(url, key, options) {
      const persist = !(options && options.auth && options.auth.persistSession === false);
      let session = persist ? clone(state.initialSession) : null;
      const listeners = [];

      function setSession(s) {
        session = s;
        listeners.forEach(cb => { try { cb(s ? "SIGNED_IN" : "SIGNED_OUT", s); } catch (e) { /* ignore */ } });
      }

      const auth = {
        async signInWithPassword({ email, password }) {
          state.calls.push({ type: "auth", op: "signInWithPassword", email });
          const user = state.users.find(u => u.email === email);
          if (!user || user.password !== password) {
            return { data: { user: null, session: null }, error: { message: "Invalid login credentials" } };
          }
          const s = { access_token: "fake-token-" + user.id, user: { id: user.id, email: user.email } };
          setSession(s);
          return { data: { user: s.user, session: s }, error: null };
        },
        async signUp({ email, password, options: signUpOptions }) {
          state.calls.push({ type: "auth", op: "signUp", email, metadata: clone(signUpOptions && signUpOptions.data) });
          if (state.users.some(u => u.email === email)) {
            return { data: { user: null, session: null }, error: { message: "User already registered" } };
          }
          const user = { id: "user-" + state.idCounter++, email, password };
          state.users.push(user);
          return { data: { user: { id: user.id, email }, session: null }, error: null };
        },
        async signOut() {
          state.calls.push({ type: "auth", op: "signOut" });
          setSession(null);
          return { error: null };
        },
        async getSession() {
          return { data: { session: clone(session) }, error: null };
        },
        async getUser() {
          return { data: { user: session ? clone(session.user) : null }, error: null };
        },
        onAuthStateChange(cb) {
          listeners.push(cb);
          return { data: { subscription: { unsubscribe() { const i = listeners.indexOf(cb); if (i >= 0) listeners.splice(i, 1); } } } };
        }
      };

      const storage = {
        from(bucket) {
          return {
            async upload(path, file, opts) {
              state.calls.push({ type: "storage", op: "upload", bucket, path });
              const failure = takeFailure("storage", "upload");
              if (failure) return { data: null, error: clone(failure) };
              state.storage[path] = { size: file && file.size, contentType: opts && opts.contentType };
              return { data: { path }, error: null };
            },
            async createSignedUrl(path, expires) {
              state.calls.push({ type: "storage", op: "createSignedUrl", bucket, path });
              return { data: { signedUrl: "https://fake.storage/signed/" + path }, error: null };
            },
            getPublicUrl(path) {
              return { data: { publicUrl: "https://fake.storage/public/" + path } };
            },
            async remove(paths) {
              state.calls.push({ type: "storage", op: "remove", bucket, paths: clone(paths) });
              (paths || []).forEach(p => delete state.storage[p]);
              return { data: paths, error: null };
            }
          };
        }
      };

      return {
        from: name => new QueryBuilder(name, () => session && session.user && session.user.id),
        auth,
        storage,
        async rpc(fn, args) {
          state.calls.push({ type: "rpc", fn, args: clone(args) });
          const failure = takeFailure("rpc:" + fn, "rpc");
          if (failure) return { data: null, error: clone(failure) };
          const h = state.rpcHandlers[fn] || DEFAULT_RPC[fn];
          return h ? h(args, state, session && session.user && session.user.id) : { data: null, error: null };
        }
      };
    }

    return {
      state,
      createClient,
      /** Queue an error for the next matching call. table "*" matches any; op optional. */
      failNext(tableName, error, op) {
        state.failures.push({ table: tableName, op, error: typeof error === "string" ? { message: error } : error });
      },
      rows(name) { return table(name); },
      /** Built-in RPC implementations, e.g. to wrap one in state.rpcHandlers. */
      defaultRpc: DEFAULT_RPC,
      queries(filter) {
        return state.calls.filter(c => c.type === "query" && Object.keys(filter || {}).every(k => c[k] === filter[k]));
      }
    };
  }

  global.createFakeSupabaseBackend = createFakeBackend;

  // Auto-install when a seed is present (browser / jsdom usage).
  if (global.__FAKE_SUPABASE_SEED__ !== undefined) {
    const backend = createFakeBackend(global.__FAKE_SUPABASE_SEED__);
    global.__fakeDb = backend;
    global.supabase = { createClient: backend.createClient };
  }
})(typeof window !== "undefined" ? window : globalThis);
