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

    class QueryBuilder {
      constructor(tableName) {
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

      _matches(row) { return this.filters.every(f => f.fn(row)); }

      _execute() {
        state.calls.push({
          type: "query",
          table: this.tableName,
          op: this.op,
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
          for (let i = rows.length - 1; i >= 0; i--) {
            if (this._matches(rows[i])) affected.unshift(rows.splice(i, 1)[0]);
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
        async signUp({ email, password }) {
          state.calls.push({ type: "auth", op: "signUp", email });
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
        from: name => new QueryBuilder(name),
        auth,
        storage,
        async rpc(fn, args) {
          state.calls.push({ type: "rpc", fn, args: clone(args) });
          const failure = takeFailure("rpc:" + fn, "rpc");
          if (failure) return { data: null, error: clone(failure) };
          const h = state.rpcHandlers[fn];
          return h ? h(args, state) : { data: null, error: null };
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
