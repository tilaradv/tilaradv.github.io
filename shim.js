/* Ponte entre os apps e o banco de dados (Supabase).
   Imita a mesma interface que os apps usavam dentro do Claude: claude.use('db'), claude.use('user')... */
(function () {
  var SB_URL = 'https://tkacqbteqwghyhosvuae.supabase.co';
  var SB_KEY = 'sb_publishable_zIhT15t-DtTMTTW9vbjdbQ_SxefCXxt';
  var APP = window.APP_ID;
  var sb = window.supabase.createClient(SB_URL, SB_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, storageKey: 'meus-apps-login' }
  });
  window.__sb = sb;

  /* ---------------- login ---------------- */
  var liberar, pronto = new Promise(function (r) { liberar = r; });
  function css() {
    var s = document.createElement('style');
    s.textContent = '#ma-login{position:fixed;inset:0;z-index:99999;background:#f3f3f6;display:flex;align-items:center;justify-content:center;padding:24px;font:16px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:#18181b}' +
      '#ma-login form{background:#fff;border-radius:18px;padding:26px 22px;width:100%;max-width:380px;display:flex;flex-direction:column;gap:12px;box-shadow:0 10px 40px rgba(0,0,0,.08)}' +
      '#ma-login h2{margin:0;font-size:22px}#ma-login p{margin:0;color:#71717a;font-size:14px}' +
      '#ma-login input{font:inherit;font-size:16px;padding:13px 14px;border:1.5px solid #dcdae2;border-radius:12px;width:100%;box-sizing:border-box;background:#fff;color:#18181b}' +
      '#ma-login button{font:inherit;font-weight:700;border:0;border-radius:12px;padding:14px;cursor:pointer}' +
      '#ma-login .ok{background:#d63fe0;color:#fff}#ma-login .sec{background:none;color:#7a1584;padding:6px}' +
      '#ma-login .msg{min-height:20px;color:#a3382f;font-size:14px;font-weight:600}' +
      '#ma-login .msg.bom{color:#1c6b2a}';
    document.head.appendChild(s);
  }
  function telaLogin() {
    if (document.getElementById('ma-login')) return;
    css();
    var d = document.createElement('div');
    d.id = 'ma-login';
    d.innerHTML = '<form autocomplete="on"><h2>Entrar nos seus apps</h2>' +
      '<p>Use o seu e-mail e a sua senha. Você entra uma vez em cada aparelho e fica conectada.</p>' +
      '<input type="email" id="ma-email" placeholder="E-mail" autocomplete="username" required>' +
      '<input type="password" id="ma-senha" placeholder="Senha" autocomplete="current-password" required minlength="6">' +
      '<div class="msg" id="ma-msg"></div>' +
      '<button type="submit" class="ok" id="ma-entrar">Entrar</button>' +
      '<button type="button" class="sec" id="ma-criar">Primeiro acesso: criar minha senha</button></form>';
    document.body.appendChild(d);
    var msg = function (t, bom) { var m = document.getElementById('ma-msg'); m.textContent = t; m.className = 'msg' + (bom ? ' bom' : ''); };
    d.querySelector('form').addEventListener('submit', async function (e) {
      e.preventDefault();
      msg('Entrando...', true);
      var r = await sb.auth.signInWithPassword({ email: val('ma-email'), password: val('ma-senha') });
      if (r.error) {
        var t = String(r.error.message || '');
        if (/confirm/i.test(t)) msg('Seu acesso ainda não foi liberado. Avise a Claude que você criou a senha.');
        else msg('E-mail ou senha não conferem. Tente de novo.');
        return;
      }
      fechar();
    });
    document.getElementById('ma-criar').addEventListener('click', async function () {
      var em = val('ma-email'), se = val('ma-senha');
      if (!em || se.length < 6) { msg('Preencha o e-mail e uma senha com pelo menos 6 caracteres, depois toque aqui de novo.'); return; }
      msg('Criando...', true);
      var r = await sb.auth.signUp({ email: em, password: se });
      if (r.error) { msg(/registered|exists/i.test(r.error.message) ? 'Esse e-mail já tem senha. Toque em Entrar.' : 'Não foi possível criar agora. Tente de novo.'); return; }
      if (r.data && r.data.session) { fechar(); return; }
      msg('Senha criada! Agora avise a Claude para liberar o seu acesso. Depois é só tocar em Entrar.', true);
    });
  }
  function val(id) { return (document.getElementById(id).value || '').trim(); }
  function fechar() { var d = document.getElementById('ma-login'); if (d) d.remove(); }

  async function verificar() {
    var s = await sb.auth.getSession();
    if (s.data && s.data.session) { liberar(); return; }
    var go = function () { telaLogin(); };
    if (document.body) go(); else document.addEventListener('DOMContentLoaded', go);
  }
  sb.auth.onAuthStateChange(function (ev, session) { if (session) { fechar(); liberar(); } });
  verificar();

  /* ---------------- banco ---------------- */
  var clone = function (o) { return o == null ? o : JSON.parse(JSON.stringify(o)); };
  var simples = function (o) { return o && typeof o === 'object' && !Array.isArray(o); };
  function mesclar(a, b) {
    var out = simples(a) ? clone(a) : {};
    Object.keys(b).forEach(function (k) {
      out[k] = (simples(b[k]) && simples(out[k])) ? mesclar(out[k], b[k]) : clone(b[k]);
    });
    return out;
  }
  function erro(e) { var x = new Error((e && e.message) || 'erro'); x.code = (e && e.code) || 'unavailable'; return x; }
  function novoId() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 10); }

  function snapDoc(id, data) {
    return { id: id, exists: data != null, data: function () { return clone(data); }, metadata: { fromCache: false } };
  }
  function snapCol(rows) {
    var docs = rows.map(function (r) { return snapDoc(r.id, r.data); });
    return { docs: docs, size: docs.length, empty: !docs.length, metadata: { fromCache: false },
      forEach: function (f) { docs.forEach(f); } };
  }

  async function lerCol(col, lim) {
    var q = sb.from('docs').select('id,data').eq('app', APP).eq('col', col).order('id');
    var r = await q.range(0, (lim || 5000) - 1);
    if (r.error) throw erro(r.error);
    return r.data;
  }
  async function lerDoc(col, id) {
    var r = await sb.from('docs').select('data').eq('app', APP).eq('col', col).eq('id', id).maybeSingle();
    if (r.error) throw erro(r.error);
    return r.data ? r.data.data : null;
  }
  async function gravar(col, id, data) {
    var r = await sb.from('docs').upsert({ app: APP, col: col, id: id, data: data, updated_at: new Date().toISOString() });
    if (r.error) throw erro(r.error);
    avisar(col);
  }
  async function apagar(col, id) {
    var r = await sb.from('docs').delete().eq('app', APP).eq('col', col).eq('id', id);
    if (r.error) throw erro(r.error);
    avisar(col);
  }

  /* ouvintes: recarregam depois de gravar, ao voltar para o app e a cada 20 s */
  var ouvintes = [];
  function avisar(col) { ouvintes.forEach(function (o) { if (o.col === col) o.rodar(); }); }
  function rodarTodos() { ouvintes.forEach(function (o) { o.rodar(); }); }
  setInterval(function () { if (document.visibilityState === 'visible') rodarTodos(); }, 20000);
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') rodarTodos(); });
  function ouvir(col, buscar, cb, falha) {
    var o = { col: col, vivo: true, ult: null };
    o.rodar = async function () {
      try {
        var s = await buscar();
        if (!o.vivo) return;
        var assinatura = JSON.stringify(s.__raw);
        if (assinatura === o.ult) return;
        o.ult = assinatura; cb(s.snap);
      } catch (e) { if (o.vivo && falha) falha(e); }
    };
    ouvintes.push(o); o.rodar();
    return function () { o.vivo = false; ouvintes = ouvintes.filter(function (x) { return x !== o; }); };
  }

  function docRef(col, id) {
    return {
      id: id,
      get: async function () { return snapDoc(id, await lerDoc(col, id)); },
      set: function (data) { return gravar(col, id, clone(data)); },
      update: async function (parcial) {
        var atual = await lerDoc(col, id);
        if (atual == null) { var e = new Error('não existe'); e.code = 'not_found'; throw e; }
        return gravar(col, id, mesclar(atual, parcial));
      },
      delete: function () { return apagar(col, id); },
      onSnapshot: function (cb, falha) {
        return ouvir(col, async function () { var d = await lerDoc(col, id); return { __raw: d, snap: snapDoc(id, d) }; }, cb, falha);
      }
    };
  }
  function colRef(col, lim) {
    return {
      id: col,
      doc: function (id) { return docRef(col, id == null ? novoId() : String(id)); },
      add: async function (data) { var id = novoId(); await gravar(col, id, clone(data)); return docRef(col, id); },
      limit: function (n) { return colRef(col, n); },
      get: async function () { return snapCol(await lerCol(col, lim)); },
      onSnapshot: function (cb, falha) {
        return ouvir(col, async function () { var r = await lerCol(col, lim); return { __raw: r, snap: snapCol(r) }; }, cb, falha);
      }
    };
  }
  var db = {
    collection: function (path) { return colRef(path); },
    doc: function (path) { var i = path.lastIndexOf('/'); return docRef(path.slice(0, i), path.slice(i + 1)); }
  };

  var downloads = {
    save: async function (o) {
      var url = URL.createObjectURL(o.data instanceof Blob ? o.data : new Blob([o.data]));
      var a = document.createElement('a'); a.href = url; a.download = o.filename || 'arquivo';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
    }
  };

  window.claude = {
    use: async function (nome) {
      await pronto;
      if (nome === 'db') return db;
      if (nome === 'user') return { id: async function () { return 'eu'; } };
      if (nome === 'downloads') return downloads;
      return null;
    }
  };
})();
