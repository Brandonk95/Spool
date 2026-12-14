'use strict';
/* Spool dashboard — vanilla JS, no build step. */

// ── Helpers ───────────────────────────────────────────────────────────────────
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const fmtSize = b => { b = Number(b) || 0; if (b < 1024) return b + ' B'; if (b < 1048576) return Math.round(b / 1024) + ' KB'; return (b / 1048576).toFixed(1) + ' MB'; };
const fmtNum = n => (n == null ? '—' : Number(n).toLocaleString());
const timeAgo = iso => {
  if (!iso) return '—';
  const s = Math.round((Date.now() - new Date(iso)) / 1000);
  if (s < 45) return 'just now';
  if (s < 3600) return Math.round(s / 60) + ' min ago';
  if (s < 86400) return Math.round(s / 3600) + ' h ago';
  return new Date(iso).toLocaleDateString();
};

const ICONS = {
  printer: '<path d="M6 9V2h12v7"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><path d="M6 14h12v8H6z"/>',
  grid: '<rect x="3" y="3" width="7" height="9" rx="1"/><rect x="14" y="3" width="7" height="5" rx="1"/><rect x="14" y="12" width="7" height="9" rx="1"/><rect x="3" y="16" width="7" height="5" rx="1"/>',
  bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
  droplet: '<path d="M12 22a7 7 0 0 0 7-7c0-2-1-3.9-3-5.5s-3.5-4-4-6.5c-.5 2.5-2 4.9-4 6.5C6 11.1 5 13 5 15a7 7 0 0 0 7 7z"/>',
  scan: '<path d="M3 7V5a2 2 0 0 1 2-2h2"/><path d="M17 3h2a2 2 0 0 1 2 2v2"/><path d="M21 17v2a2 2 0 0 1-2 2h-2"/><path d="M7 21H5a2 2 0 0 1-2-2v-2"/><path d="M7 12h10"/>',
  list: '<path d="M8 6h13"/><path d="M8 12h13"/><path d="M8 18h13"/><path d="M3 6h.01"/><path d="M3 12h.01"/><path d="M3 18h.01"/>',
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  sliders: '<path d="M21 4h-7"/><path d="M10 4H3"/><path d="M21 12h-9"/><path d="M8 12H3"/><path d="M21 20h-5"/><path d="M12 20H3"/><path d="M14 2v4"/><path d="M8 10v4"/><path d="M16 18v4"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  plus: '<path d="M12 5v14"/><path d="M5 12h14"/>',
  refresh: '<path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/>',
  moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/>',
  menu: '<path d="M4 6h16"/><path d="M4 12h16"/><path d="M4 18h16"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  checkCircle: '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
  alert: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  alertCircle: '<circle cx="12" cy="12" r="10"/><path d="M12 8v4"/><path d="M12 16h.01"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
  upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m17 8-5-5-5 5"/><path d="M12 3v12"/>',
  file: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/>',
  trash: '<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/>',
  edit: '<path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/>',
  pause: '<rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/>',
  play: '<polygon points="6 3 20 12 6 21 6 3"/>',
  star: '<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>',
  wifiOff: '<path d="M12 20h.01"/><path d="M8.5 16.43a5 5 0 0 1 7 0"/><path d="M2 8.82a15 15 0 0 1 4.17-2.65"/><path d="M10.66 5c4.01-.36 8.14.9 11.34 3.76"/><path d="M16.85 11.25a10 10 0 0 1 2.22 1.68"/><path d="M5 13a10 10 0 0 1 5.24-2.76"/><path d="m2 2 20 20"/>',
  activity: '<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>',
  layers: '<path d="M12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83Z"/><path d="m22 17.65-9.17 4.16a2 2 0 0 1-1.66 0L2 17.65"/><path d="m22 12.65-9.17 4.16a2 2 0 0 1-1.66 0L2 12.65"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
  copy: '<rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  eye: '<path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>',
  smile: '<circle cx="12" cy="12" r="10"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><path d="M9 9h.01"/><path d="M15 9h.01"/>',
  folder: '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
  send: '<path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/>',
  phone: '<rect width="14" height="20" x="5" y="2" rx="2"/><path d="M12 18h.01"/>',
  inbox: '<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>',
  globe: '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/>',
  tray: '<rect x="2" y="13" width="20" height="8" rx="2"/><path d="M6 13V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v8"/><path d="M10 7h4"/>',
};
const icon = (name, cls = '') => `<svg class="i ${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name] || ''}</svg>`;

// ── API ───────────────────────────────────────────────────────────────────────
// ── Updates: clear cached files and reload when the server runs a newer version ──
const PAGE_BUILD = document.querySelector('meta[name="spool-build"]')?.content || '';
let newBuild = '';
// Removes everything Spool keeps in this browser's cache (not a photo shared to Spool and
// waiting to print), then loads the page again from the server.
async function clearCacheAndReload() {
  try { if ('caches' in window) for (const k of await caches.keys()) if (k !== 'spool-share') await caches.delete(k); } catch {}
  try { const reg = await navigator.serviceWorker?.getRegistration(); await reg?.update(); } catch {}
  location.reload();
}
// Never in the middle of something: a dialog open or a file picked to print.
const busyNow = () => !!document.querySelector('.overlay') || !!printState.file;
function reloadIfUpdated() {
  if (!newBuild || busyNow()) return false;
  if (sessionStorage.getItem('pd-reloaded-for') === newBuild) return false; // tried already; don't loop
  sessionStorage.setItem('pd-reloaded-for', newBuild);
  clearCacheAndReload();
  return true;
}
function noticeBuild(b) {
  if (!b || !PAGE_BUILD || b === PAGE_BUILD || newBuild === b) return;
  newBuild = b;
  if (document.hidden) reloadIfUpdated();
}
// Coming back to the tab is a good moment to check.
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  fetch('/healthz', { cache: 'no-store' }).then(r => r.json()).then(d => { noticeBuild(d.build); reloadIfUpdated(); }).catch(() => {});
});

async function request(method, url, body) {
  const opts = { method, headers: {} };
  if (body instanceof FormData) opts.body = body;
  else if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
  const r = await fetch(url, opts);
  noticeBuild(r.headers.get('X-Spool-Build'));
  if (r.status === 401) { location.href = '/login'; throw new Error('Signed out'); }
  let d = {};
  try { d = await r.json(); } catch {}
  if (!r.ok || d.ok === false) throw new Error(d.error || `Request failed (${r.status})`);
  return d;
}
const api = {
  get: u => request('GET', u), post: (u, b) => request('POST', u, b ?? {}),
  put: (u, b) => request('PUT', u, b), del: u => request('DELETE', u),
};

// ── Toasts & dialogs ──────────────────────────────────────────────────────────
function toast(msg, type = 'ok') {
  const el = document.createElement('div');
  el.className = 'toast ' + type;
  el.innerHTML = icon(type === 'bad' ? 'alertCircle' : type === 'info' ? 'info' : 'checkCircle') + `<div>${esc(msg)}</div>`;
  $('#toasts').appendChild(el);
  setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 220); }, type === 'bad' ? 6000 : 3500);
}

function openModal({ title, desc = '', body = '', foot = '', wide = false, drawer = false, onClose }) {
  const ov = document.createElement('div');
  ov.className = 'overlay' + (drawer ? ' drawer-overlay' : '');
  ov.innerHTML = `<div class="${drawer ? 'drawer' : 'modal' + (wide ? ' wide' : '')}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
    <div class="modal-head"><div style="flex:1;min-width:0"><h2>${title}</h2>${desc ? `<p>${desc}</p>` : ''}</div>
      <button class="icon-btn" data-close aria-label="Close">${icon('x')}</button></div>
    <div class="m-slot">${body}</div>
    ${foot ? `<div class="modal-foot">${foot}</div>` : ''}</div>`;
  const close = () => { ov.remove(); document.removeEventListener('keydown', onKey); onClose && onClose(); };
  const onKey = e => { if (e.key === 'Escape') close(); };
  ov.addEventListener('mousedown', e => { if (e.target === ov) close(); });
  ov.addEventListener('click', e => { if (e.target.closest('[data-close]')) close(); });
  document.addEventListener('keydown', onKey);
  document.body.appendChild(ov);
  const first = ov.querySelector('input:not([type=hidden]):not([disabled]), select, textarea');
  if (first && !drawer) setTimeout(() => first.focus(), 30);
  return { el: ov, close };
}

function confirmDialog({ title, message = '', confirmText = 'Confirm', danger = false }) {
  return new Promise(resolve => {
    let done = false;
    const m = openModal({
      title: esc(title), desc: esc(message),
      foot: `<button class="btn btn-secondary" data-close>Cancel</button><button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-ok>${esc(confirmText)}</button>`,
      onClose: () => { if (!done) resolve(false); },
    });
    m.el.querySelector('[data-ok]').addEventListener('click', () => { done = true; m.close(); resolve(true); });
    setTimeout(() => m.el.querySelector('[data-ok]').focus(), 30);
  });
}

function promptDialog({ title, message = '', label = '', value = '', confirmText = 'Save', type = 'text' }) {
  return new Promise(resolve => {
    let done = false;
    const m = openModal({
      title: esc(title), desc: esc(message),
      body: `<form class="modal-body" data-form><div class="field" style="margin:0">${label ? `<label>${esc(label)}</label>` : ''}<input class="input" type="${type}" value="${esc(value)}" data-val/></div></form>`,
      foot: `<button class="btn btn-secondary" data-close>Cancel</button><button class="btn btn-primary" data-ok>${esc(confirmText)}</button>`,
      onClose: () => { if (!done) resolve(null); },
    });
    const submit = e => { e && e.preventDefault(); done = true; const v = m.el.querySelector('[data-val]').value; m.close(); resolve(v); };
    m.el.querySelector('[data-ok]').addEventListener('click', submit);
    m.el.querySelector('[data-form]').addEventListener('submit', submit);
  });
}

async function withBusy(btn, fn) {
  if (!btn) return fn();
  const html = btn.innerHTML; btn.disabled = true;
  btn.innerHTML = `<span class="spinner"></span>${btn.dataset.busy ? ' ' + esc(btn.dataset.busy) : ''}`;
  try { return await fn(); } finally { if (btn.isConnected) { btn.disabled = false; btn.innerHTML = html; } }
}

// ── State ─────────────────────────────────────────────────────────────────────
const S = { me: null, printers: [], updatedAt: null, cups: [], view: null, timers: [] };
const isAdmin = () => S.me && S.me.role === 'admin';

// Overall health of an SNMP-monitored printer: ok | warn | bad
function health(p) {
  if (!p.online) return p.snmpError ? 'warn' : 'bad';
  if ((p.alerts || []).some(a => a.severity === 'Critical')) return 'bad';
  if ((p.alerts || []).some(a => a.severity === 'Warning')) return 'warn';
  if ((p.toners || []).some(t => !t.unknown && t.pct < 20)) return 'warn';
  return 'ok';
}
function statusPill(p) {
  if (!p.online) return p.snmpError ? `<span class="pill warn"><span class="dot"></span>No SNMP</span>` : `<span class="pill bad"><span class="dot"></span>Offline</span>`;
  if (p.status === 'Printing') return `<span class="pill info live"><span class="dot"></span>Printing</span>`;
  if (p.status === 'Warmup') return `<span class="pill info live"><span class="dot"></span>Warming up</span>`;
  const h = health(p);
  return `<span class="pill ${h}"><span class="dot"></span>${h === 'ok' ? 'Ready' : esc(p.status || 'Attention')}</span>`;
}
const alertCount = () => S.printers.reduce((a, p) => a + (p.alerts || []).filter(x => x.severity === 'Critical' || x.severity === 'Warning').length, 0);

async function loadPrinters(refresh = false) {
  const d = await api.get(refresh ? '/api/printers/refresh' : '/api/printers');
  S.printers = d.data || []; S.updatedAt = d.updatedAt;
  renderNav();
}
async function loadCups() {
  try { const d = await api.get('/api/cups/printers'); S.cups = d.printers || []; S.cupsDefault = d.defaultPrinter || ''; } catch { S.cups = []; S.cupsDefault = ''; }
  return S.cups;
}

