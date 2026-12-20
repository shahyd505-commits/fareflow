// Minimal stand-in for supabase-js used in tests. All state lives in node via window.__db.
(() => {
  const call = (op, args) => window.__db(op, args);
  const SKEY = 'fareflow.auth';
  const sess = () => { try { return JSON.parse(localStorage.getItem(SKEY)); } catch { return null; } };
  const listeners = [];
  const wrap = p => p.then(r => r, e => ({ data: null, error: { message: e.message || String(e) } }));
  function builder(table) {
    const q = { table, filters: [], order: [], range: null, op: 'select', cols: '*', single: null, ret: false };
    const b = {
      select(c) { if (q.op === 'select') q.cols = c || '*'; else q.ret = true; return b; },
      eq(c, v) { q.filters.push(['eq', c, v]); return b; },
      gt(c, v) { q.filters.push(['gt', c, v]); return b; },
      order(c, o) { q.order.push([c, o?.ascending !== false]); return b; },
      range(a, z) { q.range = [a, z]; return b; },
      limit(n) { q.range = [0, n - 1]; return b; },
      update(v) { q.op = 'update'; q.values = v; return b; },
      upsert(v, o) { q.op = 'upsert'; q.values = Array.isArray(v) ? v : [v]; q.onConflict = o?.onConflict; return b; },
      single() { q.single = 'single'; return b; },
      maybeSingle() { q.single = 'maybe'; return b; },
      then(res, rej) { return wrap(call('query', { q, token: sess()?.access_token })).then(res, rej); },
    };
    return b;
  }
  const blobToUrl = blob => new Promise(r => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(blob); });
  window.supabase = { createClient: () => ({
    auth: {
      async getSession() { return { data: { session: sess() }, error: null }; },
      async signUp({ email, password, options }) {
        const r = await call('signUp', { email, password, meta: options?.data || {} });
        if (r.error) return { data: { user: null, session: null }, error: r.error };
        localStorage.setItem(SKEY, JSON.stringify(r.session)); return { data: { user: r.session.user, session: r.session }, error: null };
      },
      async signInWithPassword({ email, password }) {
        const r = await call('signIn', { email, password });
        if (r.error) return { data: {}, error: r.error };
        localStorage.setItem(SKEY, JSON.stringify(r.session)); return { data: { user: r.session.user, session: r.session }, error: null };
      },
      async signOut() { localStorage.removeItem(SKEY); listeners.forEach(f => f('SIGNED_OUT', null)); return { error: null }; },
      async updateUser({ password }) { return call('setPassword', { token: sess()?.access_token, password }); },
      async refreshSession() { return { data: {}, error: null }; },
      onAuthStateChange(f) { listeners.push(f); return { data: { subscription: { unsubscribe() {} } } }; },
    },
    from: builder,
    rpc: (fn, args) => wrap(call('rpc', { fn, args, token: sess()?.access_token })),
    storage: { from: bucket => ({
      async upload(path, blob) { return call('upload', { path, url: await blobToUrl(blob), size: blob.size, token: sess()?.access_token }); },
      async remove(paths) { return call('remove', { paths }); },
      async createSignedUrl(path) { return call('signed', { paths: [path] }).then(r => ({ data: r.data[0], error: null })); },
      async createSignedUrls(paths) { return call('signed', { paths }); },
    }) },
  }) };
})();
