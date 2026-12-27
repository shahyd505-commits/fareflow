// In-memory fake of the Supabase backend (auth + tables + storage) with the same access rules.
module.exports = function makeServer() {
  const db = { users: [], profiles: [], records: [], user_settings: [], trips: [], photos: {}, online: true };
  let clock = Date.parse('2026-12-20T00:00:00Z');
  const now = () => new Date(clock += 7).toISOString();
  const who = t => db.users.find(u => (u.tokens || []).includes(t));
  const err = m => ({ data: null, error: { message: m } });
  function signIn({ email, password }) {
    const u = db.users.find(x => x.email === email && x.password === password);
    if (!u) return { error: { message: 'Invalid login credentials' } };
    const t = 'tok-' + Math.random().toString(36).slice(2); (u.tokens = u.tokens || []).push(t);
    return { session: { access_token: t, user: { id: u.id, email } } };
  }
  return {
    db,
    handle(op, a) {
      if (!db.online) throw new Error('Failed to fetch');
      if (op === 'signUp') {
        if (db.users.some(u => u.email === a.email)) return { error: { message: 'User already registered' } };
        const id = 'u' + (db.users.length + 1) + '-0000-0000-0000-000000000000';
        db.users.push({ id, email: a.email, password: a.password });
        db.profiles.push({ id, full_name: a.meta.full_name, mobile: a.meta.mobile, vehicle_number: a.meta.vehicle_number.toUpperCase(), vehicle_model: a.meta.vehicle_model || null, vehicle_color: a.meta.vehicle_color || null, vehicle_photo: null, is_admin: false, created_at: now(), last_seen_at: null });
        return signIn(a);
      }
      if (op === 'signIn') return signIn(a);
      const u = who(a.token);
      if (op === 'setPassword') { u.password = a.password; return { data: {}, error: null }; }
      if (op === 'upload') { if (!u || !a.path.startsWith(u.id + '/')) return err('denied'); db.photos[a.path] = a.url; return { data: { path: a.path }, error: null }; }
      if (op === 'remove') { a.paths.forEach(p => delete db.photos[p]); return { data: [], error: null }; }
      if (op === 'signed') return { data: a.paths.map(p => ({ path: p, signedUrl: db.photos[p] || null })), error: null };
      if (op === 'rpc') {
        const me = db.profiles.find(p => p.id === u?.id);
        if (!me?.is_admin) return err('Only admins can reset passwords');
        const t = db.users.find(x => x.id === a.args.target); t.password = a.args.new_password; return { data: null, error: null };
      }
      if (op === 'query') {
        const { q } = a; if (!u) return err('not authenticated');
        const admin = db.profiles.find(p => p.id === u.id)?.is_admin;
        let rows = db[q.table];
        const visible = r => q.table === 'profiles' ? (r.id === u.id || admin) : r.user_id === u.id;
        const match = r => visible(r) && q.filters.every(([f, c, v]) => f === 'eq' ? r[c] === v : r[c] > v);
        let out;
        if (q.op === 'select') {
          out = rows.filter(match);
          for (const [c, asc] of [...q.order].reverse()) out.sort((x, y) => (x[c] < y[c] ? -1 : x[c] > y[c] ? 1 : 0) * (asc ? 1 : -1));
          if (q.range) out = out.slice(q.range[0], q.range[1] + 1);
        } else if (q.op === 'update') {
          out = rows.filter(match); out.forEach(r => Object.assign(r, q.values));
        } else if (q.op === 'upsert') {
          out = q.values.map(v => {
            if (v.user_id !== u.id) throw new Error('row-level security');
            const key = q.table !== 'user_settings' ? r => r.user_id === v.user_id && r.id === v.id : r => r.user_id === v.user_id;
            let r = rows.find(key); const t = now();
            if (r) Object.assign(r, JSON.parse(JSON.stringify(v)), { updated_at: t }); else rows.push(r = { ...JSON.parse(JSON.stringify(v)), updated_at: t });
            return r;
          });
        }
        out = JSON.parse(JSON.stringify(out));
        if (q.single) { if (q.single === 'single' && out.length !== 1) return err('not single'); return { data: out[0] || null, error: null }; }
        return { data: out, error: null };
      }
      throw new Error('unknown op ' + op);
    },
  };
};