// ── Navigation ────────────────────────────────────────────────────────────────
const VIEWS = {
  overview: { title: 'Overview', sub: 'Every printer at a glance', icon: 'grid', admin: true, section: 'Monitor' },
  alerts:   { title: 'Alerts', sub: 'Problems that need attention', icon: 'bell', admin: true, section: 'Monitor' },
  supplies: { title: 'Supplies', sub: 'Toner and ink levels', icon: 'droplet', admin: true, section: 'Monitor' },
  print:    { title: 'Print', sub: 'Send a document to a printer', icon: 'printer', section: 'Actions' },
  scans:    { title: 'Scans', sub: 'Scan documents and download them', icon: 'scan', section: 'Actions' },
  jobs:     { title: 'Print queue', sub: 'Queues, active jobs and history', icon: 'list', admin: true, section: 'Actions' },
  discover: { title: 'Discover', sub: 'Find printers on your network', icon: 'search', admin: true, section: 'Manage' },
  users:    { title: 'Users', sub: 'Accounts, access and simple mode', icon: 'users', admin: true, section: 'Manage' },
  settings: { title: 'Settings', sub: 'Alerts and network defaults', icon: 'sliders', admin: true, section: 'Manage' },
};
function renderNav() {
  let html = '', section = null;
  for (const [id, v] of Object.entries(VIEWS)) {
    if (v.admin && !isAdmin()) continue;
    if (v.section !== section && isAdmin()) { section = v.section; html += `<div class="nav-label">${section}</div>`; }
    const badge = id === 'alerts' && alertCount() ? `<span class="nav-count">${alertCount()}</span>` : '';
    html += `<button class="nav-item${S.view === id ? ' active' : ''}" data-go="${id}">${icon(v.icon)}<span>${v.title}</span>${badge}</button>`;
  }
  $('#nav').innerHTML = html;
}
function currentRoute() {
  const [view, qs] = location.hash.replace(/^#\/?/, '').split('?');
  return { view, params: new URLSearchParams(qs || '') };
}
function go(view, params) { location.hash = '#/' + view + (params ? '?' + new URLSearchParams(params) : ''); }
function setHeader(view, actions = '') {
  if (view !== S.view) return; // a page that finished loading after you moved on
  const v = VIEWS[view];
  $('#page-title').textContent = v.title;
  $('#page-sub').textContent = v.sub;
  $('#topbar-actions').innerHTML = actions;
  document.title = v.title + ' · Spool';
}
function clearTimers() { S.timers.forEach(clearInterval); S.timers = []; }

async function route() {
  if (reloadIfUpdated()) return; // a newer version is running: load it before showing the next page
  let { view, params } = currentRoute();
  if (!VIEWS[view] || (VIEWS[view].admin && !isAdmin())) view = isAdmin() ? 'overview' : 'print';
  clearTimers();
  S.view = view;
  renderNav();
  closeSidebar();
  window.scrollTo(0, 0);
  setHeader(view);
  // Each visit draws into its own box. A slow page (e.g. Scans looking for scanners) that
  // finishes after you've moved on then draws into a box that is no longer on screen,
  // instead of over the page you're now on.
  const c = document.createElement('div');
  c.innerHTML = `<div class="loading"><span class="spinner"></span> Loading…</div>`;
  $('#content').replaceChildren(c);
  try { await RENDER[view](c, params); }
  catch (e) { if (c.isConnected) c.innerHTML = emptyState('alertCircle', 'Something went wrong', esc(e.message)); }
}
// Page timers stop at the next visit; one started by a page that is already gone never runs.
function addTimer(c, id) { if (c.isConnected) S.timers.push(id); else clearInterval(id); }

function emptyState(ic, title, text = '', action = '', compact = false) {
  return `<div class="empty${compact ? ' compact' : ''}"><div class="empty-icon">${icon(ic)}</div><h3>${title}</h3>${text ? `<p>${text}</p>` : ''}${action}</div>`;
}
const refreshBtn = (label = 'Refresh') => `<button class="btn btn-secondary" data-action="refresh" data-busy="Refreshing">${icon('refresh', 'sm')}<span class="hide-sm">${label}</span></button>`;

// ── Printer card pieces ──────────────────────────────────────────────────────
// What an estimated "pages left" is based on, shown when hovering over it.
const PAGES_HOW = {
  printer: 'Pages left, as reported by the printer',
  usage: 'Estimated from how many pages each 1% has lasted on this printer',
  rated: "Estimated from the cartridge's rated yield (about 5% of each page covered). Spool switches to your real usage once it has watched the level drop a little.",
};
// What to buy for a supply, with a shopping search for it.
const buyLine = b => b ? `<div class="level-buy">${icon('droplet', 'sm')}<span>Uses <b>${esc(b.part)}</b>${b.custom ? ' <span class="muted" title="Set in Edit printer">(your choice)</span>' : ''}${b.alt ? ` <span class="muted" title="High-yield: costs more, prints more pages">or ${esc(b.alt)}</span>` : ''}</span>
  <a href="${esc(b.url)}" target="_blank" rel="noopener noreferrer">Shop</a></div>` : '';
function levelRows(items, withBuy = false) {
  return `<div class="levels">${items.map(t => {
    const low = !t.unknown && t.pct < 20;
    return `<div class="level-row">
      <div class="level-name">${t.color ? `<span class="swatch" style="background:${esc(t.color)}"></span>` : ''}${esc(t.name)}</div>
      <div class="level-pct${low ? ' low' : ''}">${t.pagesLeft ? `<span class="level-pages" title="${PAGES_HOW[t.pagesSource] || ''}">≈${fmtNum(t.pagesLeft)} pages · </span>` : ''}${t.levelUnknown ? '<span class="muted" title="The printer doesn\'t report this level. Non-HP or refilled cartridges often can\'t be read.">Unknown</span>' : t.unknown ? 'OK' : t.pct + '%'}</div>
      <div class="bar${low ? ' low' : ''}"><span style="width:${t.levelUnknown ? 0 : t.unknown ? 100 : t.pct}%;background:${t.barColor || esc(t.color || 'var(--accent)')}"></span></div>
      ${withBuy ? buyLine(t.buy) : ''}
    </div>`;
  }).join('')}</div>`;
}
function tonerSection(p, withBuy = false) {
  if (!p.online) return '';
  if (!(p.toners || []).length) return `<div class="muted" style="font-size:13px">No supply data. Make sure SNMP is enabled on the printer.</div>`;
  return `<div><div class="mini-label">Supplies</div>${levelRows(p.toners.map(t => ({ ...t, color: t.color === '#1e293b' ? '#344054' : t.color })), withBuy)}</div>`;
}
function traySection(p) {
  const trays = (p.trays || []).filter(t => !t.unsupported);
  if (!p.online || !trays.length) return '';
  return `<div><div class="mini-label">Paper</div>${levelRows(trays.map(t => ({ name: t.name, pct: t.pct, barColor: t.pct === 0 ? 'var(--bad)' : 'var(--text-2)' })))}</div>`;
}
function alertsInline(p, max = 2) {
  const list = p.alerts || [];
  if (!list.length) return '';
  const cls = a => a.severity === 'Critical' ? 'bad' : a.severity === 'Warning' ? 'warn' : 'info';
  return list.slice(0, max).map(a => `<div class="pcard-alert ${cls(a)}">${icon(a.severity === 'Critical' ? 'alertCircle' : a.severity === 'Warning' ? 'alert' : 'info', 'sm')}<span>${esc(a.desc)}</span></div>`).join('')
    + (list.length > max ? `<button class="btn btn-ghost btn-sm" data-action="details" data-id="${p.id}" data-tab="alerts" style="align-self:flex-start">+${list.length - max} more</button>` : '');
}
function printerCard(p) {
  const h = health(p);
  return `<article class="card pcard${p.online ? '' : ' is-offline'}">
    <div class="pcard-top">
      <div class="pcard-icon ${h}">${icon(p.online ? 'printer' : 'wifiOff')}</div>
      <div style="min-width:0;flex:1">
        <div class="pcard-name" title="${esc(p.name)}">${esc(p.name)}</div>
        <div class="pcard-meta">${esc([p.location, p.model && p.model !== p.name ? p.model : ''].filter(Boolean).join(' · ') || p.ip)}</div>
      </div>
      ${statusPill(p)}
    </div>
    <div class="pcard-body">
      ${p.online ? '' : `<div class="pcard-alert ${p.snmpError ? 'warn' : 'bad'}">${icon(p.snmpError ? 'alert' : 'wifiOff', 'sm')}<span>${p.snmpError ? 'Reachable, but not answering SNMP. Check the community string.' : 'Not responding. It may be turned off or disconnected.'}</span></div>`}
      ${alertsInline(p)}
      ${tonerSection(p)}
      ${traySection(p)}
    </div>
    <div class="pcard-foot">
      <div class="meta"><span title="Total pages">${icon('layers', 'sm')} <b>${fmtNum(p.pages)}</b></span><span class="hide-sm mono">${esc(p.ip)}</span></div>
      <div class="spacer"></div>
      <button class="btn btn-ghost btn-sm" data-go="print" data-printer="${esc(p.name)}">${icon('printer', 'sm')}Print</button>
      <button class="btn btn-ghost btn-sm" data-action="details" data-id="${p.id}">Details</button>
      <button class="icon-btn" data-action="edit-printer" data-id="${p.id}" title="Edit" aria-label="Edit printer">${icon('edit', 'sm')}</button>
    </div>
  </article>`;
}

// ── Demo mode ─────────────────────────────────────────────────────────────────
async function setDemo(on) {
  try {
    await api.post('/api/settings', { demoMode: on });
    S.me.demoMode = on;
    renderDemoBanner();
    toast(on ? 'Demo mode is on. Try printing to a demo printer.' : 'Demo mode is off');
    await loadPrinters().catch(() => {});
    route();
  } catch (e) { toast(e.message, 'bad'); }
}
function renderDemoBanner() {
  let b = $('#demo-banner');
  if (!S.me || !S.me.demoMode) { if (b) b.remove(); return; }
  if (!b) { b = document.createElement('div'); b.id = 'demo-banner'; b.className = 'demo-banner'; $('#content').before(b); }
  b.innerHTML = `${icon('play', 'sm')}<span><b>Demo mode is on.</b> The demo printers and scanner are pretend, so nothing really prints.</span>`
    + (isAdmin() ? `<button class="btn btn-secondary btn-sm" data-action="demo-off" data-busy="Turning off">Turn off</button>` : '');
}

// ── Views ─────────────────────────────────────────────────────────────────────
const RENDER = {};

RENDER.overview = async c => {
  setHeader('overview', refreshBtn() + `<button class="btn btn-primary" data-action="add-printer">${icon('plus', 'sm')}<span class="hide-sm">Add printer</span></button>`);
  await loadPrinters();
  const draw = () => {
    if (S.view !== 'overview') return;
    const P = S.printers;
    const online = P.filter(p => p.online).length;
    const printing = P.filter(p => p.status === 'Printing').length;
    const low = P.filter(p => (p.toners || []).some(t => !t.unknown && t.pct < 20)).length;
    const al = alertCount();
    const stat = (ic, cls, val, label) => `<div class="card stat"><div class="stat-icon ${cls}">${icon(ic)}</div><div><div class="stat-value">${val}</div><div class="stat-label">${label}</div></div></div>`;
    c.innerHTML = !P.length
      ? `<div class="card">${emptyState('printer', 'No printers yet', 'Add a printer by its IP address, or let Spool look for printers on your network.',
          `<div class="row" style="justify-content:center"><button class="btn btn-primary" data-action="add-printer">${icon('plus', 'sm')}Add printer</button><button class="btn btn-secondary" data-go="discover">${icon('search', 'sm')}Discover</button></div>`)}</div>`
      : `<div class="stats">
          ${stat('printer', 'accent', `${online}<span class="muted" style="font-size:16px;font-weight:600"> / ${P.length}</span>`, 'Online')}
          ${stat('activity', printing ? 'ok' : '', printing, 'Printing now')}
          ${stat('droplet', low ? 'warn' : '', low, 'Low on supplies')}
          ${stat('bell', al ? 'bad' : '', al, 'Active alerts')}
        </div>
        <div class="printer-grid">${P.map(printerCard).join('')}</div>
        <p class="muted" style="font-size:12.5px;margin-top:16px">Updated ${timeAgo(S.updatedAt)} · refreshes automatically every minute</p>`;
  };
  draw();
  addTimer(c, setInterval(async () => { try { await loadPrinters(); draw(); } catch {} }, 60000));
};

RENDER.alerts = async c => {
  setHeader('alerts', refreshBtn());
  await loadPrinters();
  const items = [];
  S.printers.forEach(p => {
    if (!p.online && !p.snmpError) items.push({ p, sev: 'Critical', desc: 'Printer is offline' });
    (p.alerts || []).forEach(a => items.push({ p, sev: a.severity, desc: a.desc }));
    (p.toners || []).filter(t => !t.unknown && t.pct < 20).forEach(t => items.push({ p, sev: 'Warning', desc: `${t.name} is low (${t.pct}%${t.pagesLeft ? `, about ${fmtNum(t.pagesLeft)} pages left` : ''})` }));
  });
  const order = { Critical: 0, Warning: 1 };
  items.sort((a, b) => (order[a.sev] ?? 2) - (order[b.sev] ?? 2));
  const cls = s => s === 'Critical' ? 'bad' : s === 'Warning' ? 'warn' : 'info';
  c.innerHTML = `<div class="card">${items.length ? `<div class="list">${items.map(it => `
    <div class="list-item">
      <div class="pcard-icon ${cls(it.sev)}">${icon(it.sev === 'Critical' ? 'alertCircle' : it.sev === 'Warning' ? 'alert' : 'info')}</div>
      <div class="list-main"><div class="list-title">${esc(it.desc)}</div><div class="list-sub">${esc(it.p.name)}${it.p.location ? ' · ' + esc(it.p.location) : ''}</div></div>
      <span class="pill ${cls(it.sev)}">${esc(it.sev)}</span>
      <button class="btn btn-ghost btn-sm hide-sm" data-action="details" data-id="${it.p.id}">View</button>
    </div>`).join('')}</div>`
    : emptyState('checkCircle', 'All clear', 'No printer needs attention right now.')}</div>`;
};

RENDER.supplies = async c => {
  setHeader('supplies', refreshBtn());
  await loadPrinters();
  const P = S.printers.filter(p => p.online && (p.toners || []).length);
  const offline = S.printers.filter(p => !p.online);
  c.innerHTML = (P.length ? `<div class="printer-grid">${P.map(p => `
    <div class="card card-pad">
      <div class="row" style="margin-bottom:14px"><div style="min-width:0;flex:1"><div class="pcard-name">${esc(p.name)}</div><div class="pcard-meta">${esc(p.model || p.ip)}</div></div>${statusPill(p)}</div>
      ${levelRows(p.toners.map(t => ({ ...t, color: t.color === '#1e293b' ? '#344054' : t.color })), true)}
    </div>`).join('')}</div>` : `<div class="card">${emptyState('droplet', 'No supply data', 'Supply levels appear here once a printer is online and answering SNMP.')}</div>`)
    + (offline.length ? `<p class="muted" style="margin-top:16px;font-size:13px">Not shown (offline): ${offline.map(p => esc(p.name)).join(', ')}</p>` : '');
};

// Print ------------------------------------------------------------------------
const printState = { file: null, poll: null };
// Same rule as the server: "HP LaserJet" prints to the queue "HP-LaserJet".
const queueKey = n => String(n || '').trim().replace(/[^A-Za-z0-9_.-]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase();
RENDER.print = async (c, params) => {
  await loadCups();
  // A printer picked elsewhere (e.g. a card's Print button) wins; otherwise the default printer.
  const pre = params.get('printer') || S.cupsDefault || '';
  const opts = S.cups.map(n => `<option value="${esc(n)}"${queueKey(n) === queueKey(pre) ? ' selected' : ''}>${esc(n)}</option>`).join('');
  printState.file = null;
  c.innerHTML = `<div class="print-layout">
    <div class="stack">
      <label class="dropzone" id="dz">
        <input type="file" id="pf" hidden accept=".pdf,.jpg,.jpeg,.png,.gif,.txt,.doc,.docx,.odt,.rtf,.xls,.xlsx,.ods,.ppt,.pptx,.odp,image/*,application/pdf"/>
        <div class="dz-icon">${icon('upload', 'lg')}</div>
        <div class="dz-title">Drop a file here, or click to choose</div>
        <div class="dz-sub">PDF, images and text. Word, Excel and PowerPoint work too when LibreOffice is installed. Up to 50 MB.</div>
      </label>
      <div id="file-slot"></div>
    </div>
    <div class="card card-pad">
      <div class="card-title" style="margin-bottom:16px">Print settings</div>
      ${S.cups.length ? `
      <div class="field"><label for="po-printer">Printer</label><select class="select" id="po-printer">${opts}</select></div>
      <div class="field"><label>Copies</label>
        <div class="stepper"><button type="button" data-step="-1" aria-label="Fewer">−</button><input id="po-copies" type="number" min="1" max="99" value="1"/><button type="button" data-step="1" aria-label="More">+</button></div></div>
      <div class="field" id="po-pages-field"><label for="po-pages">Pages</label><input class="input" id="po-pages" placeholder="All pages, or e.g. 1-3, 5" autocomplete="off"/></div>
      <div class="field" id="po-photo-field" hidden><label for="po-photo">Photo size</label>
        <select class="select" id="po-photo">${Object.entries(window.SpoolPhotos ? SpoolPhotos.SIZES : {}).map(([k, s]) => `<option value="${k}"${k === (localStorage.getItem('pd-photo-size') || 'full') ? ' selected' : ''}>${esc(s.label)} · ${SpoolPhotos.perSheet(k)} per sheet</option>`).join('')}</select>
        <div class="muted" style="font-size:12.5px;margin-top:6px">Printed at real size on Letter paper. Smaller sizes are cropped to fill, with light lines to cut along. Copies share a sheet, and any empty spots are filled with extra copies.</div></div>
      <div class="field"><label>Sides</label>
        <div class="segmented" data-seg="duplex"><button class="on" data-val="none">One-sided</button><button data-val="long">Two-sided</button><button data-val="short" title="Flip on short edge">Flip short</button></div></div>
      <div class="field"><label>Color</label>
        <div class="segmented" data-seg="color"><button class="on" data-val="">Auto</button><button data-val="color">Color</button><button data-val="mono">Black &amp; white</button></div></div>
      <div class="field" id="po-quality-field"><label>Quality</label>
        <div class="segmented" data-seg="quality"><button data-val="draft">Draft</button><button class="on" data-val="normal">Normal</button><button data-val="high">Best</button></div></div>
      <div class="muted" id="po-caps-note" style="font-size:12.5px;margin:-4px 0 12px" hidden></div>
      <button class="btn btn-primary btn-lg btn-block" id="print-btn" data-action="print" style="margin-top:6px">${icon('printer')}Print</button>
      <div id="print-status" style="margin-top:12px"></div>`
      : emptyState('printer', 'No print queues', isAdmin() ? 'Add a printer with "create CUPS queue" turned on, or add one from Discover.' : 'There are no printers you can use yet. Ask your administrator.', '', true)}
    </div>
  </div>`;
  const sel = $('#po-printer');
  if (sel) { sel.addEventListener('change', () => applyPrintCaps(sel.value)); applyPrintCaps(sel.value); }
  const dz = $('#dz'), input = $('#pf');
  input.addEventListener('change', () => input.files[0] && setPrintFile(input.files[0]));
  dz.addEventListener('dragover', e => { e.preventDefault(); dz.classList.add('drag'); });
  dz.addEventListener('dragleave', () => dz.classList.remove('drag'));
  dz.addEventListener('drop', e => { e.preventDefault(); dz.classList.remove('drag'); e.dataTransfer.files[0] && setPrintFile(e.dataTransfer.files[0]); });
};
// Greys out choices the chosen printer can't do (e.g. two-sided on a printer without duplex).
async function applyPrintCaps(printer) {
  let caps;
  try { caps = await api.get('/api/print/options?printer=' + encodeURIComponent(printer)); } catch { return; }
  if ($('#po-printer')?.value !== printer) return; // changed again while loading
  const setSeg = (seg, allowed, why) => {
    const btns = [...document.querySelectorAll('[data-seg="' + seg + '"] button')];
    btns.forEach(b => { const ok = allowed(b.dataset.val); b.disabled = !ok; b.title = ok ? (b.dataset.val === 'short' ? 'Flip on short edge' : '') : why; });
    const on = btns.find(b => b.classList.contains('on'));
    if (on && on.disabled) { on.classList.remove('on'); (btns.find(b => !b.disabled) || btns[0]).classList.add('on'); }
  };
  setSeg('duplex', v => v === 'none' || caps.duplex, "This printer can't print on both sides");
  setSeg('color', v => v !== 'color' || caps.color, 'This printer only prints in black and white');
  const q = caps.quality || [];
  $('#po-quality-field').hidden = !q.length;
  setSeg('quality', v => q.includes(v), "This printer doesn't offer this quality");
  const notes = [!caps.duplex && 'one side only', !caps.color && 'black and white only'].filter(Boolean);
  const note = $('#po-caps-note');
  note.hidden = !notes.length;
  note.textContent = notes.length ? 'This printer prints ' + notes.join(', ') + '.' : '';
}
function showPhotoField(on) { if ($('#po-photo-field')) { $('#po-photo-field').hidden = !on; $('#po-pages-field').hidden = on; } }
const isPhotoFile = f => !!f && /^image\//.test(f.type) && !!window.SpoolPhotos;
function setPrintFile(f) {
  printState.file = f;
  showPhotoField(isPhotoFile(f));
  $('#file-slot').innerHTML = `<div class="file-chip"><div class="fi">${icon('file')}</div>
    <div class="list-main"><div class="list-title">${esc(f.name)}</div><div class="list-sub">${fmtSize(f.size)}</div></div>
    <button class="icon-btn" data-action="clear-file" aria-label="Remove file">${icon('x')}</button></div>`;
}
function printStatus(html, cls) { const el = $('#print-status'); if (el) el.innerHTML = html ? `<div class="status-box ${cls}">${html}</div>` : ''; }
async function submitPrint(btn) {
  if (!printState.file) return printStatus(icon('alertCircle') + 'Choose a file to print first.', 'bad');
  const fd = new FormData();
  const f = printState.file, photo = isPhotoFile(f);
  let file = f, copies = $('#po-copies').value || '1';
  if (photo) {
    // Laid out at the chosen size, copies on the sheet; sent as is if it can't be read here.
    const size = $('#po-photo').value; localStorage.setItem('pd-photo-size', size);
    try { file = await SpoolPhotos.layout([f], Number(copies) || 1, size); copies = '1'; fd.append('exactSize', '1'); }
    catch { file = f; }
  }
  fd.append('file', file);
  fd.append('printer', $('#po-printer').value);
  fd.append('copies', copies);
  if (!photo) fd.append('pages', $('#po-pages').value.trim());
  fd.append('duplex', $('[data-seg="duplex"] .on').dataset.val);
  fd.append('color', $('[data-seg="color"] .on').dataset.val);
  if (!$('#po-quality-field').hidden) fd.append('quality', $('[data-seg="quality"] .on').dataset.val);
  if (printState.poll) clearInterval(printState.poll);
  await withBusy(btn, async () => {
    printStatus('<span class="spinner"></span>Sending to printer…', 'info');
    try {
      const d = await api.post('/api/print', fd);
      printState.file = null; $('#file-slot').innerHTML = ''; $('#pf').value = ''; showPhotoField(false);
      if (d.jobId) trackJob(d.jobId); else printStatus(icon('checkCircle') + 'Sent to the printer.', 'ok');
    } catch (e) { printStatus(icon('alertCircle') + esc(e.message), 'bad'); }
  });
}
function trackJob(jobId) {
  let ticks = 0;
  const poll = async () => {
    if (++ticks > 60 || S.view !== 'print') return clearInterval(printState.poll);
    try {
      const d = await api.get('/api/cups/jobs/' + encodeURIComponent(jobId) + '/status');
      if (d.status === 'printing') printStatus(`<span class="spinner"></span>Printing… <span class="mono">${esc(jobId)}</span>`, 'info');
      else if (d.status === 'queued') printStatus(`<span class="spinner"></span>Waiting in the queue… <span class="mono">${esc(jobId)}</span>`, 'info');
      else { printStatus(icon('checkCircle') + `Printed. <span class="mono">${esc(jobId)}</span>`, 'ok'); clearInterval(printState.poll); }
    } catch {}
  };
  poll(); printState.poll = setInterval(poll, 2500);
  S.timers.push(printState.poll);
}

// Scans ------------------------------------------------------------------------
RENDER.scans = async (c, params) => {
  setHeader('scans', refreshBtn());
  const [d, devs, smb] = await Promise.all([
    api.get('/api/scans'),
    api.get('/api/scans/devices' + (params.get('refresh') ? '?refresh=1' : '')).then(x => x.devices || []).catch(() => []),
    isAdmin() ? api.get('/api/samba-config').catch(() => null) : null,
  ]);
  const scans = d.scans || [];
  c.innerHTML = `<div class="stack">
    <div class="card card-pad">
      <div class="row-wrap" style="align-items:flex-end;gap:12px">
        <div class="field" style="margin:0;flex:1;min-width:220px"><label>Scanner</label>
          <select class="select" id="scan-device">${devs.length ? devs.map(x => `<option value="${esc(x.id)}">${esc(x.label)}</option>`).join('') : '<option value="">No scanners found</option>'}</select></div>
        <div class="field" style="margin:0"><label>Source</label>
          <div class="segmented" data-seg="source"><button class="on" data-val="Flatbed">Glass</button><button data-val="ADF">Feeder</button><button data-val="ADF Duplex">Feeder, 2-sided</button></div></div>
        <button class="btn btn-primary" data-action="scan" data-busy="Scanning" ${devs.length ? '' : 'disabled'}>${icon('scan', 'sm')}Scan now</button>
      </div>
      <div id="scan-status" style="margin-top:12px"></div>
    </div>
    <div class="card">
      <div class="card-head"><div><div class="card-title">Scanned files</div><div class="card-desc">${scans.length} file${scans.length === 1 ? '' : 's'}${isAdmin() ? ' · everyone\'s scans' : ' · only you can see these'}</div></div></div>
      ${scans.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>Name</th>${isAdmin() ? '<th>From</th>' : ''}<th class="hide-sm">Size</th><th>Date</th><th></th></tr></thead><tbody>
        ${scans.map(s => `<tr><td><div class="row">${icon('file', 'sm')}<span class="mono">${esc(s.name)}</span></div></td>${isAdmin() ? `<td class="muted">${s.owner ? esc(s.owner) : 'Scan folder'}</td>` : ''}<td class="hide-sm muted">${fmtSize(s.size)}</td><td class="muted">${new Date(s.mtime).toLocaleString()}</td>
          <td class="actions"><a class="btn btn-secondary btn-sm" href="/api/scans/download/${encodeURIComponent(s.name)}">${icon('download', 'sm')}<span class="hide-sm">Download</span></a>
          <button class="icon-btn danger" data-action="delete-scan" data-name="${esc(s.name)}" aria-label="Delete">${icon('trash', 'sm')}</button></td></tr>`).join('')}
      </tbody></table></div>` : emptyState('inbox', 'No scans yet', 'Scan something above, or send scans from the printer to the shared folder.', '', true)}
    </div>
    ${smb ? `<details class="card card-pad"><summary style="cursor:pointer;font-weight:650">Set up scan-to-folder from the printer</summary>
      <div class="stack" style="margin-top:14px">
        <p class="muted">Most office printers can save scans straight to a network folder. Add this share to <code>/etc/samba/smb.conf</code> on the server and restart Samba (<code>systemctl restart smbd</code>):</p>
        <div class="code"><button class="btn btn-secondary btn-sm copy" data-action="copy" data-text="${esc(smb.config)}">${icon('copy', 'sm')}Copy</button>${esc(smb.config)}</div>
        <p class="muted">Then in the printer's web page choose <b>Scan → Scan to folder</b> and enter <code>\\\\SERVER_IP\\scans</code>. Files land in <code>${esc(d.dir)}</code>.</p>
      </div></details>` : ''}
  </div>`;
};

// Jobs -------------------------------------------------------------------------
RENDER.jobs = async c => {
  setHeader('jobs', refreshBtn());
  const draw = async () => {
    const [detail, jobsD, histD] = await Promise.all([api.get('/api/cups/printers/detail'), api.get('/api/cups/jobs'), api.get('/api/cups/jobs/history')]);
    if (S.view !== 'jobs') return;
    const printers = detail.printers || [], def = detail.defaultPrinter, jobs = jobsD.jobs || [], hist = histD.jobs || [];
    c.innerHTML = `<div class="stack">
      <div class="card"><div class="card-head"><div class="card-title">Print queues</div></div>
        ${printers.length ? `<div class="list">${printers.map(pr => {
          const st = pr.state.toLowerCase(), off = st.includes('disabled');
          return `<div class="list-item"><div class="pcard-icon ${off ? 'bad' : st.includes('printing') ? 'ok' : ''}">${icon('printer')}</div>
            <div class="list-main"><div class="list-title">${esc(pr.name)} ${pr.name === def ? `<span class="pill accent" style="margin-left:6px">${icon('star', 'sm')}Default</span>` : ''}</div>
            <div class="list-sub">${off ? 'Paused' : st.includes('printing') ? 'Printing' : 'Idle'}</div></div>
            ${pr.name !== def ? `<button class="btn btn-ghost btn-sm hide-sm" data-action="cups-default" data-name="${esc(pr.name)}">Make default</button>` : ''}
            ${off ? `<button class="btn btn-secondary btn-sm" data-action="cups-resume" data-name="${esc(pr.name)}">${icon('play', 'sm')}Resume</button>`
                  : `<button class="btn btn-secondary btn-sm" data-action="cups-pause" data-name="${esc(pr.name)}">${icon('pause', 'sm')}Pause</button>`}
          </div>`; }).join('')}</div>` : emptyState('printer', 'No print queues', 'Add a printer with "create CUPS queue" turned on, or use Discover.', '', true)}
      </div>
      <div class="card"><div class="card-head"><div><div class="card-title">Active jobs</div><div class="card-desc">${jobs.length ? `${jobs.length} in queue · updates automatically` : 'Nothing printing right now'}</div></div></div>
        ${jobs.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>Status</th><th>Job</th><th>Printer</th><th class="hide-sm">Size</th><th class="hide-sm">Submitted</th><th></th></tr></thead><tbody>
          ${jobs.map(j => `<tr><td>${j.status === 'printing' ? '<span class="pill info live"><span class="dot"></span>Printing</span>' : '<span class="pill"><span class="dot"></span>Queued</span>'}</td>
            <td class="mono">${esc(j.id)}</td><td>${esc(j.printer)}</td><td class="hide-sm muted">${fmtSize(j.sizeBytes)}</td><td class="hide-sm muted">${esc(j.submitted)}</td>
            <td class="actions"><button class="btn btn-danger-ghost btn-sm" data-action="cancel-job" data-id="${esc(j.id)}">Cancel</button></td></tr>`).join('')}
        </tbody></table></div>` : emptyState('checkCircle', 'Queue is empty', '', '', true)}
      </div>
      <div class="card"><div class="card-head"><div class="card-title">Recent history</div></div>
        ${hist.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>Job</th><th>Printer</th><th class="hide-sm">Size</th><th>Submitted</th></tr></thead><tbody>
          ${hist.slice(0, 20).map(j => `<tr><td class="mono">${esc(j.id)}</td><td>${esc(j.printer)}</td><td class="hide-sm muted">${fmtSize(j.sizeBytes)}</td><td class="muted">${esc(j.submitted)}</td></tr>`).join('')}
        </tbody></table></div>` : emptyState('list', 'No finished jobs yet', '', '', true)}
      </div></div>`;
    return jobs.length;
  };
  const active = await draw();
  addTimer(c, setInterval(() => draw().catch(() => {}), active ? 4000 : 15000));
};

// Discover ---------------------------------------------------------------------
RENDER.discover = async c => {
  let guess = '192.168.1.0/24';
  try { const s = await api.get('/api/settings'); guess = (s.network && s.network.scanSubnet) || (await api.get('/api/discover/subnet-guess')).cidr || guess; } catch {}
  c.innerHTML = `<div class="stack">
    <div class="card">
      <div class="card-head"><div><div class="card-title">Network scan</div><div class="card-desc">Finds printers that answer SNMP, so Spool can monitor their toner, paper and alerts.</div></div></div>
      <div class="card-pad">
        <div class="row-wrap" style="align-items:flex-end;gap:12px">
          <div class="field" style="margin:0;flex:1;min-width:180px"><label>Subnet</label><input class="input mono" id="disc-cidr" value="${esc(guess)}"/></div>
          <div class="field" style="margin:0;width:160px"><label>SNMP community</label><input class="input" id="disc-community" value="public"/></div>
          <button class="btn btn-primary" data-action="snmp-discover" data-busy="Scanning">${icon('search', 'sm')}Scan network</button>
        </div>
        <p class="hint" style="margin-top:8px">Checks 254 addresses. Takes 10–30 seconds.</p>
      </div>
      <div id="snmp-results"></div>
    </div>
    <div class="card">
      <div class="card-head"><div><div class="card-title">Print queue discovery</div><div class="card-desc">Asks CUPS for printers it can see (IPP, DNS-SD) and adds them as print queues.</div></div>
        <button class="btn btn-secondary" data-action="cups-discover" data-busy="Searching">${icon('search', 'sm')}Search</button></div>
      <div id="cups-results"></div>
    </div></div>`;
};

// Users ------------------------------------------------------------------------
RENDER.users = async c => {
  setHeader('users', `<button class="btn btn-primary" data-action="add-user">${icon('plus', 'sm')}<span class="hide-sm">Add user</span></button>`);
  const [{ users }] = await Promise.all([api.get('/api/users'), loadPrinters().catch(() => {})]);
  const pname = id => (S.printers.find(p => p.id === id) || {}).name || '#' + id;
  c.innerHTML = `<div class="stack">
    <div class="callout">${icon('smile', 'lg')}<div><b style="color:var(--text)">Simple mode</b> gives someone a focused print screen instead of the full dashboard: pick a file, choose copies, pages, sides and color, and print. No admin menus or printer setup to wade through.
      Send them a <b>sign-in link</b> (or QR code) so they don't need to remember a password. <a href="/simple" target="_blank">Preview simple mode</a></div></div>
    <div class="card"><div class="list">${users.map(u => `
      <div class="list-item">
        <div class="avatar">${esc((u.displayName || u.username).slice(0, 1))}</div>
        <div class="list-main">
          <div class="list-title">${esc(u.displayName || u.username)} ${u.displayName ? `<span class="muted" style="font-weight:400">@${esc(u.username)}</span>` : ''}</div>
          <div class="list-sub" style="white-space:normal">${u.role === 'admin' ? 'Full access' : (u.printerAccess && u.printerAccess.length ? 'Printers: ' + u.printerAccess.map(pname).map(esc).join(', ') : 'All printers')}${u.simpleMode && u.simplePrinter ? ' · prints to ' + esc(u.simplePrinter) : ''}</div>
        </div>
        <div class="row-wrap hide-sm" style="justify-content:flex-end">
          ${u.simpleMode ? `<span class="pill ok">${icon('smile', 'sm')}Simple mode</span>` : ''}
          <span class="pill ${u.role === 'admin' ? 'accent' : ''}">${u.role === 'admin' ? 'Admin' : 'User'}</span>
        </div>
        ${u.role === 'user' ? `<button class="btn btn-secondary btn-sm" data-action="login-link" data-user="${esc(u.username)}">${icon('link', 'sm')}<span class="hide-sm">Sign-in link</span></button>` : ''}
        <button class="icon-btn" data-action="edit-user" data-user="${esc(u.username)}" aria-label="Edit">${icon('edit', 'sm')}</button>
        ${u.username !== S.me.username ? `<button class="icon-btn danger" data-action="delete-user" data-user="${esc(u.username)}" aria-label="Delete">${icon('trash', 'sm')}</button>` : '<span style="width:34px"></span>'}
      </div>`).join('')}</div></div></div>`;
  S.users = users;
};

// Settings ---------------------------------------------------------------------
RENDER.settings = async c => {
  const s = await api.get('/api/settings');
  const t = s.telegram || {}, n = s.network || {}, em = s.email || {};
  const tog = (id, title, desc, on) => `<div class="toggle-row"><div><div class="t-title">${title}</div>${desc ? `<div class="t-desc">${desc}</div>` : ''}</div><label class="switch"><input type="checkbox" id="${id}" ${on ? 'checked' : ''}/><span></span></label></div>`;
  c.innerHTML = `<div class="stack narrow">
    <div class="card">
      <div class="card-head"><div><div class="card-title">App version</div><div class="card-desc">Version <span class="mono">${esc(PAGE_BUILD || 'unknown')}</span>. After an update, open pages clear their saved files and reload on their own. If something still looks out of date, clear the cache here.</div></div>
        <button class="btn btn-secondary" data-action="clear-cache" data-busy="Clearing">${icon('refresh', 'sm')}Clear cache and reload</button></div>
    </div>
    <div class="card">
      <div class="card-head"><div><div class="card-title">Stuck prints</div><div class="card-desc">A print still waiting after this long (printer off, out of paper, unreachable) is cancelled, so it doesn't block others or come out hours later. Whoever sent it sees a note next time they open Spool.</div></div></div>
      <div class="card-pad"><div class="row" style="align-items:flex-end">
        <div class="field" style="margin:0"><label>Cancel prints waiting longer than</label>
          <select class="select" id="s-stuck">${[[0.5, '30 minutes'], [1, '1 hour'], [3, '3 hours'], [6, '6 hours'], [24, '1 day'], [0, 'Never cancel']].map(([v, l]) => `<option value="${v}"${Number(s.stuckJobHours ?? 3) === v ? ' selected' : ''}>${l}</option>`).join('')}</select></div>
        <button class="btn btn-primary" data-action="save-stuck" data-busy="Saving">Save</button></div></div>
    </div>
    <div class="card">
      <div class="card-head"><div><div class="card-title">Email</div><div class="card-desc">The mail server Spool sends alerts through. Who gets which alerts is set on each printer (Edit printer → Email alerts to).</div></div></div>
      <div class="card-pad">
        <div class="grid-2">
          <div class="field"><label>SMTP server</label><input class="input mono" id="e-host" placeholder="smtp.gmail.com" value="${esc(em.host || '')}" autocomplete="off"/></div>
          <div class="grid-2" style="gap:12px">
            <div class="field"><label>Port</label><input class="input" type="number" id="e-port" value="${esc(em.port || 587)}"/></div>
            <div class="field"><label>Security</label><select class="select" id="e-security">${[['starttls', 'STARTTLS'], ['ssl', 'SSL/TLS'], ['none', 'None']].map(([k, l]) => `<option value="${k}"${(em.security || 'starttls') === k ? ' selected' : ''}>${l}</option>`).join('')}</select></div>
          </div>
          <div class="field"><label>Username</label><input class="input" id="e-user" placeholder="you@gmail.com" value="${esc(em.user || '')}" autocomplete="off"/></div>
          <div class="field"><label>Password</label><input class="input" type="password" id="e-pass" placeholder="${em.hasPass ? 'Saved (leave blank to keep)' : 'App password'}" autocomplete="new-password"/></div>
        </div>
        <div class="field"><label>From address <span class="muted" style="font-weight:400">(optional)</span></label><input class="input" id="e-from" placeholder="Spool &lt;you@gmail.com&gt;" value="${esc(em.from || '')}"/><span class="hint">Leave blank to send from the username.</span></div>
        <div class="row" style="margin-top:6px;flex-wrap:wrap"><button class="btn btn-primary" data-action="save-email" data-busy="Saving">Save</button>
          <input class="input" id="e-test-to" type="email" placeholder="Send a test to…" style="max-width:240px"/><button class="btn btn-secondary" data-action="test-email" data-busy="Sending">${icon('send', 'sm')}Send test</button></div>
        <details style="margin-top:16px"><summary class="muted" style="cursor:pointer;font-size:13px">Using Gmail?</summary>
          <div class="callout" style="margin-top:10px"><ol>
            <li>Server <code>smtp.gmail.com</code>, port <code>587</code>, STARTTLS.</li>
            <li>Username is your Gmail address. The password is an <b>app password</b> (Google Account → Security → 2-Step Verification → App passwords), not your normal password.</li></ol></div></details>
      </div>
    </div>
    <div class="card">
      <div class="card-head"><div><div class="card-title">Telegram alerts</div><div class="card-desc">Get a message when toner runs low, paper runs out, or a printer goes offline.</div></div>
        <label class="switch"><input type="checkbox" id="s-enabled" ${t.enabled ? 'checked' : ''}/><span></span></label></div>
      <div class="card-pad">
        <div class="field"><label>Bot token</label><input class="input mono" id="s-token" placeholder="123456:ABC-DEF…" value="${esc(t.botToken || '')}" autocomplete="off"/></div>
        <div class="field"><label>Chat ID</label><input class="input mono" id="s-chatid" placeholder="-1001234567890" value="${esc(t.chatId || '')}"/></div>
        <div class="grid-2">
          <div class="field"><label>Low toner threshold (%)</label><input class="input" type="number" id="s-threshold" min="1" max="90" value="${t.tonerThreshold ?? 20}"/></div>
          <div class="field"><label>Repeat alerts after (minutes)</label><input class="input" type="number" id="s-cooldown" min="5" value="${t.cooldownMinutes ?? 240}"/></div>
        </div>
        ${tog('s-toner', 'Low toner', '', t.alertToner !== false)}
        ${tog('s-offline', 'Printer offline', 'Only after several failed checks, to avoid false alarms', t.alertOffline !== false)}
        ${tog('s-jams', 'Jams, open covers and service requests', '', t.alertJams !== false)}
        ${tog('s-tray', 'Paper tray empty', '', t.alertTrayEmpty !== false)}
        <div class="row" style="margin-top:16px"><button class="btn btn-primary" data-action="save-telegram" data-busy="Saving">Save</button><button class="btn btn-secondary" data-action="test-telegram" data-busy="Sending">${icon('send', 'sm')}Send test</button></div>
        <details style="margin-top:18px"><summary class="muted" style="cursor:pointer;font-size:13px">How do I get a bot token and chat ID?</summary>
          <div class="callout" style="margin-top:10px"><ol>
            <li>In Telegram, message <code>@BotFather</code>, send <code>/newbot</code>, and copy the token.</li>
            <li>Send your new bot any message, then open <code>https://api.telegram.org/bot&lt;TOKEN&gt;/getUpdates</code>. Your chat ID is the <code>chat.id</code> value. For a group, add the bot to the group first.</li>
            <li>Paste both above, save, then send a test.</li></ol></div></details>
      </div>
    </div>
    <div class="card">
      <div class="card-head"><div><div class="card-title">Demo mode</div><div class="card-desc">Adds two pretend printers and a pretend scanner so you can try everything, including simple mode, without real hardware. Nothing really prints. Your real printers keep working alongside them.</div></div>
        <label class="switch"><input type="checkbox" id="s-demo" data-action="toggle-demo" ${s.demoMode ? 'checked' : ''}/><span></span></label></div>
    </div>
    <div class="card card-pad">
      <div class="card-title">Network</div><div class="card-desc" style="margin-bottom:16px">The subnet the Discover page scans by default.</div>
      <div class="row" style="align-items:flex-end"><div class="field" style="margin:0;flex:1"><label>Default subnet</label><input class="input mono" id="s-subnet" placeholder="192.168.1.0/24" value="${esc(n.scanSubnet || '')}"/></div>
        <button class="btn btn-secondary" data-action="save-network" data-busy="Saving">Save</button></div>
    </div></div>`;
};

// ── Modals: printer, details, users ─────────────────────────────────────────
// One box per supply for the cartridge to buy. Empty means "let Spool work it out", and the
// box shows what that is.
const PART_EXAMPLE = { black: 'HP 67XL Black', color: 'HP 67XL Tri-color', cyan: 'HP 206X Cyan', magenta: 'HP 206X Magenta', yellow: 'HP 206X Yellow', drum: 'HP 32A Drum' };
const KIND_LABELS = { black: 'Black', color: 'Color (tri-color)', cyan: 'Cyan', magenta: 'Magenta', yellow: 'Yellow', drum: 'Drum' };
function cartridgeRows(p) {
  const saved = p.parts || {}, rows = new Map();
  for (const t of p.toners || []) {
    const key = t.key || '';
    if (!key || rows.has(key)) continue;
    rows.set(key, { label: KIND_LABELS[key] || t.name, auto: t.buy ? (t.buy.custom ? t.buy.auto : t.buy.part) : '' });
  }
  for (const k of Object.keys(saved)) if (!rows.has(k)) rows.set(k, { label: KIND_LABELS[k] || k, auto: '' });
  if (!rows.size) for (const k of ['black', 'color']) rows.set(k, { label: KIND_LABELS[k], auto: '' });
  return `<div class="field"><label>Cartridges to buy <span class="muted" style="font-weight:400">(optional)</span></label>
    <div class="hint" style="margin:-2px 0 8px">Leave a box empty to use what Spool finds. Type your own, e.g. a brand you prefer; it shows on the Supplies page and in simple mode.</div>
    <div class="parts-grid">${[...rows].map(([k, r]) => `<label class="part-row"><span>${esc(r.label)}</span>
      <input class="input" data-part="${esc(k)}" value="${esc(saved[k] || '')}" placeholder="${esc(r.auto || 'e.g. ' + (PART_EXAMPLE[k] || 'HP 67XL Black'))}" maxlength="80"/></label>`).join('')}</div></div>`;
}
// Email alerts for one printer: who gets them and which ones.
const EMAIL_KINDS = [['toner', 'Low ink or toner', true], ['tray', 'Out of paper', true], ['jams', 'Jams, open doors and errors', true], ['offline', 'Printer offline', false]];
function emailRows(v) {
  const on = Object.assign(Object.fromEntries(EMAIL_KINDS.map(([k, , d]) => [k, d])), v.emailAlerts || {});
  return `<div class="field email-alerts"><label>Email alerts to <span class="muted" style="font-weight:400">(optional)</span></label>
    <input class="input" id="pm-email" type="text" inputmode="email" autocomplete="off" placeholder="dad@example.com, mom@example.com" value="${esc((v.emailTo || []).join(', '))}"/>
    <div class="email-kinds">${EMAIL_KINDS.map(([k, l]) => `<label class="check"><input type="checkbox" data-email-kind="${k}" ${on[k] ? 'checked' : ''}/>${l}</label>`).join('')}</div>
    <span class="hint">Only about this printer. Separate addresses with commas. Needs an email server in Settings → Email.</span></div>`;
}
function printerModal(p, prefill = {}) {
  const v = { brand: 'generic', community: 'public', alertsEnabled: true, ...prefill, ...(p || {}) };
  const brands = [['canon', 'Canon'], ['hp', 'HP'], ['brother', 'Brother'], ['epson', 'Epson'], ['ricoh', 'Ricoh'], ['xerox', 'Xerox'], ['generic', 'Other']];
  const m = openModal({
    title: p ? 'Edit printer' : 'Add printer',
    desc: p ? '' : 'Spool monitors the printer over SNMP and can set up printing and scanning for you.',
    body: `<form class="modal-body" id="pm-form">
      <div class="grid-2">
        <div class="field"><label>Name</label><input class="input" id="pm-name" required placeholder="Office-Printer" value="${esc(v.name || '')}"/></div>
        <div class="field"><label>IP address</label><input class="input mono" id="pm-ip" required placeholder="192.168.1.50" value="${esc(v.ip || '')}"/></div>
        <div class="field"><label>Brand</label><select class="select" id="pm-brand">${brands.map(([k, l]) => `<option value="${k}"${v.brand === k ? ' selected' : ''}>${l}</option>`).join('')}</select></div>
        <div class="field"><label>SNMP community</label><input class="input" id="pm-community" value="${esc(v.community || 'public')}"/></div>
      </div>
      <div class="field"><label>Location <span class="muted" style="font-weight:400">(optional)</span></label><input class="input" id="pm-location" placeholder="Kitchen, upstairs office…" value="${esc(v.location || '')}"/></div>
      ${p ? cartridgeRows(p) : ''}
      <div class="toggle-row"><div><div class="t-title">Telegram alerts</div><div class="t-desc">Send alerts for this printer</div></div><label class="switch"><input type="checkbox" id="pm-alerts" ${v.alertsEnabled !== false ? 'checked' : ''}/><span></span></label></div>
      ${emailRows(v)}
      <div class="toggle-row"><div><div class="t-title">${p ? 'Re-create' : 'Create'} print &amp; scan queue</div><div class="t-desc">Sets up driverless printing (IPP Everywhere) and scanning (eSCL). The queue uses the name above.</div></div><label class="switch"><input type="checkbox" id="pm-provision" ${p ? '' : 'checked'}/><span></span></label></div>
    </form>`,
    foot: `${p ? `<button class="btn btn-danger-ghost" data-action="delete-printer" data-id="${p.id}" style="margin-right:auto">${icon('trash', 'sm')}Remove</button>` : ''}<button class="btn btn-secondary" data-close>Cancel</button><button class="btn btn-primary" id="pm-save" data-busy="Saving">${p ? 'Save' : 'Add printer'}</button>`,
  });
  const save = async e => {
    e && e.preventDefault();
    const body = {
      name: $('#pm-name').value.trim(), ip: $('#pm-ip').value.trim(), brand: $('#pm-brand').value,
      community: $('#pm-community').value.trim() || 'public', location: $('#pm-location').value.trim(),
      alertsEnabled: $('#pm-alerts').checked, autoProvision: $('#pm-provision').checked,
      emailTo: $('#pm-email').value,
      emailAlerts: Object.fromEntries([...document.querySelectorAll('[data-email-kind]')].map(c => [c.dataset.emailKind, c.checked])),
    };
    if (p) { body.parts = {}; document.querySelectorAll('[data-part]').forEach(i => { if (i.value.trim()) body.parts[i.dataset.part] = i.value.trim(); }); }
    if (!body.name || !body.ip) return toast('Name and IP address are required', 'bad');
    await withBusy($('#pm-save'), async () => {
      try {
        const d = p ? await api.put('/api/printers/' + p.id, body) : await api.post('/api/printers', body);
        m.close();
        toast(p ? 'Printer saved' : 'Printer added');
        if (body.autoProvision && d.provision) {
          const { cups, scan } = d.provision;
          if (!cups.ok) toast('Print queue not created: ' + cups.error, 'bad');
          if (!scan.ok) toast('Scanner not set up: ' + scan.error, 'bad');
        }
        route();
      } catch (err) { toast(err.message, 'bad'); }
    });
  };
  $('#pm-save').addEventListener('click', save);
  $('#pm-form').addEventListener('submit', save);
}

function detailsDrawer(p, tab = 'info') {
  const kv = [['IP address', p.ip], ['Model', p.model], ['Serial', p.serial], ['MAC', p.mac], ['Uptime', p.uptime], ['Memory', p.memKB ? Math.round(p.memKB / 1024) + ' MB' : null],
    ['Location', p.location], ['Brand', (p.brand || '').toUpperCase()], ['Community', p.community], ['Last checked', p.lastChecked ? new Date(p.lastChecked).toLocaleTimeString() : null]];
  const hist = p.pageHistory || [];
  let chart = '<p class="muted">Not enough history yet. The chart fills in as pages are printed.</p>';
  if (hist.length > 1) {
    const vals = hist.map(h => h.pages), max = Math.max(...vals), min = Math.min(...vals), range = max - min || 1;
    chart = `<div class="chart">${vals.map((v, i) => `<span style="height:${Math.max(3, Math.round(((v - min) / range) * 100))}%" title="${fmtNum(v)} · ${new Date(hist[i].time).toLocaleString()}"></span>`).join('')}</div>
      <p class="hint" style="margin-top:8px">${fmtNum(max - min)} pages since ${new Date(hist[0].time).toLocaleString()}</p>`;
  }
  const panels = {
    info: `<div class="stack">${p.console_msg ? `<div class="callout">${icon('info')}<div><b>Printer display</b><div class="mono" style="margin-top:2px">${esc(p.console_msg)}</div></div></div>` : ''}
      <div class="kv">${kv.map(([k, v]) => `<div><div class="k">${k}</div><div class="v">${esc(v || '—')}</div></div>`).join('')}</div></div>`,
    supplies: `<div class="stack">${tonerSection(p, true) || '<p class="muted">Printer is offline.</p>'}${(p.trays || []).length ? `<div><div class="mini-label">Paper trays</div><div class="levels">${p.trays.map(t => `<div class="level-row"><div class="level-name">${esc(t.name)}</div><div class="level-pct">${t.unsupported ? '<span class="muted">Not reported</span>' : t.pct + '% · ' + esc(t.status)}</div><div class="bar"><span style="width:${t.unsupported ? 0 : t.pct}%;background:var(--text-2)"></span></div></div>`).join('')}</div></div>` : ''}</div>`,
    alerts: (p.alerts || []).length ? `<div class="stack">${alertsInline(p, 99)}</div>` : emptyState('checkCircle', 'No alerts', '', '', true),
    pages: `<div class="stat-value" style="font-size:34px">${fmtNum(p.pages)}</div><div class="stat-label" style="margin-bottom:18px">Total pages printed</div>${chart}`,
    tools: `<div class="stack" id="dr-tools"><div class="loading"><span class="spinner"></span> Loading…</div></div>`,
  };
  const names = { info: 'Info', supplies: 'Supplies', alerts: `Alerts${(p.alerts || []).length ? ' (' + p.alerts.length + ')' : ''}`, pages: 'Pages', tools: 'Tools' };
  const m = openModal({
    drawer: true, title: esc(p.name), desc: statusPill(p) + `<span class="muted" style="margin-left:8px">${esc(p.location || p.ip)}</span>`,
    body: `<div class="tabs">${Object.keys(panels).map(k => `<button data-tab="${k}">${names[k]}</button>`).join('')}</div><div class="modal-body" id="dr-body" style="flex:1"></div>
      <div class="modal-foot" style="border-top:1px solid var(--border);padding-top:14px"><button class="btn btn-secondary" data-close data-go="print" data-printer="${esc(p.name)}">${icon('printer', 'sm')}Print to this</button><button class="btn btn-secondary" data-close data-action="edit-printer" data-id="${p.id}">${icon('edit', 'sm')}Edit</button></div>`,
  });
  const show = k => { $$('.tabs button', m.el).forEach(b => b.classList.toggle('on', b.dataset.tab === k)); $('#dr-body').innerHTML = panels[k]; if (k === 'tools') fillTools(p); };
  m.el.querySelector('.tabs').addEventListener('click', e => { const b = e.target.closest('[data-tab]'); if (b) show(b.dataset.tab); });
  show(panels[tab] ? tab : 'info');
}

// Tools tab: test page, head cleaning (when the printer takes the command) and the printer's own page.
async function fillTools(p) {
  const box = $('#dr-tools'); if (!box) return;
  let t;
  try { t = await api.get('/api/printers/' + encodeURIComponent(p.id) + '/tools'); } catch (e) { box.innerHTML = `<p class="muted">${esc(e.message)}</p>`; return; }
  if (!box.isConnected) return;
  const row = (title, desc, btn) => `<div class="tool-row"><div><div class="t-title">${title}</div><div class="t-desc">${desc}</div></div>${btn}</div>`;
  box.innerHTML = [
    row('Print a test page', 'Colour bars, a grey scale and fine lines, to check for streaks, faded colours or missing lines.',
      t.queue ? `<button class="btn btn-secondary btn-sm" data-tool="test">${icon('printer', 'sm')}Print</button>` : '<span class="muted">No print queue</span>'),
    row('Clean the print heads', t.canClean ? 'Helps with streaks or missing colours. Uses a little ink; try once or twice, not more.'
        : 'This printer does not take a cleaning command from Spool. Use its own page below (often under Tools or Print quality) or the menu on the printer.',
      t.canClean ? `<button class="btn btn-secondary btn-sm" data-tool="clean">${icon('droplet', 'sm')}Clean</button>` : ''),
    t.webUrl ? row("Open the printer's own page", 'Settings, cleaning, alignment and the printer\'s status. Works from the same network as the printer, or through Tailscale.',
      `<a class="btn btn-secondary btn-sm" href="${esc(t.webUrl)}" target="_blank" rel="noopener">${icon('globe', 'sm')}Open</a>`) : '',
  ].join('');
  box.addEventListener('click', async e => {
    const b = e.target.closest('[data-tool]'); if (!b) return;
    await withBusy(b, async () => {
      try {
        if (b.dataset.tool === 'clean') {
          if (!await confirmDialog({ title: 'Clean the print heads?', message: 'The printer runs its cleaning cycle. It takes a minute or two and uses a little ink.', confirmText: 'Clean' })) return;
          await api.post('/api/printers/' + encodeURIComponent(p.id) + '/clean', {});
          toast('Cleaning started on ' + p.name);
        } else {
          const fd = new FormData();
          fd.append('file', new File([await makeTestPage(p)], 'Spool test page.pdf', { type: 'application/pdf' }));
          fd.append('printer', t.queue); fd.append('copies', '1');
          const r = await fetch('/api/print', { method: 'POST', body: fd });
          const out = await r.json().catch(() => ({}));
          if (!r.ok || out.ok === false) throw new Error(out.error || 'Could not print the test page');
          toast('Test page sent to ' + p.name);
        }
      } catch (err) { toast(err.message, 'bad'); }
    });
  });
}
// A Letter page that shows the usual print problems: colour bars (each ink on its own and mixed),
// a grey ramp, fine lines and small text.
async function makeTestPage(p) {
  const DPI = 150, c = document.createElement('canvas'); c.width = 8.5 * DPI; c.height = 11 * DPI;
  const g = c.getContext('2d'), W = c.width, font = 'system-ui, -apple-system, Segoe UI, Roboto, sans-serif', L = 0.75 * DPI, R = W - L;
  g.fillStyle = '#fff'; g.fillRect(0, 0, W, c.height);
  g.fillStyle = '#111'; g.font = `800 48px ${font}`; g.fillText('Spool test page', L, 1.1 * DPI);
  g.font = `500 24px ${font}`; g.fillStyle = '#444';
  g.fillText(`${p.name}${p.model ? ' · ' + p.model : ''} · ${new Date().toLocaleString()}`, L, 1.45 * DPI);
  const label = (txt, y) => { g.fillStyle = '#111'; g.font = `700 24px ${font}`; g.fillText(txt, L, y); };
  let y = 2.1 * DPI;
  label('Colour bars: each should be solid, with no white lines', y);
  const cols = ['#00aeef', '#ec008c', '#fff200', '#000000', '#ff0000', '#00a651', '#2e3192'];
  const names = ['Cyan', 'Magenta', 'Yellow', 'Black', 'Red', 'Green', 'Blue'];
  const bw = (R - L) / cols.length;
  cols.forEach((col, i) => { g.fillStyle = col; g.fillRect(L + i * bw + 4, y + 18, bw - 8, 1.3 * DPI); g.fillStyle = '#333'; g.font = `500 20px ${font}`; g.fillText(names[i], L + i * bw + 6, y + 18 + 1.3 * DPI + 26); });
  y += 2.1 * DPI;
  label('Grey scale: every step should look different', y);
  for (let i = 0; i < 11; i++) { const v = Math.round(255 * i / 10); g.fillStyle = `rgb(${v},${v},${v})`; g.fillRect(L + i * (R - L) / 11, y + 18, (R - L) / 11, 0.7 * DPI); }
  g.strokeStyle = '#999'; g.lineWidth = 1; g.strokeRect(L, y + 18, R - L, 0.7 * DPI);
  y += 1.3 * DPI;
  label('Fine lines: should be sharp and unbroken', y);
  for (let i = 0; i < 24; i++) { g.strokeStyle = '#000'; g.lineWidth = 1 + (i % 3); const x = L + i * (R - L) / 24; g.beginPath(); g.moveTo(x, y + 20); g.lineTo(x + 0.4 * DPI, y + 20 + 1.1 * DPI); g.stroke(); }
  y += 1.7 * DPI;
  label('Small text: should be easy to read', y);
  [10, 8, 6].forEach((pt, i) => { g.fillStyle = '#000'; g.font = `400 ${Math.round(pt * DPI / 72)}px ${font}`; g.fillText(`${pt} pt: The quick brown fox jumps over the lazy dog. 0123456789`, L, y + 40 + i * 34); });
  y += 2.0 * DPI;
  g.fillStyle = '#666'; g.font = `500 20px ${font}`;
  g.fillText('Streaks or a missing colour? Clean the print heads (Details → Tools), then print this page again.', L, Math.min(y, c.height - 0.8 * DPI), R - L);
  const jpeg = new Uint8Array(await (await new Promise(r => c.toBlob(r, 'image/jpeg', 0.95))).arrayBuffer());
  return pageImagePdf(jpeg, c.width, c.height);
}

async function userModal(u) {
  await Promise.all([loadCups(), S.printers.length ? null : loadPrinters().catch(() => {})]);
  const access = new Set((u && u.printerAccess) || []);
  const role = (u && u.role) || 'user';
  const m = openModal({
    title: u ? 'Edit ' + esc(u.displayName || u.username) : 'Add user', wide: true,
    body: `<form class="modal-body" id="um-form" autocomplete="off">
      <div class="grid-2">
        <div class="field"><label>Name</label><input class="input" id="um-display" placeholder="Mom" value="${esc((u && u.displayName) || '')}"/><span class="hint">Shown on their screen: "Hello, Mom"</span></div>
        <div class="field"><label>Username</label><input class="input" id="um-username" placeholder="mom" value="${esc((u && u.username) || '')}" ${u ? 'disabled' : 'required'} autocapitalize="none"/></div>
      </div>
      <div class="grid-2">
        <div class="field"><label>${u ? 'New password' : 'Password'}</label><input class="input" type="password" id="um-password" autocomplete="new-password" placeholder="${u ? 'Leave blank to keep' : ''}" ${u ? '' : 'required'}/></div>
        <div class="field"><label>Role</label><div class="segmented" data-seg="role" style="align-self:flex-start"><button type="button" class="${role === 'user' ? 'on' : ''}" data-val="user">User</button><button type="button" class="${role === 'admin' ? 'on' : ''}" data-val="admin">Admin</button></div></div>
      </div>
      <div id="um-user-opts">
        <div class="card card-pad" style="background:var(--surface-2);box-shadow:none;margin-bottom:14px">
          <div class="toggle-row" style="padding:0;border:0"><div><div class="t-title">${icon('smile', 'sm')} Simple mode</div><div class="t-desc">A focused print screen with large controls, without the admin dashboard. Stays signed in for a year.</div></div>
            <label class="switch"><input type="checkbox" id="um-simple" ${u && u.simpleMode ? 'checked' : ''}/><span></span></label></div>
          <div class="field" id="um-simple-printer-wrap" style="margin:12px 0 0"><label>Always print to</label>
            <select class="select" id="um-simple-printer"><option value="">Let them choose (or the only one available)</option>${S.cups.map(n => `<option value="${esc(n)}"${u && u.simplePrinter === n ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select>
            <span class="hint">Pick one printer and they skip the choice entirely.</span></div>
        </div>
        <div class="field"><label>Printers they can use</label>
          <div class="check-list">${S.printers.length ? S.printers.map(p => `<label class="check"><input type="checkbox" class="um-printer" value="${p.id}" ${access.has(p.id) ? 'checked' : ''}/>${esc(p.name)}<span class="muted" style="margin-left:auto">${esc(p.location || '')}</span></label>`).join('') : '<div class="muted" style="padding:8px 10px">No printers yet</div>'}</div>
          <span class="hint">Leave all unticked to allow every printer.</span></div>
      </div>
    </form>`,
    foot: `<button class="btn btn-secondary" data-close>Cancel</button><button class="btn btn-primary" id="um-save" data-busy="Saving">${u ? 'Save' : 'Create user'}</button>`,
  });
  const sync = () => {
    const r = $('[data-seg="role"] .on', m.el).dataset.val;
    $('#um-user-opts').style.display = r === 'user' ? '' : 'none';
    $('#um-simple-printer-wrap').style.display = $('#um-simple').checked ? '' : 'none';
  };
  m.el.addEventListener('click', e => { if (e.target.closest('[data-seg="role"]')) setTimeout(sync); });
  $('#um-simple').addEventListener('change', sync); sync();
  const save = async e => {
    e && e.preventDefault();
    const body = {
      displayName: $('#um-display').value.trim(),
      role: $('[data-seg="role"] .on', m.el).dataset.val,
      printerAccess: $$('.um-printer:checked', m.el).map(x => /^\d+$/.test(x.value) ? Number(x.value) : x.value),
      simpleMode: $('#um-simple').checked,
      simplePrinter: $('#um-simple-printer').value,
    };
    const pw = $('#um-password').value;
    if (pw) body.password = pw;
    if (!u) { body.username = $('#um-username').value.trim(); if (!body.username || !pw) return toast('Username and password are required', 'bad'); }
    await withBusy($('#um-save'), async () => {
      try {
        if (u) await api.put('/api/users/' + encodeURIComponent(u.username), body); else await api.post('/api/users', body);
        m.close(); toast(u ? 'User saved' : 'User created');
        await route();
        if (!u && body.role === 'user' && body.simpleMode) loginLinkModal(body.username);
      } catch (err) { toast(err.message, 'bad'); }
    });
  };
  $('#um-save').addEventListener('click', save);
  $('#um-form').addEventListener('submit', save);
}

function loginLinkModal(username) {
  const u = (S.users || []).find(x => x.username === username) || { username };
  const who = esc(u.displayName || u.username);
  const m = openModal({
    title: `Sign-in link for ${who}`,
    desc: `Open this link on ${who}'s phone, tablet or computer and they're signed in for a year, no password needed. Then add it to their home screen.`,
    body: `<div class="modal-body" id="ll-body">
      ${u.hasLoginLink ? `<div class="callout" style="margin-bottom:14px">${icon('info')}<div>A link already exists, but for security it can't be shown again. Making a new one stops the old link from working (devices already signed in stay signed in).</div></div>` : ''}
      <div class="row" style="justify-content:center"><button class="btn btn-primary btn-lg" id="ll-make">${icon('link')}${u.hasLoginLink ? 'Make a new link' : 'Make sign-in link'}</button></div></div>`,
    foot: u.hasLoginLink ? `<button class="btn btn-danger-ghost" id="ll-revoke" style="margin-right:auto">Turn off link</button><button class="btn btn-secondary" data-close>Close</button>` : `<button class="btn btn-secondary" data-close>Close</button>`,
  });
  $('#ll-make').addEventListener('click', async e => {
    await withBusy(e.currentTarget, async () => {
      try {
        const [d, cups] = await Promise.all([api.post('/api/users/' + encodeURIComponent(username) + '/login-link'), loadCups()]);
        $('#ll-body').innerHTML = `<div class="stack" style="align-items:center;text-align:center">
          ${d.qr ? `<div style="width:220px;background:#fff;padding:10px;border-radius:14px;border:1px solid var(--border)">${d.qr}</div><p class="muted" style="font-size:13px">Point ${who}'s phone camera at this code.</p>` : ''}
          ${d.qrPng ? `<div class="row" style="justify-content:center;flex-wrap:wrap;gap:8px">
            <button class="btn btn-secondary" id="ll-download">${icon('download', 'sm')}Download QR code</button></div>
            ${cups.length ? `<div class="row" style="justify-content:center;flex-wrap:wrap;gap:8px"><span class="muted" style="font-size:13px;width:100%">Or print it:</span><select class="select" id="ll-printer" aria-label="Printer" style="width:auto;max-width:200px">${cups.map(n => `<option value="${esc(n)}"${queueKey(n) === queueKey(u.simplePrinter || S.cupsDefault || '') ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select>
            <select class="select" id="ll-size" aria-label="Card size" style="width:auto">${Object.entries(CARD_SIZES).map(([k, [label]]) => `<option value="${k}"${k === 'half' ? ' selected' : ''}>${label}</option>`).join('')}</select>
            <button class="btn btn-secondary" id="ll-print">${icon('printer', 'sm')}Print card</button></div>` : ''}` : ''}
          <div class="row" style="width:100%"><input class="input mono" readonly value="${esc(d.url)}" id="ll-url" style="font-size:12.5px"/><button class="btn btn-secondary" data-action="copy" data-text="${esc(d.url)}">${icon('copy', 'sm')}Copy</button></div>
          <div class="callout" style="text-align:left">${icon('alert')}<div>Anyone with this link can print as ${who}. Send it only to them, e.g. by text message.</div></div></div>`;
        const dl = $('#ll-download');
        dl && dl.addEventListener('click', () => downloadSignInCard(u.displayName || u.username, d.qrPng).catch(err => toast(err.message, 'bad')));
        const pr = $('#ll-print');
        pr && pr.addEventListener('click', async ev => {
          await withBusy(ev.currentTarget, async () => {
            try {
              const name = u.displayName || u.username, printer = $('#ll-printer').value;
              const fd = new FormData();
              fd.append('file', new File([await makeSignInPage(name, d.qrPng, $('#ll-size').value)], cardFileName(name).replace(/\.png$/, '.pdf'), { type: 'application/pdf' }));
              fd.append('printer', printer); fd.append('copies', '1');
              const r = await fetch('/api/print', { method: 'POST', body: fd });
              const out = await r.json().catch(() => ({}));
              if (!r.ok || out.ok === false) throw new Error(out.error || 'Could not print the card');
              toast('Sign-in card sent to ' + printer);
            } catch (err) { toast(err.message, 'bad'); }
          });
        });
        if (S.view === 'users') RENDER.users($('#content').firstElementChild).catch(() => {});
      } catch (err) { toast(err.message, 'bad'); }
    });
  });
  const rv = $('#ll-revoke');
  rv && rv.addEventListener('click', async () => {
    try { await api.del('/api/users/' + encodeURIComponent(username) + '/login-link'); m.close(); toast('Sign-in link turned off'); route(); }
    catch (err) { toast(err.message, 'bad'); }
  });
}

