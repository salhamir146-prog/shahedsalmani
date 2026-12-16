const API = {
  base: '/api',
  token: localStorage.getItem('token') || '',
  setToken(t) { this.token = t; localStorage.setItem('token', t); },
  clearToken() { this.token = ''; localStorage.removeItem('token'); },
  async req(path, opts = {}) {
    const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
    if (this.token) headers['Authorization'] = `Bearer ${this.token}`;
    const res = await fetch(this.base + path, { ...opts, headers });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    return data;
  },
  get(p) { return this.req(p); },
  post(p, body) { return this.req(p, { method: 'POST', body: JSON.stringify(body) }); },
  put(p, body) { return this.req(p, { method: 'PUT', body: JSON.stringify(body) }); },
  del(p) { return this.req(p, { method: 'DELETE' }); }
};

function el(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(e.style, v);
    else if (k.startsWith('on')) e.addEventListener(k.slice(2).toLowerCase(), v);
    else e.setAttribute(k, v);
  }
  for (const c of children.flat()) {
    if (c == null) continue;
    e.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
  }
  return e;
}

function show(id) { document.querySelectorAll('.view').forEach(v => v.classList.add('hidden')); document.getElementById(id)?.classList.remove('hidden'); }

function fmtTime(sec) {
  sec = Math.max(0, Math.floor(sec));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return `${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}`;
}

function toast(msg, type = 'info') {
  const t = el('div', { class: 'list-item', style: { position: 'fixed', top: '20px', left: '50%', transform: 'translateX(-50%)', zIndex: '999', background: type === 'error' ? '#fee2e2' : '#dcfce7', color: type === 'error' ? '#991b1b' : '#166534', minWidth: '250px', textAlign: 'center' } }, msg);
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 3000);
}

async function getFingerprint() {
  const data = [
    navigator.userAgent, navigator.language, screen.width, screen.height,
    screen.colorDepth, new Date().getTimezoneOffset(),
    navigator.hardwareConcurrency || 0, navigator.platform || ''
  ].join('|');
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(data));
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
}
