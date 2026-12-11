(() => {
  const D = document;
  const sc = D.currentScript || D.querySelector('script[data-tenant-id]') || D.scripts[D.scripts.length - 1];
  const attr = (k) => (sc && sc.getAttribute ? (sc.getAttribute(k) || '').trim() : '');
  const hex = (v, fb) => (typeof v === 'string' && /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(v.trim()) ? v.trim() : fb);
  const baseOf = (raw) => {
    const href = (typeof window !== 'undefined' && window.location && window.location.href) || 'https://localhost';
    const s = raw || (sc && sc.getAttribute && sc.getAttribute('src')) || '';
    if (!s) return '';
    try { const u = new URL(s, href); return u.protocol === 'http:' || u.protocol === 'https:' ? (raw ? (u.origin + u.pathname).replace(/\/+$/, '') : u.origin) : ''; } catch { return ''; }
  };

  const tid = attr('data-tenant-id'), oid = attr('data-org-id'), api = baseOf(attr('data-api-base'));
  const tAttr = attr('data-title'), embed = attr('data-embed') === '1' || attr('data-mode') === 'iframe';
  let brand = hex(attr('data-brand-color'), '#0f172a');

  const getSid = () => {
    try {
      const k = 'shac.concierge.sid.v1', c = sessionStorage.getItem(k);
      if (c) return c;
      const n = 'w_' + (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2));
      sessionStorage.setItem(k, n); return n;
    } catch { return 'w_' + Math.random().toString(36).slice(2); }
  };

  const el = (p, t, c, x) => { const n = D.createElement(t); if (c) n.className = c; if (x !== undefined) n.textContent = x; if (p) p.appendChild(n); return n; };
  const inpEl = (p, ph) => { const n = el(p, 'input', 'i'); n.placeholder = ph; return n; };
  const btnEl = (p, c, x, tp) => { const n = el(p, 'button', c, x); n.type = tp || 'button'; return n; };
  const qs = (p) => { const a = p.filter((e) => e[1]).map((e) => encodeURIComponent(e[0]) + '=' + encodeURIComponent(e[1])); return a.length ? '?' + a.join('&') : ''; };

  const CSS = ':host{all:initial;font:13px/1.4 system-ui,sans-serif;color:#0f172a}.b{position:fixed;bottom:20px;right:20px;z-index:999999;border:0;border-radius:999px;color:#fff;padding:11px 16px;font:600 13px/1 inherit;cursor:pointer;box-shadow:0 8px 24px #0f172a3d}.p{position:fixed;bottom:74px;right:20px;z-index:999999;width:360px;max-width:calc(100vw - 24px);height:480px;max-height:calc(100vh - 96px);background:#fff;border:1px solid #e2e8f0;border-radius:14px;display:none;flex-direction:column;overflow:hidden;box-shadow:0 16px 40px #0f172a33}.h{color:#fff;padding:12px 14px;display:flex;align-items:center;justify-content:space-between;font-weight:600}.x{background:0;border:0;color:#fff;font-size:18px;cursor:pointer}.l{flex:1;overflow-y:auto;padding:12px;display:flex;flex-direction:column;gap:8px;background:#f8fafc}.m{max-width:85%;padding:8px 11px;border-radius:10px;white-space:pre-wrap;word-break:break-word}.u{align-self:flex-end;color:#fff}.a{align-self:flex-start;background:#fff;border:1px solid #e2e8f0}.f,.r{padding:10px;border-top:1px solid #e2e8f0;background:#fff;display:flex;gap:6px}.r{flex-direction:column}.i{flex:1;min-width:0;border:1px solid #cbd5e1;border-radius:8px;padding:8px 10px;font:inherit}.g{border:0;border-radius:8px;color:#fff;padding:8px 12px;font:600 12px/1 inherit;cursor:pointer}.e{color:#b91c1c;font-size:12px}.k{flex:1;width:100%;border:0}';

  const mount = () => {
    const host = el(D.body, 'div');
    host.setAttribute('data-shac-widget', '1');
    const root = host.attachShadow({ mode: 'open' });
    el(root, 'style', '', CSS);

    const btn = btnEl(root, 'b', tAttr || 'Chat');
    const box = el(root, 'section', 'p');
    const hdr = el(box, 'div', 'h');
    const titleEl = el(hdr, 'span', '', tAttr || 'Asistente');
    const xBtn = btnEl(hdr, 'x', '×');
    xBtn.setAttribute('aria-label', 'Cerrar');
    btn.addEventListener('click', () => { box.style.display = box.style.display === 'flex' ? 'none' : 'flex'; });
    xBtn.addEventListener('click', () => { box.style.display = 'none'; });

    if (embed) {
      const f = el(box, 'iframe', 'k');
      f.setAttribute('src', api + '/chat?embed=1' + qs([['tenantId', tid], ['orgId', oid]]).replace(/^\?/, '&'));
      f.setAttribute('title', tAttr || 'Asistente');
      f.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms');
      btn.style.backgroundColor = brand; hdr.style.backgroundColor = brand;
      return;
    }

    const log = el(box, 'div', 'l');
    const addMsg = (role, txt) => {
      const m = el(log, 'div', 'm ' + (role === 'user' ? 'u' : 'a'), txt);
      if (role === 'user') m.style.backgroundColor = brand;
      log.scrollTop = log.scrollHeight;
    };

    const pre = el(box, 'div', 'r'); pre.style.display = 'none';
    const nIn = inpEl(pre, 'Tu nombre'), cIn = inpEl(pre, 'Correo o teléfono'), pErr = el(pre, 'div', 'e'), pBtn = btnEl(pre, 'g', 'Iniciar chat');
    const form = el(box, 'form', 'f'), inp = inpEl(form, 'Escribe tu mensaje...'), sBtn = btnEl(form, 'g', 'Enviar', 'submit');

    const paint = (c) => { brand = hex(attr('data-brand-color'), hex(c, '#0f172a')); [btn, hdr, pBtn, sBtn].forEach((n) => { n.style.backgroundColor = brand; }); };
    paint(brand);

    const st = { sid: getSid(), open: true, name: '', email: '', phone: '', busy: false };
    pBtn.addEventListener('click', () => {
      const n = (nIn.value || '').trim(), c = (cIn.value || '').trim(), em = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c);
      if (!n || (!em && c.length < 4)) { pErr.textContent = 'Ingresa nombre y correo o teléfono válido.'; return; }
      st.name = n; st.email = em ? c : ''; st.phone = em ? '' : c; st.open = true;
      pErr.textContent = ''; pre.style.display = 'none'; form.style.display = 'flex';
    });

    form.addEventListener('submit', (ev) => {
      if (ev && ev.preventDefault) ev.preventDefault();
      const txt = (inp.value || '').trim();
      if (!txt || st.busy || !st.open) return;
      st.busy = true; sBtn.disabled = true; inp.value = ''; addMsg('user', txt);
      const body = { sessionId: st.sid, channel: 'widget', prompt: txt, routeContext: (typeof window !== 'undefined' && window.location && window.location.pathname) || '/' };
      if (tid) body.tenantId = tid; if (oid) body.orgId = oid;
      if (st.name) body.visitorName = st.name; if (st.email) body.visitorEmail = st.email; if (st.phone) body.visitorPhone = st.phone;
      fetch(api + '/api/public/ai/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
        .then((r) => r.json().then((d) => ({ ok: r.ok, s: r.status, d })).catch(() => ({ ok: false, s: r.status, d: null })))
        .then((res) => addMsg('assistant', res.ok && res.d && res.d.reply ? String(res.d.reply) : String((res.d && res.d.error && res.d.error.message) || ('HTTP ' + res.s))))
        .catch(() => addMsg('assistant', 'Error de conexión.'))
        .finally(() => { st.busy = false; sBtn.disabled = false; });
    });

    fetch(api + '/api/public/ai/config' + qs([['tenantId', tid], ['orgId', oid]]))
      .then((r) => (r.ok ? r.json() : null))
      .then((cfg) => {
        if (!cfg || !cfg.ok) { addMsg('assistant', '¡Hola! ¿En qué podemos ayudarte?'); return; }
        if (!tAttr && cfg.displayName) titleEl.textContent = String(cfg.displayName);
        if (cfg.config) {
          paint(cfg.config.brandColor);
          if (cfg.isEnabled === false) { btn.style.display = 'none'; return; }
          if (cfg.config.requirePreChatForm) { st.open = false; pre.style.display = 'flex'; form.style.display = 'none'; }
          addMsg('assistant', String(cfg.config.welcomeMessage || '¡Hola! ¿En qué podemos ayudarte?'));
        }
      })
      .catch(() => addMsg('assistant', '¡Hola! ¿En qué podemos ayudarte?'));
  };

  if (D.body) mount(); else D.addEventListener('DOMContentLoaded', mount);
})();