// A printable card with the sign-in QR code, the person's name and how to use it (PNG).
async function makeSignInCardCanvas(name, qrPng) {
  const img = new Image();
  await new Promise((ok, bad) => { img.onload = ok; img.onerror = () => bad(new Error('Could not make the picture')); img.src = qrPng; });
  const W = 900, H = 1260, c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d'), font = 'system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif';
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, W, H);
  g.textAlign = 'center'; g.fillStyle = '#111111';
  g.font = `800 56px ${font}`; g.fillText('Sign in to Spool', W / 2, 110);
  g.font = `500 34px ${font}`; g.fillStyle = '#555555'; g.fillText('for ' + name, W / 2, 162);
  g.drawImage(img, (W - 640) / 2, 200, 640, 640);
  g.textAlign = 'left'; g.fillStyle = '#111111'; g.font = `600 32px ${font}`;
  ['1.  Open the camera on your phone.', '2.  Point it at this code and tap the link.', '3.  Add Spool to your home screen.']
    .forEach((t, i) => g.fillText(t, 110, 920 + i * 58));
  g.fillStyle = '#9a4a00'; g.font = `500 26px ${font}`; g.textAlign = 'center';
  g.fillText('Keep this private: anyone with this code can print as ' + name + '.', W / 2, 1150, W - 80);
  return c;
}
const makeSignInCard = async (name, qrPng) => { const c = await makeSignInCardCanvas(name, qrPng); return new Promise(r => c.toBlob(r, 'image/png')); };
// Card sizes for printing, by width in inches (the card is 5:7).
const CARD_SIZES = { full: ['Full page', 7], half: ['Half page (5 × 7 in)', 5], quarter: ['Quarter (3.5 × 4.9 in)', 3.5], pocket: ['Pocket (2.5 × 3.5 in)', 2.5] };
// A whole Letter page with the card at its real size, so the printer doesn't stretch it to
// fill the sheet. Smaller cards get a dashed line to cut along.
async function makeSignInPage(name, qrPng, size) {
  const card = await makeSignInCardCanvas(name, qrPng), DPI = 150, wIn = (CARD_SIZES[size] || CARD_SIZES.full)[1];
  const c = document.createElement('canvas'); c.width = 8.5 * DPI; c.height = 11 * DPI;
  const g = c.getContext('2d');
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, c.width, c.height);
  const w = wIn * DPI, h = w * card.height / card.width, x = (c.width - w) / 2, y = 0.75 * DPI;
  g.drawImage(card, x, y, w, h);
  if (wIn < 7) { g.setLineDash([14, 10]); g.strokeStyle = '#9a9a9a'; g.lineWidth = 2; g.strokeRect(x - 6, y - 6, w + 12, h + 12); }
  const jpeg = new Uint8Array(await (await new Promise(r => c.toBlob(r, 'image/jpeg', 0.92))).arrayBuffer());
  return pageImagePdf(jpeg, c.width, c.height);
}
// A one-page Letter PDF showing a JPEG over the whole page. A PDF prints at its real size;
// a picture may be scaled to fill the paper.
function pageImagePdf(jpeg, wPx, hPx) {
  const enc = new TextEncoder(), parts = [], offs = [];
  let len = 0;
  const put = p => { const b = typeof p === 'string' ? enc.encode(p) : p; parts.push(b); len += b.length; };
  const obj = (n, body) => { offs[n] = len; put(n + ' 0 obj\n'); body(); put('\nendobj\n'); };
  const content = 'q 612 0 0 792 0 0 cm /Im0 Do Q';
  put('%PDF-1.4\n');
  obj(1, () => put('<< /Type /Catalog /Pages 2 0 R >>'));
  obj(2, () => put('<< /Type /Pages /Kids [3 0 R] /Count 1 >>'));
  obj(3, () => put('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>'));
  obj(4, () => { put(`<< /Type /XObject /Subtype /Image /Width ${wPx} /Height ${hPx} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`); put(jpeg); put('\nendstream'); });
  obj(5, () => put(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`));
  const xref = len;
  put('xref\n0 6\n0000000000 65535 f \n' + [1, 2, 3, 4, 5].map(n => String(offs[n]).padStart(10, '0') + ' 00000 n \n').join(''));
  put(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(parts, { type: 'application/pdf' });
}
const cardFileName = name => 'spool-sign-in-' + (String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'card') + '.png';
async function downloadSignInCard(name, qrPng) {
  const blob = await makeSignInCard(name, qrPng);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = cardFileName(name);
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

async function saveEmail() {
  const pass = $('#e-pass').value;
  await api.post('/api/settings', { email: { host: $('#e-host').value.trim(), port: Number($('#e-port').value) || 587, security: $('#e-security').value,
    user: $('#e-user').value.trim(), from: $('#e-from').value.trim(), ...(pass ? { pass } : {}) } });
  if (pass) { $('#e-pass').value = ''; $('#e-pass').placeholder = 'Saved (leave blank to keep)'; }
}

// ── Actions (event delegation) ────────────────────────────────────────────────
// Real printers have numeric ids, demo printers text ones; data attributes are always text.
const printerById = id => S.printers.find(p => String(p.id) === String(id));
const ACTIONS = {
  'use-simple': () => useSimpleMode(),
  'clear-cache': btn => { btn.disabled = true; clearCacheAndReload(); },
  refresh: async btn => {
    await withBusy(btn, async () => {
      if (['overview', 'alerts', 'supplies'].includes(S.view)) await loadPrinters(true);
      await route();
    });
  },
  'add-printer': () => printerModal(null),
  'edit-printer': el => printerModal(printerById(el.dataset.id)),
  'delete-printer': async el => {
    const p = printerById(el.dataset.id);
    if (!await confirmDialog({ title: `Remove ${p ? p.name : 'printer'}?`, message: 'Spool stops monitoring it and removes its print queue and scanner. Anything still waiting to print on it is cancelled.', confirmText: 'Remove', danger: true })) return;
    $$('.overlay').forEach(o => o.remove());
    try { await api.del('/api/printers/' + el.dataset.id); toast('Printer removed'); route(); } catch (e) { toast(e.message, 'bad'); }
  },
  details: el => { const p = printerById(el.dataset.id); if (p) detailsDrawer(p, el.dataset.tab); },
  print: btn => submitPrint(btn),
  'clear-file': () => { printState.file = null; $('#file-slot').innerHTML = ''; $('#pf').value = ''; showPhotoField(false); },
  scan: async btn => {
    const device = $('#scan-device').value, source = $('[data-seg="source"] .on').dataset.val;
    const st = $('#scan-status');
    st.innerHTML = `<div class="status-box info"><span class="spinner"></span>Scanning… this can take up to a minute.</div>`;
    await withBusy(btn, async () => {
      try { const d = await api.post('/api/scans/trigger', { device, source }); toast('Saved ' + d.name); route(); }
      catch (e) { st.innerHTML = `<div class="status-box bad">${icon('alertCircle')}${esc(e.message)}</div>`; }
    });
  },
  'delete-scan': async el => {
    if (!await confirmDialog({ title: 'Delete this scan?', message: el.dataset.name, confirmText: 'Delete', danger: true })) return;
    try { await api.del('/api/scans/' + encodeURIComponent(el.dataset.name)); toast('Scan deleted'); route(); } catch (e) { toast(e.message, 'bad'); }
  },
  'cancel-job': async el => { try { await api.post('/api/cups/jobs/' + encodeURIComponent(el.dataset.id) + '/cancel'); toast('Job cancelled'); route(); } catch (e) { toast(e.message, 'bad'); } },
  'cups-pause': async el => { try { await api.post('/api/cups/printers/' + encodeURIComponent(el.dataset.name) + '/pause'); toast('Queue paused'); route(); } catch (e) { toast(e.message, 'bad'); } },
  'cups-resume': async el => { try { await api.post('/api/cups/printers/' + encodeURIComponent(el.dataset.name) + '/resume'); toast('Queue resumed'); route(); } catch (e) { toast(e.message, 'bad'); } },
  'cups-default': async el => { try { await api.post('/api/cups/printers/' + encodeURIComponent(el.dataset.name) + '/default'); toast('Default printer set'); route(); } catch (e) { toast(e.message, 'bad'); } },
  'snmp-discover': async btn => {
    const cidr = $('#disc-cidr').value.trim(), community = $('#disc-community').value.trim() || 'public';
    const out = $('#snmp-results');
    out.innerHTML = `<div class="loading" style="padding:28px"><span class="spinner"></span> Scanning ${esc(cidr)}…</div>`;
    await withBusy(btn, async () => {
      try {
        const d = await api.get('/api/discover/snmp?cidr=' + encodeURIComponent(cidr) + '&community=' + encodeURIComponent(community));
        const rs = d.results || [];
        out.innerHTML = rs.length ? `<div class="list" style="border-top:1px solid var(--border)">${rs.map(r => `<div class="list-item">
          <div class="pcard-icon">${icon('printer')}</div><div class="list-main"><div class="list-title mono">${esc(r.ip)}</div><div class="list-sub">${esc(r.descr)}</div></div>
          ${r.alreadyAdded ? `<span class="pill ok">${icon('check', 'sm')}Added</span>` : `<button class="btn btn-secondary btn-sm" data-action="add-found" data-ip="${esc(r.ip)}" data-descr="${esc(r.descr)}">${icon('plus', 'sm')}Add</button>`}
        </div>`).join('')}</div>` : emptyState('search', 'Nothing found', `No devices answered SNMP on ${esc(cidr)}. Check the subnet and community string.`, '', true);
      } catch (e) { out.innerHTML = emptyState('alertCircle', 'Scan failed', esc(e.message), '', true); }
    });
  },
  'add-found': el => printerModal(null, { ip: el.dataset.ip, name: (el.dataset.descr || '').split(/[;,]/)[0].trim().replace(/\s+/g, '-').slice(0, 30), community: $('#disc-community').value.trim() || 'public' }),
  'cups-discover': async btn => {
    const out = $('#cups-results');
    out.innerHTML = `<div class="loading" style="padding:28px"><span class="spinner"></span> Asking CUPS…</div>`;
    await withBusy(btn, async () => {
      try {
        const found = (await api.get('/api/cups/discover')).found || [];
        out.innerHTML = found.length ? `<div class="list">${found.map(f => `<div class="list-item">
          <div class="pcard-icon">${icon('globe')}</div><div class="list-main"><div class="list-title">${esc(f.name || f.uri)}</div><div class="list-sub mono">${esc(f.uri)}</div></div>
          <button class="btn btn-secondary btn-sm" data-action="add-cups" data-uri="${esc(f.uri)}" data-name="${esc(f.name || '')}">${icon('plus', 'sm')}Add queue</button></div>`).join('')}</div>`
          : emptyState('search', 'Nothing found', 'CUPS could not see any printers. Make sure the printer is on and supports IPP.', '', true);
      } catch (e) { out.innerHTML = emptyState('alertCircle', 'Search failed', esc(e.message), '', true); }
    });
  },
  'add-cups': async el => {
    const name = await promptDialog({ title: 'Add print queue', message: 'Use the same name as the monitored printer so Spool can link them.', label: 'Queue name', value: (el.dataset.name || 'Printer').replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'Printer', confirmText: 'Add' });
    if (!name) return;
    try { const d = await api.post('/api/cups/discover/add', { name, uri: el.dataset.uri }); toast(`Added as "${d.name}"`); } catch (e) { toast(e.message, 'bad'); }
  },
  'add-user': () => userModal(null),
  'edit-user': el => userModal((S.users || []).find(u => u.username === el.dataset.user)),
  'delete-user': async el => {
    if (!await confirmDialog({ title: `Delete ${el.dataset.user}?`, message: 'They will be signed out everywhere.', confirmText: 'Delete', danger: true })) return;
    try { await api.del('/api/users/' + encodeURIComponent(el.dataset.user)); toast('User deleted'); route(); } catch (e) { toast(e.message, 'bad'); }
  },
  'login-link': el => loginLinkModal(el.dataset.user),
  'save-email': async btn => withBusy(btn, () => saveEmail().then(() => toast('Email settings saved')).catch(e => toast(e.message, 'bad'))),
  'test-email': async btn => withBusy(btn, async () => {
    const to = $('#e-test-to').value.trim();
    if (!to) return toast('Enter an address to send the test to', 'bad');
    try { await saveEmail(); await api.post('/api/settings/test-email', { to }); toast('Test email sent to ' + to); } catch (e) { toast(e.message, 'bad'); }
  }),
  'save-stuck': async btn => withBusy(btn, async () => {
    try { await api.post('/api/settings', { stuckJobHours: Number($('#s-stuck').value) }); toast('Saved'); } catch (e) { toast(e.message, 'bad'); }
  }),
  'save-telegram': async btn => withBusy(btn, async () => {
    try {
      await api.post('/api/settings', { telegram: {
        enabled: $('#s-enabled').checked, botToken: $('#s-token').value.trim(), chatId: $('#s-chatid').value.trim(),
        tonerThreshold: Number($('#s-threshold').value) || 20, cooldownMinutes: Number($('#s-cooldown').value) || 240,
        alertToner: $('#s-toner').checked, alertOffline: $('#s-offline').checked, alertJams: $('#s-jams').checked, alertTrayEmpty: $('#s-tray').checked,
      } });
      toast('Settings saved');
    } catch (e) { toast(e.message, 'bad'); }
  }),
  'test-telegram': async btn => {
    const botToken = $('#s-token').value.trim(), chatId = $('#s-chatid').value.trim();
    if (!botToken || !chatId) return toast('Enter a bot token and chat ID first', 'bad');
    await withBusy(btn, async () => {
      try { await api.post('/api/settings/test-telegram', { botToken, chatId }); toast('Test message sent. Check Telegram.'); } catch (e) { toast(e.message, 'bad'); }
    });
  },
  'demo-off': async btn => withBusy(btn, async () => { await setDemo(false); }),
  'toggle-demo': async el => { el.disabled = true; try { await setDemo(el.checked); } finally { el.disabled = false; } },
  'save-network': async btn => withBusy(btn, async () => {
    try { await api.post('/api/settings', { network: { scanSubnet: $('#s-subnet').value.trim() } }); toast('Network settings saved'); } catch (e) { toast(e.message, 'bad'); }
  }),
  copy: async el => {
    try { await navigator.clipboard.writeText(el.dataset.text); toast('Copied'); }
    catch { const i = el.parentElement.querySelector('input'); if (i) { i.select(); document.execCommand('copy'); toast('Copied'); } }
  },
};

document.addEventListener('click', e => {
  const goEl = e.target.closest('[data-go]');
  if (goEl) { e.preventDefault(); go(goEl.dataset.go, goEl.dataset.printer ? { printer: goEl.dataset.printer } : null); return; }
  const seg = e.target.closest('.segmented button');
  if (seg && !seg.disabled) { e.preventDefault(); $$('button', seg.parentElement).forEach(b => b.classList.toggle('on', b === seg)); }
  const step = e.target.closest('[data-step]');
  if (step) { const i = step.parentElement.querySelector('input'); i.value = Math.min(99, Math.max(1, (parseInt(i.value, 10) || 1) + Number(step.dataset.step))); }
  const a = e.target.closest('[data-action]');
  if (a && ACTIONS[a.dataset.action]) { e.preventDefault(); ACTIONS[a.dataset.action](a, e); }
});

// ── Shell ─────────────────────────────────────────────────────────────────────
function closeSidebar() { $('#sidebar').classList.remove('open'); $('#scrim').classList.remove('open'); }
function setTheme(t) { document.documentElement.dataset.theme = t; const tc = document.querySelector('meta[name=theme-color]'); if (tc) tc.content = t === 'dark' ? '#0b0d12' : '#f6f7f9'; localStorage.setItem('pd-theme', t); $('#theme-btn').innerHTML = icon(t === 'dark' ? 'sun' : 'moon'); }

// ── Simple mode or dashboard (admins on phones) ────────────────────────────────
const isPhone = () => matchMedia('(max-width: 760px), (pointer: coarse) and (max-width: 1024px)').matches;
// "Away" is 10 minutes with Spool not on screen; both pages share the last-seen time.
const AWAY_MS = 10 * 60 * 1000;
const markActive = () => localStorage.setItem('pd-last-active', String(Date.now()));
const awayTooLong = () => Date.now() - (Number(localStorage.getItem('pd-last-active')) || 0) > AWAY_MS;
function watchAway(onBack) {
  setInterval(() => { if (!document.hidden) markActive(); }, 30000);
  addEventListener('pagehide', markActive);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return markActive();
    const away = awayTooLong();
    markActive();
    if (away) onBack();
  });
}
let askingView = false;
function useSimpleMode() { localStorage.setItem('pd-admin-view', 'simple'); location.href = '/simple' + location.search; }
function askAdminView() {
  if (askingView) return Promise.resolve('dashboard');
  askingView = true;
  return new Promise(resolve => {
    const done = v => { askingView = false; resolve(v); };
    const m = openModal({
      title: 'How do you want to use Spool on this phone?',
      desc: 'Switch any time with the button at the top.',
      body: `<div class="modal-body view-pick">
        <button class="view-opt" data-view="simple">${icon('smile', 'lg')}<span><b>Simple mode</b><small>Big buttons to print, scan and check ink. The same screen your family uses.</small></span></button>
        <button class="view-opt" data-view="dashboard">${icon('grid', 'lg')}<span><b>Full dashboard</b><small>Every printer, alerts, the print queue, users and settings.</small></span></button>
      </div>`,
      onClose: () => { localStorage.setItem('pd-admin-view', 'dashboard'); done('dashboard'); },
    });
    m.el.querySelectorAll('[data-view]').forEach(b => b.addEventListener('click', () => {
      const v = b.dataset.view;
      localStorage.setItem('pd-admin-view', v);
      if (v === 'simple') { done('simple'); location.href = '/simple' + location.search; }
      else m.close();
    }));
  });
}

async function init() {
  $('#brand-mark').innerHTML = icon('printer');
  $('#menu-btn').innerHTML = icon('menu');
  $('#logout-btn').innerHTML = icon('logout');
  setTheme(document.documentElement.dataset.theme);
  $('#theme-btn').addEventListener('click', () => setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'));
  $('#menu-btn').addEventListener('click', () => { $('#sidebar').classList.add('open'); $('#scrim').classList.add('open'); });
  $('#scrim').addEventListener('click', closeSidebar);
  $('#logout-btn').addEventListener('click', async () => { try { await api.post('/api/logout'); } catch {} location.href = '/login'; });
  window.addEventListener('scroll', () => $('#topbar').classList.toggle('scrolled', window.scrollY > 4), { passive: true });

  S.me = await api.get('/api/me');
  if (S.me.simpleMode) { location.href = '/'; return; }
  // On a phone, an admin is asked "simple mode or dashboard?" whenever Spool is opened after
  // 10 minutes or more away. In between, the last choice is kept.
  if (isAdmin() && isPhone()) {
    const away = awayTooLong();
    markActive();
    if (away) { if (await askAdminView() === 'simple') return; }
    else if (localStorage.getItem('pd-admin-view') === 'simple') { location.replace('/simple' + location.search); return; }
    watchAway(() => askAdminView());
    const vs = $('#view-swap');
    vs.innerHTML = icon('smile', 'sm') + '<span>Simple</span>';
    vs.hidden = false;
  }
  renderDemoBanner();
  const name = S.me.displayName || S.me.username;
  $('#me-avatar').textContent = name.slice(0, 1);
  $('#me-name').textContent = name;
  $('#me-role').textContent = S.me.role === 'admin' ? 'Administrator' : 'User';

  window.addEventListener('hashchange', route);
  await route();
  if (isAdmin() && S.view !== 'overview') loadPrinters().catch(() => {}); // fill the alerts badge
  if (isAdmin()) showWhatsNew().catch(() => {});
  showNotices().catch(() => {});

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
  let deferred = null;
  const ib = $('#install-btn');
  ib.innerHTML = icon('phone') + '<span>Install app</span>';
  const sb = $('#simple-btn');
  if (isAdmin()) { sb.innerHTML = icon('smile') + '<span>Use simple mode</span>'; sb.style.display = ''; }
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferred = e; ib.style.display = ''; });
  ib.addEventListener('click', async () => { if (!deferred) return; deferred.prompt(); await deferred.userChoice; deferred = null; ib.style.display = 'none'; });
}
// After an update, a small card in the corner sums up what changed since this browser last
// saw it (changelog.json). Shown once; closing it marks everything as seen.
// Prints Spool cancelled because they waited too long; shown once, then cleared.
async function showNotices() {
  const { notices = [] } = await api.get('/api/notices');
  if (!notices.length) return;
  notices.forEach(n => toast(`"${n.title}" on ${n.printer} was cancelled: it waited more than ${n.waited}${n.reason ? ' (' + n.reason.toLowerCase() + ')' : ''}. Print it again when the printer is ready.`, 'info'));
  api.post('/api/notices/dismiss', {}).catch(() => {});
}
async function showWhatsNew() {
  const { entries = [] } = await api.get('/api/changelog');
  if (!entries.length) return;
  const seen = localStorage.getItem('pd-seen-update'), latest = entries[0].id;
  if (seen === latest) return;
  const at = entries.findIndex(e => e.id === seen);
  // First visit (or an entry we no longer list): everything from the latest day.
  const fresh = at > 0 ? entries.slice(0, at) : entries.filter(e => e.date === entries[0].date);
  const items = fresh.flatMap(e => e.items || []);
  const shown = items.slice(0, 5), more = items.length - shown.length;
  const card = document.createElement('aside');
  card.className = 'whats-new';
  card.setAttribute('aria-label', "What's new");
  card.innerHTML = `<div class="wn-head"><div class="wn-title">${icon('info', 'sm')}What's new in Spool</div>
      <button class="icon-btn" id="wn-close" aria-label="Close">${icon('x', 'sm')}</button></div>
    <div class="wn-date">Updated ${esc(new Date(entries[0].date + 'T12:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }))}</div>
    <ul>${shown.map(t => `<li>${esc(t)}</li>`).join('')}</ul>
    ${more > 0 ? `<div class="wn-more">and ${more} more ${more === 1 ? 'change' : 'changes'}</div>` : ''}`;
  document.body.appendChild(card);
  $('#wn-close').addEventListener('click', () => { localStorage.setItem('pd-seen-update', latest); card.remove(); });
}
init().catch(e => { $('#content').innerHTML = emptyState('alertCircle', 'Could not load Spool', esc(e.message)); });
