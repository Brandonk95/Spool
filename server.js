'use strict';
const express = require('express');
const nodemailer = require('nodemailer');
const snmp    = require('net-snmp');
const multer  = require('multer');
const QRCode  = require('qrcode');
const fs      = require('fs');
const path    = require('path');
const https   = require('https');
const os      = require('os');
const { execFile, exec } = require('child_process');
const crypto  = require('crypto');
const app  = express();
const PORT = Number(process.env.PORT) || 3003;
const PUBLIC_DIR = path.join(__dirname, 'public');

// All persistent state lives in DATA_DIR (default: the app folder, for backwards compatibility).
// In Docker this is /data, mounted as a volume.
const DATA_DIR = process.env.DATA_DIR || '.';
try { fs.mkdirSync(DATA_DIR, { recursive: true }); } catch {}
const dataPath = f => path.join(DATA_DIR, f);

// Writes a file atomically so a crash or container stop mid-write can't corrupt it.
function writeJson(file, obj) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2));
  fs.renameSync(tmp, file);
}

// ── Auth: users + sessions ──────────────────────────────────────────────────────
const USERS_FILE = process.env.USERS_FILE || dataPath('users.json');
function hashPassword(password, salt) {
  salt = salt || crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}
function verifyPassword(password, stored) {
  if (!stored) return false;
  const [salt, hash] = stored.split(':');
  const check = crypto.scryptSync(password, salt, 64).toString('hex');
  try { return crypto.timingSafeEqual(Buffer.from(hash,'hex'), Buffer.from(check,'hex')); } catch { return false; }
}
const sha256 = s => crypto.createHash('sha256').update(String(s)).digest('hex');
function loadUsers() {
  try { if (fs.existsSync(USERS_FILE)) return JSON.parse(fs.readFileSync(USERS_FILE,'utf8')); } catch {}
  // First run: one admin account. Set ADMIN_PASSWORD to pick the password; otherwise it is
  // admin123 and should be changed after first login.
  const defaults = [
    { username:'admin', role:'admin', password: hashPassword(process.env.ADMIN_PASSWORD || 'admin123') },
  ];
  try { writeJson(USERS_FILE, defaults); } catch {}
  return defaults;
}
function saveUsers() { try { writeJson(USERS_FILE, USERS); } catch {} }
let USERS = loadUsers();
const findUser = name => USERS.find(u => u.username === name);
// Simple mode only applies to regular users; admins always get the full dashboard.
const isSimple = u => !!(u && u.role === 'user' && u.simpleMode);
function publicUser(u) {
  return {
    username: u.username, displayName: u.displayName || '', role: u.role,
    printerAccess: u.printerAccess || null,
    simpleMode: !!u.simpleMode, simplePrinter: u.simplePrinter || '',
    hasLoginLink: !!u.loginTokenHash,
  };
}

// Sessions are persisted so restarting the container doesn't sign everyone out.
const SESSIONS_FILE = dataPath('sessions.json');
const SESSION_TTL_MS        = 12 * 60 * 60 * 1000;       // 12h for regular sign-ins
const SIMPLE_SESSION_TTL_MS = 365 * 24 * 60 * 60 * 1000;  // 1 year for simple-mode users
const sessions = new Map(); // token -> {username, exp}
try {
  const raw = JSON.parse(fs.readFileSync(SESSIONS_FILE, 'utf8'));
  for (const [t, s] of Object.entries(raw)) if (s && s.exp > Date.now()) sessions.set(t, s);
} catch {}
let _sessSaveTimer = null;
function saveSessions() {
  clearTimeout(_sessSaveTimer);
  _sessSaveTimer = setTimeout(() => {
    try { writeJson(SESSIONS_FILE, Object.fromEntries(sessions)); } catch {}
  }, 200);
}
function createSession(user, res) {
  const token = crypto.randomBytes(32).toString('hex');
  const ttl = isSimple(user) ? SIMPLE_SESSION_TTL_MS : SESSION_TTL_MS;
  sessions.set(token, { username:user.username, exp:Date.now()+ttl });
  saveSessions();
  res.setHeader('Set-Cookie', `session=${token}; HttpOnly; Path=/; Max-Age=${Math.floor(ttl/1000)}; SameSite=Lax`);
  return token;
}
// Returns null = unrestricted (admin, or user with no restriction set).
// Otherwise returns the list of printer objects (from PRINTERS) this user may use.
function allowedPrinterObjs(user) {
  if (!user || user.role === 'admin') return null;
  if (!Array.isArray(user.printerAccess) || user.printerAccess.length === 0) return null;
  return allPrinters().filter(p => user.printerAccess.includes(p.id));
}
// CUPS queue names can't contain spaces, "/" or "#". A printer called "HP LaserJet" gets the
// queue "HP-LaserJet", and printers and queues are matched through this so both spellings agree.
const queueNameFor = n => String(n||'').trim().replace(/[^A-Za-z0-9_.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 127) || 'Printer';
const sameQueue = (a, b) => queueNameFor(a).toLowerCase() === queueNameFor(b).toLowerCase();
const queueKey = n => queueNameFor(n).toLowerCase();
function isPrinterNameAllowed(user, name) {
  const allowed = allowedPrinterObjs(user);
  if (!allowed) return true; // unrestricted
  if (!name) return false;
  return allowed.some(p => sameQueue(p.name, name));
}
function parseCookies(req) {
  const out = {};
  (req.headers.cookie || '').split(';').forEach(p => {
    const i = p.indexOf('=');
    if (i>-1) { try { out[p.slice(0,i).trim()] = decodeURIComponent(p.slice(i+1).trim()); } catch {} }
  });
  return out;
}
// Resolves the signed-in user. Always reads the live user record, so role / simple-mode /
// printer-access changes made by an admin take effect on the next request.
function getSessionUser(req) {
  const token = parseCookies(req).session;
  if (!token) return null;
  const s = sessions.get(token);
  if (!s || s.exp < Date.now()) { if (s) { sessions.delete(token); saveSessions(); } return null; }
  const u = findUser(s.username);
  if (!u) { sessions.delete(token); saveSessions(); return null; }
  return u;
}
// API routes the 'user' role IS allowed to use (everything else is admin-only)
// A short id for this exact version of the app, from the files themselves.
const BUILD = (() => {
  const h = crypto.createHash('sha1');
  const walk = dir => { for (const f of fs.readdirSync(dir, { withFileTypes:true }).sort((a,b) => a.name.localeCompare(b.name))) {
    const p = path.join(dir, f.name);
    if (f.isDirectory()) walk(p); else h.update(f.name).update(fs.readFileSync(p));
  } };
  try { h.update(fs.readFileSync(__filename)); walk(PUBLIC_DIR); } catch { h.update(String(Date.now())); }
  return h.digest('hex').slice(0, 10);
})();

const USER_ALLOWED = [
  /^\/api\/me$/, /^\/api\/logout$/,
  /^\/api\/printers$/, /^\/api\/printers\/refresh$/,
  /^\/api\/cups\/printers$/, /^\/api\/print$/, /^\/api\/print\/options$/, /^\/api\/cups\/jobs$/,
  /^\/api\/cups\/jobs\/[^/]+\/status$/, /^\/api\/cups\/jobs\/[^/]+\/cancel$/,
  /^\/api\/simple\/status$/, /^\/api\/simple\/scan/, /^\/api\/simple\/resume$/,
  /^\/api\/scans/, /^\/api\/notices(\/dismiss)?$/,
];
const PUBLIC_PATHS = [/^\/login$/, /^\/api\/login$/, /^\/assets\//, /^\/k\/[a-f0-9]+$/, /^\/manifest\.json$/, /^\/sw\.js$/, /^\/healthz$/];

app.disable('x-powered-by');
// Every response says which version is running; open pages compare it with their own
// and reload (clearing cached files) after an update.
app.use((_req, res, next) => { res.setHeader('X-Spool-Build', BUILD); next(); });
app.use('/assets', express.static(path.join(PUBLIC_DIR, 'assets'), { maxAge: 0 }));
app.get('/healthz', (_req,res) => res.json({ok:true, build:BUILD}));

app.use((req, res, next) => {
  if (PUBLIC_PATHS.some(re => re.test(req.path))) return next();
  const user = getSessionUser(req);
  if (!user) {
    if (req.path.startsWith('/api/')) return res.status(401).json({error:'Not authenticated'});
    return res.redirect('/login');
  }
  req.user = user;
  if (req.path.startsWith('/api/') && user.role !== 'admin') {
    const allowed = USER_ALLOWED.some(re => re.test(req.path));
    if (!allowed) return res.status(403).json({error:'Forbidden — admin access required'});
  }
  next();
});

// ── Pages ─────────────────────────────────────────────────────────────────────
// Pages carry this version's build id, and link to /assets/app.css?v=<build>, so a browser
// can never mix an old cached file with a new page.
const pageCache = new Map();
const sendPage = (res, file) => {
  let html = pageCache.get(file);
  if (!html) {
    html = fs.readFileSync(path.join(PUBLIC_DIR, file), 'utf8')
      .replace(/<head>/i, `<head>\n<meta name="spool-build" content="${BUILD}"/>`)
      .replace(/(\/assets\/(?:app\.(?:css|js)|photos\.js))(["'])/g, (_m, u, q) => `${u}?v=${BUILD}${q}`);
    pageCache.set(file, html);
  }
  res.setHeader('Cache-Control','no-cache');
  res.type('html').send(html);
};
app.get('/login', (req,res) => {
  if (getSessionUser(req)) return res.redirect('/');
  sendPage(res, 'login.html');
});
app.get('/', (req,res) => sendPage(res, isSimple(req.user) ? 'simple.html' : 'index.html'));
// Admins (and regular users) can open the simple screen to see what a simple-mode user sees.
app.get('/simple', (_req,res) => sendPage(res, 'simple.html'));

// One-tap sign-in link for simple-mode users (e.g. scanned as a QR code on a parent's phone).
const loginLinkAttempts = new Map(); // ip -> {count, reset}
app.get('/k/:token', (req,res) => {
  const ip = req.ip || '';
  const a = loginLinkAttempts.get(ip) || { count:0, reset:Date.now()+15*60*1000 };
  if (a.reset < Date.now()) { a.count = 0; a.reset = Date.now()+15*60*1000; }
  if (++a.count > 30) return res.status(429).send('Too many attempts, try again later.');
  loginLinkAttempts.set(ip, a);
  const h = sha256(req.params.token);
  const user = USERS.find(u => u.loginTokenHash && u.loginTokenHash === h);
  if (!user) return res.redirect('/login?link=invalid');
  createSession(user, res);
  res.redirect('/');
});

// ── Auth API ──────────────────────────────────────────────────────────────────
const loginAttempts = new Map(); // ip -> {count, reset}
app.post('/api/login', express.json(), (req,res) => {
  const ip = req.ip || '';
  const a = loginAttempts.get(ip) || { count:0, reset:Date.now()+15*60*1000 };
  if (a.reset < Date.now()) { a.count = 0; a.reset = Date.now()+15*60*1000; }
  if (a.count >= 20) return res.status(429).json({error:'Too many attempts. Wait a few minutes and try again.'});
  const { username, password } = req.body || {};
  const user = USERS.find(u => u.username.toLowerCase() === String(username||'').trim().toLowerCase());
  if (!user || !verifyPassword(password||'', user.password)) {
    a.count++; loginAttempts.set(ip, a);
    return res.status(401).json({error:'Wrong username or password'});
  }
  loginAttempts.delete(ip);
  createSession(user, res);
  res.json({ok:true, role:user.role, simpleMode:isSimple(user)});
});
app.post('/api/logout', (req,res) => {
  const token = parseCookies(req).session;
  if (token) { sessions.delete(token); saveSessions(); }
  res.setHeader('Set-Cookie', 'session=; HttpOnly; Path=/; Max-Age=0');
  res.json({ok:true});
});
app.get('/api/me', (req,res) => res.json({ ...publicUser(req.user), demoMode: demoOn() }));

// ── Users API (admin) ─────────────────────────────────────────────────────────
const USERNAME_RE = /^[a-zA-Z0-9._-]{1,32}$/;
function applyUserFields(u, body) {
  const { displayName, printerAccess, simpleMode, simplePrinter } = body;
  if (displayName !== undefined) {
    const d = String(displayName||'').trim().slice(0,40);
    if (d) u.displayName = d; else delete u.displayName;
  }
  if (printerAccess !== undefined) {
    // Real printers have numeric ids; demo printers have text ids like "demo-inkjet".
    const ids = Array.isArray(printerAccess) ? printerAccess.map(v => /^\d+$/.test(String(v)) ? Number(v) : String(v||'')).filter(v => v !== '') : [];
    if (ids.length) u.printerAccess = ids;
    else delete u.printerAccess; // empty/[] => unrestricted
  }
  if (simpleMode !== undefined) { if (simpleMode) u.simpleMode = true; else delete u.simpleMode; }
  if (simplePrinter !== undefined) {
    const p = String(simplePrinter||'').trim();
    if (p) u.simplePrinter = p; else delete u.simplePrinter;
  }
  if (u.role === 'admin') { delete u.printerAccess; delete u.simpleMode; delete u.simplePrinter; }
}
app.get('/api/users', (_req,res) => res.json({users: USERS.map(publicUser)}));
app.post('/api/users', express.json(), (req,res) => {
  const { username, password, role } = req.body || {};
  if (!username || !password || !['admin','user'].includes(role)) return res.status(400).json({error:'Username, password and role are required'});
  if (!USERNAME_RE.test(username)) return res.status(400).json({error:'Username can only use letters, numbers, dots, dashes and underscores'});
  if (USERS.find(u=>u.username.toLowerCase()===username.toLowerCase())) return res.status(409).json({error:'That username is already taken'});
  const newUser = { username, role, password: hashPassword(password) };
  applyUserFields(newUser, req.body);
  USERS.push(newUser);
  saveUsers();
  res.json({ok:true, user:publicUser(newUser)});
});
app.put('/api/users/:username', express.json(), (req,res) => {
  const u = findUser(req.params.username);
  if (!u) return res.status(404).json({error:'not found'});
  const { password, role } = req.body || {};
  if (role) {
    if (!['admin','user'].includes(role)) return res.status(400).json({error:'invalid role'});
    if (u.role==='admin' && role!=='admin' && USERS.filter(x=>x.role==='admin').length<=1)
      return res.status(400).json({error:'You need at least one admin'});
    u.role = role;
  }
  if (password) u.password = hashPassword(password);
  applyUserFields(u, req.body || {});
  saveUsers();
  res.json({ok:true, user:publicUser(u)});
});
app.delete('/api/users/:username', (req,res) => {
  if (req.params.username === req.user.username) return res.status(400).json({error:"You can't delete your own account"});
  if (USERS.filter(u=>u.role==='admin').length<=1 && findUser(req.params.username)?.role==='admin')
    return res.status(400).json({error:'You need at least one admin'});
  USERS = USERS.filter(x=>x.username!==req.params.username);
  saveUsers();
  for (const [token,s] of sessions) if (s.username===req.params.username) sessions.delete(token);
  saveSessions();
  res.json({ok:true});
});
// Creates (or replaces) a user's one-tap sign-in link. Only the hash is stored.
function baseUrl(req) {
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/+$/,'');
  return `${req.protocol}://${req.get('host')}`;
}
app.post('/api/users/:username/login-link', async (req,res) => {
  const u = findUser(req.params.username);
  if (!u) return res.status(404).json({error:'not found'});
  if (u.role === 'admin') return res.status(400).json({error:'Sign-in links are only for regular users'});
  const token = crypto.randomBytes(24).toString('hex');
  u.loginTokenHash = sha256(token);
  saveUsers();
  const url = `${baseUrl(req)}/k/${token}`;
  let qr = '';
  let qrPng = '';
  try { qr = await QRCode.toString(url, { type:'svg', margin:1, errorCorrectionLevel:'M' }); } catch {}
  // A sharp picture of the code for the downloadable sign-in card.
  try { qrPng = await QRCode.toDataURL(url, { width:640, margin:2, errorCorrectionLevel:'M' }); } catch {}
  res.json({ok:true, url, qr, qrPng});
});
app.delete('/api/users/:username/login-link', (req,res) => {
  const u = findUser(req.params.username);
  if (!u) return res.status(404).json({error:'not found'});
  delete u.loginTokenHash;
  saveUsers();
  res.json({ok:true});
});

const DATA_FILE        = process.env.DATA_FILE        || dataPath('printers.json');
const ALERT_STATE_FILE = process.env.ALERT_STATE_FILE || dataPath('alert-state.json');
const SCAN_DIR   = process.env.SCAN_DIR   || '/opt/scans';
const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(os.tmpdir(), 'spool-uploads');

[SCAN_DIR, UPLOAD_DIR].forEach(d => { try { fs.mkdirSync(d, { recursive: true }); } catch {} });

// ── Persistence ───────────────────────────────────────────────────────────────
function loadPrinters() {
  try { if (fs.existsSync(DATA_FILE)) return JSON.parse(fs.readFileSync(DATA_FILE,'utf8')); } catch {}
  return [];
}
function savePrinters() {
  try { writeJson(DATA_FILE, PRINTERS); } catch {}
}
let PRINTERS = loadPrinters();

// ── Settings (Telegram + discovery) ────────────────────────────────────────────
const SETTINGS_FILE = process.env.SETTINGS_FILE || dataPath('settings.json');
const DEFAULT_SETTINGS = {
  telegram: { enabled:false, botToken:'', chatId:'', alertToner:true, tonerThreshold:20,
              alertOffline:true, alertJams:true, alertTrayEmpty:true, cooldownMinutes:240 },
  network: { scanSubnet:'' },
  // Outgoing email (SMTP). Who gets which alerts is set on each printer.
  email: { host:'', port:587, security:'starttls', user:'', pass:'', from:'' },
  stuckJobHours: 3, // prints waiting longer than this are cancelled (0 = never)
};
function loadSettings() {
  try { if (fs.existsSync(SETTINGS_FILE)) return {...DEFAULT_SETTINGS, ...JSON.parse(fs.readFileSync(SETTINGS_FILE,'utf8'))}; } catch {}
  return {...DEFAULT_SETTINGS};
}
function saveSettings() { try { writeJson(SETTINGS_FILE, SETTINGS); } catch {} }
let SETTINGS = loadSettings();

// ── Demo mode ─────────────────────────────────────────────────────────────────
// Two pretend printers and a pretend scanner so everything can be tried without real
// hardware. They behave like real ones (jobs queue, print and finish; pausing works;
// scans produce a sample page) but nothing is sent anywhere. Only an admin can turn it
// on, in Settings.
const DEMO_DIR = path.join(__dirname, 'demo');
const demoOn = () => !!SETTINGS.demoMode;
const DEMO_PRINTERS = [
  { id:'demo-laser',  name:'Demo-Office-Laser', ip:'192.0.2.10', brand:'hp',    location:'Demo', community:'public', demo:true },
  { id:'demo-inkjet', name:'Demo-Photo-Inkjet', ip:'192.0.2.11', brand:'epson', location:'Demo', community:'public', demo:true },
];
// Each demo printer has its own scanner, so a user limited to one printer still gets one.
const DEMO_SCANNERS = [
  { id:'demo:192.0.2.10', label:'Demo Office Laser scanner' },
  { id:'demo:192.0.2.11', label:'Demo Photo Inkjet scanner' },
];
const isDemoScanner = id => demoOn() && DEMO_SCANNERS.some(d => d.id === id);
const allPrinters = () => demoOn() ? PRINTERS.concat(DEMO_PRINTERS) : PRINTERS;
const isDemoName = n => demoOn() && DEMO_PRINTERS.some(p => p.name.toLowerCase() === String(n||'').toLowerCase());
const demo = { jobs: [], next: 1, paused: new Set(), defaultName: null, started: Date.now(), lastDone: {},
  pages: { 'demo-laser': 18342, 'demo-inkjet': 2391 } };
function resetDemo() { demo.jobs = []; demo.paused.clear(); demo.defaultName = null; demo.lastDone = {}; }
// Moves each demo printer's jobs along: waiting → printing → finished, one at a time.
function demoTick() {
  const now = Date.now();
  for (const p of DEMO_PRINTERS) {
    if (demo.paused.has(p.name)) continue;
    for (;;) {
      const cur = demo.jobs.find(j => j.printer === p.name && (j.state === 'queued' || j.state === 'printing'));
      if (!cur) break;
      // Times follow a timeline, so jobs finish on schedule even when nobody is watching.
      if (cur.state === 'queued') {
        const start = Math.max(cur.readyAt, demo.lastDone[p.name] || 0);
        if (now < start) break;
        cur.state = 'printing'; cur.doneAt = start + cur.duration;
      }
      if (cur.state === 'printing') { if (now < cur.doneAt) break; cur.state = 'completed'; demo.lastDone[p.name] = cur.doneAt; demo.pages[p.id] += cur.sheets; }
    }
  }
  if (demo.jobs.length > 200) demo.jobs.splice(0, demo.jobs.length - 200);
}
function demoPrint(printerName, copies, filePath) {
  const p = DEMO_PRINTERS.find(x => x.name.toLowerCase() === printerName.toLowerCase());
  let size = 0; try { size = fs.statSync(filePath).size; } catch {}
  const num = demo.next++, id = p.name + '-' + num, now = Date.now();
  demo.jobs.push({ id, num, printer: p.name, user: 'demo', size, at: now, state: 'queued',
    readyAt: now + 1500, duration: 2500 + 1500 * copies, sheets: copies });
  return { jobId: id, message: 'request id is ' + id + ' (demo, nothing was printed)' };
}
const demoJobLine = j => ({ id: j.id, printer: j.printer, jobNum: String(j.num), user: j.user, sizeBytes: j.size,
  submitted: demoTime(j.at), raw: '', demo: true, demoStatus: j.state });
// Same style as the dates CUPS gives for real jobs, e.g. "Thu Dec 10 19:23:13 2026".
const demoTime = t => { const d = new Date(t); return d.toDateString().slice(0, 10) + ' ' + d.toTimeString().slice(0, 8) + ' ' + d.getFullYear(); };
const demoPagesLeft = ({ y, ...t }) => ({ ...t, pagesLeft: roughPages(t.pct / 100 * y), pagesSource: 'rated' });
// Printer status in the same shape getPrinterData() returns for a real printer.
function demoData(p) {
  demoTick();
  const busy = demo.jobs.some(j => j.printer === p.name && j.state === 'printing');
  const laser = p.id === 'demo-laser';
  const pages = demo.pages[p.id];
  const hist = []; for (let h = 47; h >= 0; h--) hist.push({ time: new Date(Date.now() - h*3600e3).toISOString(), pages: pages - Math.round(h * (laser ? 6 : 2)) });
  return { ...p, online: true, status: busy ? 'Printing' : 'Idle',
    model: laser ? 'Office Laser 400 (demo)' : 'Photo Inkjet 7 (demo)', serial: laser ? 'DEMO-LASER-01' : 'DEMO-INK-07',
    mac: laser ? '02:00:00:00:00:10' : '02:00:00:00:00:11', memKB: laser ? 262144 : 131072,
    uptime: formatUptime(Math.floor((Date.now() - demo.started) / 1000) + 3*86400), uptimeSec: 3*86400,
    pages, pageHistory: hist, console_msg: busy ? 'Printing' : 'Ready',
    toners: laser
      ? withParts('HL-L2370DW', [ { name:'Black Toner TN730', pct:64, color:'#1e293b', y:1200 }, { name:'Drum Unit DR730', pct:81, color:'#f97316', y:12000 } ].map(demoPagesLeft))
      : withParts('OfficeJet Pro 8025', [ { name:'Black Ink', pct:72, color:'#1e293b', y:600 }, { name:'Cyan Ink', pct:55, color:'#0ea5e9', y:400 },
          { name:'Magenta Ink', pct:38, color:'#d946ef', y:400 }, { name:'Yellow Ink', pct:9, color:'#eab308', y:400 } ].map(demoPagesLeft)),
    trays: laser
      ? [ { name:'Tray 1', capacity:250, level:175, pct:70, unsupported:false, status:'Available' },
          { name:'Manual feed', capacity:-2, level:-2, pct:null, unsupported:true, status:'Available' } ]
      : [ { name:'Rear tray', capacity:100, level:40, pct:40, unsupported:false, status:'Available' } ],
    alerts: laser ? [] : [ { severity:'Warning', desc:'Yellow ink low' } ],
    lastChecked: new Date().toISOString() };
}
// The status cache with the demo printers added fresh on every read, so their state is live.
const liveCache = () => demoOn() ? { ...cache, data: (cache.data||[]).concat(DEMO_PRINTERS.map(demoData)) } : cache;
// A sample page for the demo scanner, in color or black and white.
const demoScanPage = mode => fs.readFileSync(path.join(DEMO_DIR, mode === 'Gray' ? 'scan-page-gray.jpg' : 'scan-page.jpg'));

// ── Telegram ──────────────────────────────────────────────────────────────────
function sendTelegram(text, tokenOverride, chatIdOverride) {
  const token = tokenOverride || SETTINGS.telegram.botToken;
  const chatId = chatIdOverride || SETTINGS.telegram.chatId;
  return new Promise(resolve => {
    if (!token || !chatId) return resolve({ok:false,error:'Missing bot token or chat ID'});
    const payload = JSON.stringify({chat_id:chatId, text, parse_mode:'HTML'});
    const req = https.request({
      hostname:'api.telegram.org', path:`/bot${token}/sendMessage`, method:'POST',
      headers:{'Content-Type':'application/json','Content-Length':Buffer.byteLength(payload)},
      timeout:8000,
    }, res => {
      let data=''; res.on('data',c=>data+=c);
      res.on('end',()=>{ try { resolve(JSON.parse(data)); } catch { resolve({ok:false,raw:data}); } });
    });
    req.on('error', e => resolve({ok:false,error:e.message}));
    req.on('timeout', () => { req.destroy(); resolve({ok:false,error:'timeout'}); });
    req.write(payload); req.end();
  });
}

// ── Alert state trackers ───────────────────────────────────────────────────────
const offlineStreak    = {}; // printerId -> consecutive failed SNMP polls
const offlineAlertSent = {}; // printerId -> bool: true while printer is in a confirmed-offline period

// Toner recovery debounce: require this many consecutive above-threshold polls before clearing
// the low-toner alert flag. Prevents a single bad SNMP reading (e.g. cur=-3 "unknown" remapped
// momentarily to a high value) from clearing the flag and causing a re-alert next poll.
const tonerRecoverStreak  = {}; // key -> consecutive above-threshold poll count
const TONER_RECOVER_CONFIRM = 2;

// SNMP failure confirmation: require this many consecutive failures AND a failed ping before
// declaring a printer truly offline. Eliminates false alerts from transient SNMP timeouts
// where the printer is actually still reachable on the network.
const OFFLINE_CONFIRM = 3; // consecutive SNMP failures needed before we even try ping

// Alert state is persisted to disk so that server restarts don't re-fire alerts
// for conditions that were already reported (low toner, jams, etc.)
let _alertState = { permanentAlerted: [], lastSent: {}, offlineAlertSent: {} };
try {
  const raw = fs.readFileSync(ALERT_STATE_FILE, 'utf8');
  _alertState = JSON.parse(raw);
  if (!Array.isArray(_alertState.permanentAlerted)) _alertState.permanentAlerted = [];
  if (typeof _alertState.lastSent !== 'object') _alertState.lastSent = {};
  if (typeof _alertState.offlineAlertSent !== 'object') _alertState.offlineAlertSent = {};
} catch { /* first run or file missing — start fresh */ }

const permanentAlerted = new Set(_alertState.permanentAlerted);
const lastSent = _alertState.lastSent;

// Restore persisted offlineAlertSent flags into the in-memory map
Object.assign(offlineAlertSent, _alertState.offlineAlertSent);

function saveAlertState() {
  try {
    fs.writeFileSync(ALERT_STATE_FILE,
      JSON.stringify({
        permanentAlerted: [...permanentAlerted],
        lastSent,
        offlineAlertSent,
      }, null, 2));
  } catch(e) { console.error('Failed to save alert state:', e.message); }
}

// ── Email (SMTP) ──────────────────────────────────────────────────────────────
const emailReady = () => !!(SETTINGS.email && SETTINGS.email.host);
async function sendEmail(to, subject, text) {
  const e = SETTINGS.email || {};
  if (!emailReady()) return { ok:false, error:'Email is not set up. Add an SMTP server in Settings.' };
  if (!to || !to.length) return { ok:false, error:'No address to send to' };
  const port = Number(e.port) || (e.security === 'ssl' ? 465 : 587);
  const tr = nodemailer.createTransport({ host:e.host, port, secure:e.security === 'ssl', requireTLS:e.security === 'starttls', ignoreTLS:e.security === 'none',
    auth: e.user ? { user:e.user, pass:e.pass } : undefined, connectionTimeout:15000, greetingTimeout:15000, socketTimeout:20000 });
  try {
    await tr.sendMail({ from: e.from || e.user, to: to.join(', '), subject, text });
    return { ok:true };
  } catch (err) { console.warn('[email]', err.message); return { ok:false, error: err.message }; }
}
// "dad@example.com, mom@example.com" -> a clean list (at most 10).
const EMAIL_RE = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;
const cleanEmails = v => [...new Set((Array.isArray(v) ? v : String(v || '').split(/[\s,;]+/)).map(x => String(x).trim().toLowerCase()).filter(x => EMAIL_RE.test(x)))].slice(0, 10);
const EMAIL_KINDS = { toner:true, tray:true, jams:true, offline:false }; // defaults for a printer's email alerts
const cleanEmailAlerts = v => Object.fromEntries(Object.keys(EMAIL_KINDS).map(k => [k, v && typeof v[k] === 'boolean' ? v[k] : EMAIL_KINDS[k]]));
// The words of each alert email, as [subject, body]. Shared by real alerts and the test email.
const MAIL = {
  toner: (p, tn) => {
    const left = tn.pagesLeft ? ` (about ${tn.pagesLeft.toLocaleString('en-US')} pages left)` : '';
    const what = plainSupply(tn.name).name;
    const buy = tn.buy ? `\n\nTo buy: ${tn.buy.part}${tn.buy.alt ? ` (or ${tn.buy.alt} for more pages)` : ''}\n${tn.buy.url}` : '';
    return [`${p.name}: ${what.toLowerCase()} is low (${tn.pct}%)`, `${what} in ${p.name} is at ${tn.pct}%${left}. Time to get a new one.${buy}`];
  },
  tray: (p, tr) => [`${p.name} is out of paper`, `${tr.name} in ${p.name} is empty. Put more paper in to keep printing.`],
  jams: (p, a) => [`${p.name}: ${a.desc}`, `${p.name} reports: ${a.desc} (${String(a.severity || '').toLowerCase()}).`],
  offline: p => [`${p.name} is offline`, `Spool can't reach ${p.name} (${p.ip}). It may be turned off, asleep for a long time, or disconnected from Wi-Fi.`],
  online: p => [`${p.name} is back online`, `${p.name} is reachable again.`],
};
const mailFooter = p => `\n\n- Spool\nYou get these emails because your address is set for ${p.name} in Spool. Ask whoever runs Spool to change it.`;

function shouldSend(key) {
  const cd = (SETTINGS.telegram.cooldownMinutes||240)*60*1000;
  const now = Date.now();
  if (lastSent[key] && now-lastSent[key] < cd) return false;
  lastSent[key] = now;
  saveAlertState();
  return true;
}

async function checkAlerts(newP, oldP) {
  const t = SETTINGS.telegram;
  // Each alert goes to Telegram (global switches, and this printer's Telegram switch) and to
  // the email addresses set on this printer (with this printer's own choice of alerts).
  const tg = !!(t.enabled && t.botToken && t.chatId) && newP.alertsEnabled !== false;
  const conf = PRINTERS.find(x => x.id === newP.id) || newP;
  const mailTo = emailReady() && Array.isArray(conf.emailTo) ? conf.emailTo : [];
  const ea = cleanEmailAlerts(conf.emailAlerts);
  const TG = { offline:'alertOffline', toner:'alertToner', tray:'alertTrayEmpty', jams:'alertJams' };
  const by = kind => ({ tg: tg && t[TG[kind]] !== false, mail: mailTo.length > 0 && ea[kind] });
  const on = kind => { const w = by(kind); return w.tg || w.mail; };
  if (!['offline', 'toner', 'tray', 'jams'].some(on)) return;
  const send = async (kind, tgText, [subject, body]) => {
    const w = by(kind);
    if (w.tg) await sendTelegram(tgText);
    if (w.mail) await sendEmail(mailTo, subject, body + mailFooter(newP));
  };
  const tag = `<b>${esc(newP.name)}</b> (${newP.ip})`;

  // ── Offline / online detection ───────────────────────────────────────────────
  // Flow:
  //   SNMP fails → increment streak (silent)
  //   Streak hits OFFLINE_CONFIRM → ping the IP
  //     Ping also fails → printer is genuinely off → send 🔴 once, set offlineAlertSent
  //     Ping succeeds  → SNMP glitch only, printer is reachable → reset streak, stay silent
  //   SNMP succeeds again → if offlineAlertSent, send 🟢 and clear flag
  if (on('offline')) {
    if (newP.online === false) {
      offlineStreak[newP.id] = (offlineStreak[newP.id] || 0) + 1;
      if (offlineStreak[newP.id] === OFFLINE_CONFIRM && !offlineAlertSent[newP.id]) {
        // SNMP has failed OFFLINE_CONFIRM times in a row — now confirm with a ping
        const pingOk = await pingHost(newP.ip);
        if (!pingOk) {
          // Ping also fails → printer is genuinely offline
          offlineAlertSent[newP.id] = true;
          saveAlertState();
          await send('offline', `🔴 ${tag} went OFFLINE`, MAIL.offline(newP));
        } else {
          // Ping succeeded → SNMP is flaky but printer is reachable, reset silently
          offlineStreak[newP.id] = 0;
        }
      }
      // streak > OFFLINE_CONFIRM → already alerted or waiting for ping result, stay silent
    } else {
      // SNMP succeeded → printer is online
      if (offlineAlertSent[newP.id]) {
        // We had sent an OFFLINE alert → send recovery, clear everything
        offlineAlertSent[newP.id] = false;
        offlineStreak[newP.id] = 0;
        saveAlertState();
        await send('offline', `🟢 ${tag} is back ONLINE`, MAIL.online(newP));
      } else {
        offlineStreak[newP.id] = 0;
      }
    }
  }

  // ── Low toner — ONE alert per cartridge, resets when toner is genuinely replenished ───
  // Problem: HP printers sometimes return cur=-3 (remapped to pct=100, unknown=false) for one
  // or two polls during warm-up or partial SNMP walks. Without debouncing, that single
  // above-threshold reading clears the permanentAlerted flag, and the next poll re-alerts.
  // Fix: require TONER_RECOVER_CONFIRM consecutive above-threshold readings before clearing.
  if (on('toner') && newP.online && newP.toners) {
    for (const tn of newP.toners) {
      if (tn.unknown) continue;
      const key = `${newP.id}:toner:${tn.name}`;
      if (tn.pct < (t.tonerThreshold || 20)) {
        // Toner is low — reset recovery streak and alert once
        tonerRecoverStreak[key] = 0;
        if (!permanentAlerted.has(key)) {
          permanentAlerted.add(key);
          saveAlertState();
          const left = tn.pagesLeft ? ` (about ${tn.pagesLeft.toLocaleString('en-US')} pages left)` : '';
          await send('toner', `🟡 ${tag} — <b>${esc(tn.name)}</b> low: ${tn.pct}%${left}`, MAIL.toner(newP, tn));
        }
        // flag already set → cartridge still low, stay silent
      } else {
        // Toner appears above threshold — only clear flag after TONER_RECOVER_CONFIRM polls in a row
        if (permanentAlerted.has(key)) {
          tonerRecoverStreak[key] = (tonerRecoverStreak[key] || 0) + 1;
          if (tonerRecoverStreak[key] >= TONER_RECOVER_CONFIRM) {
            tonerRecoverStreak[key] = 0;
            permanentAlerted.delete(key);
            saveAlertState();
          }
          // still counting up — don't clear yet
        } else {
          tonerRecoverStreak[key] = 0; // nothing to clear, reset counter
        }
      }
    }
  }

  // ── Tray empty — ONE alert per tray, resets when paper is loaded ────────────
  if (on('tray') && newP.online && newP.trays) {
    for (const tr of newP.trays) {
      if (tr.unsupported || tr.pct === null) continue; // skip if firmware doesn't report tray levels
      const key = `${newP.id}:tray:${tr.name}`;
      if (tr.pct === 0) {
        if (!permanentAlerted.has(key)) {
          permanentAlerted.add(key);
          saveAlertState();
          await send('tray', `📄 ${tag} — <b>${esc(tr.name)}</b> is empty`, MAIL.tray(newP, tr));
        }
      } else {
        if (permanentAlerted.delete(key)) saveAlertState();
      }
    }
  }

  // ── Jams / cover open / service — alert on new events, cooldown after ───────
  if (on('jams') && newP.online && newP.alerts && newP.alerts.length) {
    const oldDescs = new Set((oldP && oldP.alerts || []).map(a => a.desc));
    for (const a of newP.alerts) {
      if (!oldDescs.has(a.desc)) {
        const key = `${newP.id}:alert:${a.desc}`;
        if (shouldSend(key)) await send('jams', `⚠️ ${tag} — ${esc(a.severity)}: ${esc(a.desc)}`, MAIL.jams(newP, a));
      }
    }
  }
}
function esc(s){ return String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }

// ── Page history ───────────────────────────────────────────────────────────────
const pageHistory = {};

// ── Pages left ─────────────────────────────────────────────────────────────────
// Most printers report ink and toner only as a percentage, so pages left is estimated:
//  1. "printer": the printer reports its supply in pages, so that number is used as is.
//  2. "usage": Spool has watched the supply drop at least 5 points and knows how many
//     pages each 1% really lasts with the way this household prints.
//  3. "rated": the cartridge's rated yield (ISO pages at about 5% coverage), for part
//     numbers in this list. Real pages vary with how much of each page is covered.
const RATED_YIELDS = {
  CF230A:1600, CF230X:3500, CF232A:23000, CF217A:1600, CF219A:12000, CF226A:3100, CF226X:9000,
  CF258A:3000, CF258X:10000, CF259A:3000, CF259X:10000, CF283A:1500, CF283X:2200, CE285A:1600,
  CE278A:2100, CF248A:1000, CF244A:1000, W1105A:1000, W1106A:1000, CF500A:1400, CF501A:1300,
  CF502A:1300, CF503A:1300, CF410A:2300, CF410X:6500,
  TN760:3000, TN730:1200, DR730:12000, TN660:2600, TN630:1200, DR630:12000, TN450:2600, TN420:1200, DR420:12000,
};
const ratedYield = name => {
  for (const tok of String(name||'').toUpperCase().split(/[^A-Z0-9-]+/)) {
    const y = RATED_YIELDS[tok.replace(/-/g, '')];
    if (y) return y;
  }
  return null;
};
// ── Which cartridge or toner to buy ───────────────────────────────────────────
// Many printers name the part in the supply name ("Black Cartridge HP CF230A"); inkjets
// often don't ("black ink cartridge HP unknown"), so common models are listed here.
// US part numbers; [standard, high-yield] where there is one.
const MODEL_SUPPLIES = [
  { m:/DeskJet (?:Plus )?(?:27\d\d|41\d\d)|ENVY (?:Pro )?(?:60\d\d|64\d\d)/i, black:['HP 67 Black','HP 67XL Black'], color:['HP 67 Tri-color','HP 67XL Tri-color'] },
  { m:/DeskJet (?:26\d\d|37\d\d)|ENVY 50\d\d/i, black:['HP 65 Black','HP 65XL Black'], color:['HP 65 Tri-color','HP 65XL Tri-color'] },
  { m:/OfficeJet Pro 80\d\d/i, black:['HP 912 Black','HP 912XL Black'], cyan:['HP 912 Cyan','HP 912XL Cyan'], magenta:['HP 912 Magenta','HP 912XL Magenta'], yellow:['HP 912 Yellow','HP 912XL Yellow'] },
  { m:/OfficeJet Pro 90\d\d/i, black:['HP 962 Black','HP 962XL Black'], cyan:['HP 962 Cyan','HP 962XL Cyan'], magenta:['HP 962 Magenta','HP 962XL Magenta'], yellow:['HP 962 Yellow','HP 962XL Yellow'] },
  { m:/M(?:203|227)\w*/i, black:['HP 30A (CF230A)','HP 30X (CF230X)'], drum:['HP 32A (CF232A)'] },
  { m:/M(?:102|130)\w*/i, black:['HP 17A (CF217A)'], drum:['HP 19A (CF219A)'] },
  { m:/M(?:15|28)[aw]\b|M(?:15|28)\b/i, black:['HP 48A (CF248A)'] },
  { m:/M(?:402|426)\w*/i, black:['HP 26A (CF226A)','HP 26X (CF226X)'] },
  { m:/M(?:404|428)\w*/i, black:['HP 58A (CF258A)','HP 58X (CF258X)'] },
  { m:/(?:HL|DCP|MFC)-L2(?:3[5-9]\d|5[0-9]\d|7[1-9]\d)/i, black:['Brother TN730','Brother TN760'], drum:['Brother DR730'] },
  { m:/(?:HL|DCP|MFC)-L2(?:30\d|3[0-4]\d|38\d|5[0-4]\d|70\d|74\d)/i, black:['Brother TN630','Brother TN660'], drum:['Brother DR630'] },
];
// HP code -> its shorter everyday name, from the table above ("CF230A" -> "HP 30A (CF230A)").
const HP_CODE_NAMES = {};
for (const e of MODEL_SUPPLIES) for (const k of Object.keys(e)) if (k !== 'm') for (const v of e[k]) { const c = v.match(/\((\w+)\)/); if (c) HP_CODE_NAMES[c[1]] = v; }
function supplyKind(name, color) {
  const n = String(name||'').toLowerCase();
  if (/drum|imaging|photoconductor|opc/.test(n)) return 'drum';
  if (/tri-?colou?r|colou?r cartridge/.test(n)) return 'color';
  for (const k of ['cyan','magenta','yellow','black']) if (n.includes(k)) return k;
  if (/toner/.test(n)) return 'black';
  return color === '#1e293b' ? 'black' : '';
}
// Adds buy: { part, alt, url } to each supply: what to ask for, the bigger version, and a
// shopping search for it. overrides ({ black: 'HP 67XL Black', ... }) are what an admin typed
// in Edit printer; they win over anything Spool works out itself.
const supplyKey = t => supplyKind(t.name, t.color) || String(t.name||'').trim().toLowerCase().slice(0, 40);
function withParts(model, toners, overrides) {
  const entry = MODEL_SUPPLIES.find(e => e.m.test(String(model||'')));
  return (toners||[]).map(t => {
    const key = supplyKey(t), mine = overrides && typeof overrides[key] === 'string' ? overrides[key].trim() : '';
    const auto = autoPart(t, entry);
    if (mine) return { ...t, key, buy: { part: mine, alt: '', custom: true, auto: auto ? auto.part : '', url: shopUrl(mine) } };
    return auto ? { ...t, key, buy: { ...auto, url: shopUrl(auto.part) } } : { ...t, key };
  });
}
const shopUrl = part => 'https://www.google.com/search?tbm=shop&q=' + encodeURIComponent(String(part).replace(/[()]/g, ''));
// What Spool works out on its own: the part named by the printer, else the model table.
function autoPart(t, entry) {
  {
    let part = '', alt = '';
    const own = plainSupply(t.name).part; // e.g. "HP CF230A" or "TN760"
    if (own) {
      const code = own.replace(/^HP\s+/, '');
      part = HP_CODE_NAMES[code] || (/^(TN|DR|LC)/.test(own) ? 'Brother ' + own : own);
    }
    const pick = entry && entry[supplyKind(t.name, t.color)];
    if (pick) { if (!part) part = pick[0]; if (part === pick[0] && pick[1]) alt = pick[1]; }
    return part ? { part, alt } : null;
  }
}
// Cartridge overrides from Edit printer: a few short labels, empty ones dropped.
function cleanParts(v) {
  if (!v || typeof v !== 'object') return undefined;
  const out = {};
  for (const [k, val] of Object.entries(v).slice(0, 12)) {
    const key = String(k).trim().toLowerCase().slice(0, 40), part = String(val || '').trim().slice(0, 80);
    if (key && part) out[key] = part;
  }
  return out;
}

// Per printer and supply: where the current cartridge started being watched, and the
// learned pages per 1%. Kept across restarts; a jump up in level means a new cartridge.
const SUPPLY_USAGE_FILE = dataPath('supply-usage.json');
let supplyUsage = {};
try { supplyUsage = JSON.parse(fs.readFileSync(SUPPLY_USAGE_FILE, 'utf8')) || {}; } catch {}
let supplyUsageDirty = false;
setInterval(() => { if (supplyUsageDirty) { supplyUsageDirty = false; try { writeJson(SUPPLY_USAGE_FILE, supplyUsage); } catch {} } }, 60000).unref();
function learnUsage(printerId, supply, pct, pages) {
  const all = supplyUsage[printerId] || (supplyUsage[printerId] = {});
  let r = all[supply];
  if (!r) { all[supply] = { startPct: pct, startPages: pages, lastPct: pct }; supplyUsageDirty = true; return null; }
  if (pct > r.lastPct + 5 || pages < r.startPages) {
    // New cartridge (or the counter was reset): start watching again, keep what was learned.
    Object.assign(r, { startPct: pct, startPages: pages }); supplyUsageDirty = true;
  } else if (r.startPct - pct >= 5 && pages > r.startPages) {
    const rate = (pages - r.startPages) / (r.startPct - pct);
    if (rate !== r.rate) { r.rate = rate; supplyUsageDirty = true; }
  }
  if (r.lastPct !== pct) { r.lastPct = pct; supplyUsageDirty = true; }
  return r.rate || null;
}
const roughPages = n => n < 100 ? Math.max(10, Math.round(n / 10) * 10) : n < 1000 ? Math.round(n / 50) * 50 : Math.round(n / 100) * 100;
function pagesLeftFor(printerId, t, pages, raw) {
  if (t.unknown) return {};
  if (raw && (raw.unit === 7 || raw.unit === 8) && raw.max > 100 && raw.cur >= 0) return { pagesLeft: roughPages(raw.cur), pagesSource: 'printer' };
  const rate = pages != null ? learnUsage(printerId, t.name, t.pct, pages) : null;
  if (rate) return { pagesLeft: roughPages(t.pct * rate), pagesSource: 'usage' };
  const y = ratedYield(t.name);
  if (y) return { pagesLeft: roughPages(t.pct / 100 * y), pagesSource: 'rated' };
  return {};
}

// ── SNMP OIDs ─────────────────────────────────────────────────────────────────
const OID = {
  sysDescr:'1.3.6.1.2.1.1.1.0', sysUpTime:'1.3.6.1.2.1.1.3.0',
  sysContact:'1.3.6.1.2.1.1.4.0', sysName:'1.3.6.1.2.1.1.5.0', sysLocation:'1.3.6.1.2.1.1.6.0',
  macAddress:'1.3.6.1.2.1.2.2.1.6.1', memSize:'1.3.6.1.2.1.25.2.2.0',
  deviceDesc:'1.3.6.1.2.1.25.3.2.1.3.1', deviceState:'1.3.6.1.2.1.25.3.2.1.5.1',
  deviceErrors:'1.3.6.1.2.1.25.3.2.1.6.1', printerStatus:'1.3.6.1.2.1.25.3.5.1.1.1',
  serialNumber:'1.3.6.1.2.1.43.5.1.1.17.1', pageCount:'1.3.6.1.2.1.43.10.2.1.4.1.1',
  tonerName:'1.3.6.1.2.1.43.11.1.1.6.1', tonerMax:'1.3.6.1.2.1.43.11.1.1.8.1',
  tonerCurrent:'1.3.6.1.2.1.43.11.1.1.9.1', tonerUnit:'1.3.6.1.2.1.43.11.1.1.7.1', colorant:'1.3.6.1.2.1.43.12.1.1.4.1',
  consoleDisplay:'1.3.6.1.2.1.43.16.5.1.2.1.1', alertTable:'1.3.6.1.2.1.43.18.1.1',
  trayName:'1.3.6.1.2.1.43.8.2.1.13.1', trayCapacity:'1.3.6.1.2.1.43.8.2.1.9.1',
  trayLevel:'1.3.6.1.2.1.43.8.2.1.10.1', trayStatus:'1.3.6.1.2.1.43.8.2.1.11.1',
};
const PRINTER_STATUS = {1:'Other',2:'Unknown',3:'Idle',4:'Printing',5:'Warmup',6:'Stopped',7:'Offline'};
const ALERT_SEVERITY = {1:'Other',2:'Critical',3:'Warning',4:'Informational'};
const ALERT_CODES    = {1:'Cover Open',3:'Paper Jam',4:'Paper Out',5:'Offline',6:'Service Requested',
  7:'Input Tray Missing',8:'Output Full',9:'Marker Supply Empty',11:'Output Near Full',12:'Input Tray Empty'};

function bufToStr(v) {
  if (!v) return null;
  if (Buffer.isBuffer(v)) return v.toString('utf8').replace(/\0/g,'').trim();
  return String(v).trim();
}
function snmpGetOnce(ip, community, oids) {
  return new Promise(resolve => {
    const s = snmp.createSession(ip, community||'public', {timeout:4000,retries:1,version:snmp.Version1});
    s.get(oids, (err, vb) => {
      s.close();
      if (err) return resolve({ err });
      const r = {};
      vb.forEach((v,i) => { r[oids[i]] = snmp.isVarbindError(v) ? null : v.value; });
      resolve({ r });
    });
  });
}
// Asks for all values in one request. If the printer lacks any one of them (common on
// inkjets, e.g. no display message), it rejects the whole request, so then each value is
// asked for on its own and the missing ones are left out. No answer at all means null.
async function snmpGetMulti(ip, community, oids) {
  const first = await snmpGetOnce(ip, community, oids);
  if (first.r) return first.r;
  if (first.err instanceof snmp.RequestTimedOutError) return null;
  const parts = await Promise.all(oids.map(o => snmpGetOnce(ip, community, [o])));
  if (!parts.some(p => p.r)) return null;
  const r = {};
  oids.forEach((o, i) => { r[o] = parts[i].r ? parts[i].r[o] : null; });
  return r;
}
function snmpWalk(ip, community, oid) {
  return new Promise(resolve => {
    const s = snmp.createSession(ip, community||'public', {timeout:4000,retries:1,version:snmp.Version1});
    const res = [];
    s.subtree(oid, 30, vb => vb.forEach(v => { if (!snmp.isVarbindError(v)) res.push({oid:v.oid,value:v.value}); }),
      () => { s.close(); resolve(res); });
  });
}

function formatUptime(sec) {
  const d=Math.floor(sec/86400), h=Math.floor((sec%86400)/3600), m=Math.floor((sec%3600)/60);
  return d>0?`${d}d ${h}h ${m}m`:h>0?`${h}h ${m}m`:`${m}m`;
}

function parseAlerts(walk) {
  const groups = {};
  walk.forEach(e => {
    const p=e.oid.split('.'), col=parseInt(p[p.length-2]), idx=p[p.length-1];
    if (!groups[idx]) groups[idx]={};
    groups[idx][col]=e.value;
  });
  return Object.values(groups).map(g => {
    const severity = ALERT_SEVERITY[g[2]]||'Info';
    const code     = g[4] ? ALERT_CODES[Number(g[4])] : null;
    const desc     = bufToStr(g[8])||code||'Unknown Alert';
    return desc && desc!=='Sleep' && desc!=='Unknown Alert' ? {severity,desc} : null;
  }).filter(Boolean);
}

function pingHost(ip) {
  return new Promise(resolve => {
    execFile('ping', ['-c','1','-W','1', String(ip)], err => resolve(!err));
  });
}

// Ink and toner levels over IPP (marker-names/levels/colors), using ipptool from CUPS.
const IPP_MARKERS_TEST = path.join(os.tmpdir(), 'spool-markers.test');
try { fs.writeFileSync(IPP_MARKERS_TEST, `{ OPERATION Get-Printer-Attributes
  GROUP operation-attributes-tag
  ATTR charset attributes-charset utf-8
  ATTR naturalLanguage attributes-natural-language en
  ATTR uri printer-uri $uri
  ATTR keyword requested-attributes marker-names,marker-levels,marker-colors,marker-types
  STATUS successful-ok
  DISPLAY marker-names
  DISPLAY marker-levels
  DISPLAY marker-colors
  DISPLAY marker-types
}`); } catch {}
const markerColor = (hex, type, name) => {
  const cols = String(hex||'').match(/#[0-9a-f]{6}/gi) || [];
  if (cols.length > 1) return `linear-gradient(90deg,${cols.join(',')})`; // e.g. a tri-color cartridge
  if (cols.length === 1) return cols[0].toLowerCase() === '#000000' ? '#1e293b' : cols[0];
  return /opc|drum|fuser|waste/i.test(type + ' ' + name) ? '#f97316' : '#64748b';
};
// Asked at most every 5 minutes per printer: a printer that doesn't answer IPP is slow to time out.
const ippMarkerCache = {};
function ippMarkers(ip) {
  const c = ippMarkerCache[ip];
  if (c && Date.now() - c.at < 5 * 60e3) return c.p;
  const p = readIppMarkers(ip);
  ippMarkerCache[ip] = { at: Date.now(), p };
  return p;
}
function readIppMarkers(ip) {
  return new Promise(resolve => execFile('ipptool', ['-T', '8', '-t', `ipp://${ip}/ipp/print`, IPP_MARKERS_TEST], { timeout: 12000 }, (_e, out) => {
    const a = {};
    String(out||'').split('\n').forEach(l => { const m = l.match(/^\s*(marker-[a-z]+) \([^)]*\) = (.*)$/); if (m) a[m[1]] = m[2]; });
    if (!a['marker-levels']) return resolve(null);
    const levels = a['marker-levels'].split(',').map(Number);
    const split = v => { const p = String(v||'').split(','); return p.length === levels.length ? p : levels.map(() => ''); };
    const names = split(a['marker-names']), colors = split(a['marker-colors']), types = split(a['marker-types']);
    resolve(levels.map((lv, i) => {
      const some = lv === -3, levelUnknown = !some && lv < 0;
      return { name: names[i] || `Supply ${i+1}`, pct: some ? 100 : levelUnknown ? 0 : Math.min(100, lv),
        color: markerColor(colors[i], types[i], names[i]), unknown: some || levelUnknown, ...(levelUnknown ? { levelUnknown: true } : {}) };
    }));
  }));
}
async function getPrinterData(printer) {
  const {ip,community} = printer;
  try {
    const basic = await snmpGetMulti(ip, community, [
      OID.sysDescr,OID.sysUpTime,OID.sysContact,OID.sysName,OID.sysLocation,
      OID.macAddress,OID.memSize,OID.deviceDesc,OID.deviceState,OID.deviceErrors,
      OID.printerStatus,OID.serialNumber,OID.pageCount,OID.consoleDisplay,
    ]);
    if (!basic) {
      const reachable = await pingHost(ip);
      return {...printer,online:false,status:reachable?'SNMP Error':'Offline',snmpError:reachable,toners:[],trays:[],alerts:[],pages:null,pageHistory:pageHistory[printer.id]||[]};
    }

    const uptimeSec = basic[OID.sysUpTime] ? Math.floor(Number(basic[OID.sysUpTime])/100) : 0;
    let mac = basic[OID.macAddress];
    if (Buffer.isBuffer(mac)) mac = Array.from(mac).map(b=>b.toString(16).padStart(2,'0')).join(':').toUpperCase();
    const status = PRINTER_STATUS[basic[OID.printerStatus]]||'Unknown';
    const pages  = basic[OID.pageCount]!=null ? Number(basic[OID.pageCount]) : null;
    const model  = bufToStr(basic[OID.deviceDesc])||bufToStr(basic[OID.sysDescr])||printer.name;
    const serial = bufToStr(basic[OID.serialNumber]);
    const console_msg = bufToStr(basic[OID.consoleDisplay]);
    const memKB  = basic[OID.memSize] ? Number(basic[OID.memSize]) : null;

    const [nameW,maxW,curW,colorW,trayNW,trayCW,trayLW,traySW,alertW,unitW] = await Promise.all([
      snmpWalk(ip,community,OID.tonerName), snmpWalk(ip,community,OID.tonerMax),
      snmpWalk(ip,community,OID.tonerCurrent), snmpWalk(ip,community,OID.colorant),
      snmpWalk(ip,community,OID.trayName), snmpWalk(ip,community,OID.trayCapacity),
      snmpWalk(ip,community,OID.trayLevel), snmpWalk(ip,community,OID.trayStatus),
      snmpWalk(ip,community,OID.alertTable), snmpWalk(ip,community,OID.tonerUnit),
    ]);

    let toners = nameW.map((n,i) => {
      let name = bufToStr(n.value)||`Supply ${i+1}`;
      const max = maxW[i]?Number(maxW[i].value):100;
      const cur = curW[i]?Number(curW[i].value):0;
      // Negative levels are codes, not amounts: -3 "some left", -2 "unknown", -1 "other".
      const some = cur === -3, levelUnknown = !some && (cur < 0 || max <= 0);
      const pct = some || levelUnknown ? -1 : Math.min(100, Math.max(0, Math.round((cur/max)*100)));
      const colorStr = colorW[i] ? bufToStr(colorW[i].value)||'' : '';
      const nl=(name+colorStr).toLowerCase();
      let color='#64748b';
      if (nl.includes('black')||nl.includes('bk')||nl.includes('mono')) color='#1e293b';
      else if (nl.includes('cyan')||nl.includes(' c ')||nl.includes('cy')) color='#0ea5e9';
      else if (nl.includes('magenta')||nl.includes(' m ')||nl.includes('mg')) color='#d946ef';
      else if (nl.includes('yellow')||nl.includes(' y ')||nl.includes('yl')) color='#eab308';
      else if (nl.includes('fuser')||nl.includes('drum')||nl.includes('kit')||nl.includes('waste')) color='#f97316';
      return {name,pct:pct===-1?(levelUnknown?0:100):pct,color,unknown:pct===-1,...(levelUnknown?{levelUnknown:true}:{}),
        raw:{ unit: unitW[i] ? Number(unitW[i].value) : null, max, cur }};
    });
    // Many inkjets can't give levels over SNMP but do over IPP (how phones and Macs show ink).
    if (!toners.length || toners.some(t => t.levelUnknown)) {
      const ipp = await ippMarkers(ip);
      if (ipp && ipp.some(m => !m.levelUnknown)) toners = ipp;
    }
    toners = toners.map(({ raw, ...t }) => ({ ...t, ...pagesLeftFor(printer.id, t, pages, raw) }));

    const trays = trayNW.map((t,i) => {
      const name=bufToStr(t.value)||`Tray ${i+1}`;
      const cap=trayCW[i]?Number(trayCW[i].value):0;
      const lvl=trayLW[i]?Number(trayLW[i].value):0;
      const stat=traySW[i]?Number(traySW[i].value):0;
      const unsupported = cap<0 || lvl<0;
      const pct = unsupported ? null : (cap>0?Math.min(100,Math.max(0,Math.round((lvl/cap)*100))):(lvl>0?50:0));
      const statusMap={1:'Other',2:'Unknown',3:'Available',4:'Printing',5:'Busy',6:'Offline'};
      return {name,capacity:cap,level:lvl,pct,unsupported,status:statusMap[stat]||'Unknown'};
    });

    const alerts = parseAlerts(alertW);

    if (pages!==null) {
      if (!pageHistory[printer.id]) pageHistory[printer.id]=[];
      const hist=pageHistory[printer.id], last=hist[hist.length-1];
      if (!last||last.pages!==pages) { hist.push({time:new Date().toISOString(),pages}); if(hist.length>48)hist.shift(); }
    }

    return {...printer,online:true,status,model:model.substring(0,60),serial,mac,memKB,
      uptime:formatUptime(uptimeSec),uptimeSec,pages,pageHistory:pageHistory[printer.id]||[],
      console_msg,toners:withParts(model, toners, printer.parts),trays,alerts,lastChecked:new Date().toISOString()};
  } catch { return {...printer,online:false,status:'Offline',toners:[],trays:[],alerts:[],pages:null,pageHistory:pageHistory[printer.id]||[]}; }
}

// ── Cache ─────────────────────────────────────────────────────────────────────
let cache = {data:[],updatedAt:null};
let polling = false;
async function refreshAll() {
  if (polling) return;
  polling=true;
  try {
    const oldData = cache.data;
    const newData = await Promise.all(PRINTERS.map(getPrinterData));
    cache.data=newData; cache.updatedAt=new Date().toISOString();
    for (const p of newData) {
      const old = oldData.find(o=>o.id===p.id);
      checkAlerts(p, old).catch(()=>{});
    }
  }
  finally { polling=false; }
}
refreshAll();
setInterval(refreshAll, 1*60*1000);

// ── Multer ────────────────────────────────────────────────────────────────────
const storage = multer.diskStorage({
  destination: (_req,_file,cb) => cb(null, UPLOAD_DIR),
  filename: (_req,file,cb) => cb(null, Date.now()+'-'+file.originalname.replace(/[^a-zA-Z0-9._-]/g,'_')),
});
const upload = multer({ storage, limits:{fileSize:50*1024*1024} });

// ── Auto-provisioning: driverless CUPS queue + SANE airscan entry ─────────────
const AIRSCAN_CONF = process.env.AIRSCAN_CONF || '/etc/sane.d/airscan.conf';

function provisionCupsPrinter(name, ip) {
  return new Promise(resolve => {
    execFile('lpadmin', ['-p', queueNameFor(name), '-E', '-v', `ipp://${ip}/ipp/print`, '-m', 'everywhere'], (err, stdout, stderr) => {
      if (err) return resolve({ok:false, error:(stderr||err.message||'').trim() || 'lpadmin failed'});
      resolve({ok:true});
    });
  });
}

// Names must be bare, quoted airscan.conf keys: strip characters that would break the config line.
const airscanName = n => String(n||'').replace(/["\r\n]/g, '').trim();
// The quoted device name an airscan.conf line defines, or null for any other line.
const airscanKey = line => { const m = String(line).match(/^\s*"([^"]*)"\s*=/); return m ? m[1] : null; };
const readAirscan = () => { try { return fs.readFileSync(AIRSCAN_CONF, 'utf8'); } catch { return ''; } };
const hasAirscanEntry = name => readAirscan().split('\n').some(l => airscanKey(l) === airscanName(name));
// Removes the scanner entries for these printer names, so a deleted or changed printer
// doesn't leave a scanner behind that points at an old address.
function removeSaneAirscan(names) {
  const drop = new Set(names.map(airscanName).filter(Boolean));
  const conf = readAirscan();
  const lines = conf.split('\n');
  const kept = lines.filter(l => !drop.has(airscanKey(l)));
  if (kept.length !== lines.length) { try { fs.writeFileSync(AIRSCAN_CONF, kept.join('\n')); } catch {} scanDevicesCache.at = 0; }
}
// Adds or replaces the scanner entry for a printer. oldNames covers a rename.
function provisionSaneAirscan(name, ip, oldNames = []) {
  return new Promise(resolve => {
    const safeName = airscanName(name);
    const entryLine = `  "${safeName}" = http://${ip}:80/eSCL`;
    try {
      let conf = readAirscan();
      const existing = conf.split('\n').filter(l => airscanKey(l) === safeName);
      const stale = oldNames.map(airscanName).filter(n => n && n !== safeName && hasAirscanEntry(n));
      // Exactly this entry already, and nothing left over from a rename? Nothing to do.
      if (existing.length === 1 && existing[0].trim() === entryLine.trim() && !stale.length)
        return resolve({ok:true, note:'already configured'});

      // Drop every entry for this printer (old address, old name), then add the current one.
      const drop = new Set([safeName, ...stale]);
      const lines = conf.split('\n').filter(l => !drop.has(airscanKey(l)));
      scanDevicesCache.at = 0;
      // Only match a real, uncommented "[devices]" section header — not the one in the
      // instructional comment block at the top of the default template.
      const headerIdxs = lines.reduce((acc,l,i) => { if (/^\s*\[devices\]\s*$/.test(l)) acc.push(i); return acc; }, []);

      if (headerIdxs.length) {
        // Insert right after the LAST [devices] header, so repeated runs always land
        // in the same place instead of creating a new section each time.
        const insertAt = headerIdxs[headerIdxs.length - 1] + 1;
        lines.splice(insertAt, 0, entryLine);
        conf = lines.join('\n');
      } else {
        conf = lines.join('\n');
        conf = conf.trim() + (conf.trim() ? '\n\n' : '') + `[devices]\n${entryLine}\n`;
      }
      fs.writeFileSync(AIRSCAN_CONF, conf);
      resolve({ok:true});
    } catch (e) {
      resolve({ok:false, error: e.message});
    }
  });
}

// ── Keeping the print queue in step with the printer ─────────────────────────
// A printer's queue has the printer's name (that is how status and simple mode match them).
const runCmd = (cmd, args) => new Promise(resolve => execFile(cmd, args, (err, _o, stderr) =>
  resolve(err ? { ok:false, error: (stderr || err.message || '').trim() } : { ok:true })));
function queueUris() {
  return new Promise(resolve => exec('lpstat -v 2>/dev/null', (_e, out) => {
    const map = {};
    (out || '').split('\n').forEach(l => { const m = l.match(/^device for (\S+):\s*(\S+)/); if (m) map[m[1].toLowerCase()] = { name: m[1], uri: m[2] }; });
    resolve(map);
  }));
}
// Points users' "always print to" and remembered job owners at a renamed (or removed) queue.
function renameQueueRefs(oldName, newName) {
  const o = oldName.toLowerCase();
  let changed = false;
  USERS.forEach(u => {
    if (u.simplePrinter && sameQueue(u.simplePrinter, oldName)) { if (newName) u.simplePrinter = newName; else delete u.simplePrinter; changed = true; }
  });
  if (changed) saveUsers();
  for (const [id, user] of [...jobOwners]) {
    if (id.toLowerCase().startsWith(o + '-')) { jobOwners.delete(id); if (newName) jobOwners.set(newName + id.slice(oldName.length), user); }
  }
}
// After a printer's IP or name changes: point its queue at the new address, and for a new
// name move the queue (driver, waiting jobs, paused state, default) to a queue of that name.
async function syncCupsQueue(before, now) {
  const q = (await queueUris())[queueKey(before.name)];
  if (!q) return null;
  // Only rewrite the address part of the URI, keeping its scheme and path.
  const uri = before.ip !== now.ip && before.ip && q.uri.includes(before.ip) ? q.uri.split(before.ip).join(now.ip) : q.uri;
  const newQ = queueNameFor(now.name);
  if (q.name.toLowerCase() === newQ.toLowerCase())
    return uri === q.uri ? null : runCmd('lpadmin', ['-p', q.name, '-v', uri]);
  const detail = await getCupsPrinterDetail();
  const old = (detail.printers || []).find(p => p.name.toLowerCase() === q.name.toLowerCase());
  const ppd = '/etc/cups/ppd/' + q.name + '.ppd';
  const made = await runCmd('lpadmin', ['-p', newQ, '-E', '-v', uri, ...(fs.existsSync(ppd) ? ['-P', ppd] : ['-m', 'raw'])]);
  if (!made.ok) return made;
  await runCmd('lpmove', [q.name, newQ]);
  if (old && /disabled/i.test(old.state)) await runCmd('cupsdisable', [newQ]);
  if (detail.defaultPrinter && detail.defaultPrinter.toLowerCase() === q.name.toLowerCase()) await runCmd('lpadmin', ['-d', newQ]);
  await runCmd('lpadmin', ['-x', q.name]);
  renameQueueRefs(q.name, newQ);
  return made;
}
// Deleting a printer removes its queue (cancelling anything still waiting on it).
async function removeCupsQueue(name) {
  const q = (await queueUris())[queueKey(name)];
  if (!q) return null;
  const r = await runCmd('lpadmin', ['-x', q.name]);
  if (r.ok) renameQueueRefs(q.name, null);
  return r;
}

async function autoProvisionPrinter(name, ip, oldNames = []) {
  const [cups, scan] = await Promise.all([
    provisionCupsPrinter(name, ip),
    provisionSaneAirscan(name, ip, oldNames),
  ]);
  return { cups, scan };
}

// ── CUPS helpers ──────────────────────────────────────────────────────────────
function listCupsPrinters() {
  return new Promise(resolve => {
    exec('lpstat -p 2>/dev/null || echo ""', (err,stdout) => {
      const printers=[];
      (stdout||'').split('\n').forEach(line => {
        const m=line.match(/^printer\s+(\S+)\s+/);
        if (m) printers.push(m[1]);
      });
      if (demoOn()) DEMO_PRINTERS.forEach(p => printers.push(p.name));
      resolve(printers);
    });
  });
}

// CUPS prints PDFs, images and plain text natively. Office documents need converting first;
// that works when LibreOffice (soffice) is installed, which the Docker image includes.
const OFFICE_EXT = /\.(docx?|odt|rtf|xlsx?|ods|pptx?|odp)$/i;
let SOFFICE = null;
execFile('soffice', ['--version'], { timeout:20000 }, err => { if (!err) SOFFICE = 'soffice'; });
function convertToPdf(filePath) {
  return new Promise((resolve, reject) => {
    if (!SOFFICE) return reject(new Error('Word, Excel and PowerPoint files need LibreOffice on the server. Save the file as a PDF and print that instead.'));
    const outDir = fs.mkdtempSync(path.join(UPLOAD_DIR, 'conv-'));
    execFile(SOFFICE, ['--headless', '--norestore', '-env:UserInstallation=file://'+path.join(os.tmpdir(),'spool-lo'),
      '--convert-to', 'pdf', '--outdir', outDir, filePath], { timeout:120000 }, (err, _o, stderr) => {
      const pdf = fs.readdirSync(outDir).find(f => f.toLowerCase().endsWith('.pdf'));
      if (err || !pdf) { try { fs.rmSync(outDir,{recursive:true,force:true}); } catch {} return reject(new Error('Could not convert the document: '+((stderr||'').trim()||err?.message||'unknown error'))); }
      resolve({ pdfPath: path.join(outDir, pdf), cleanupDir: outDir });
    });
  });
}

// Normalizes a page selection like "1-3, 5" into CUPS' page-ranges form ("1-3,5").
// Returns '' for "all pages", or null when the text isn't a valid selection.
function normalizePageRanges(raw) {
  const t = String(raw||'').replace(/\s+/g,'').replace(/[–—]/g,'-');
  if (!t) return '';
  if (!/^\d+(-\d+)?(,\d+(-\d+)?)*$/.test(t)) return null;
  for (const part of t.split(',')) {
    const [a,b] = part.split('-').map(Number);
    if (a < 1 || (b !== undefined && b < a)) return null;
  }
  return t;
}

// ── Copies ────────────────────────────────────────────────────────────────────
// Some printers (seen with HP inkjets over IPP) print one copy whatever copies says. For a
// PDF, Spool repeats the pages itself (chosen pages only, copies kept together) and sends
// one job. Two-sided with an odd page count gets a blank back after each copy, so a copy
// never starts on the back of the one before it.
const runOut = (cmd, args) => new Promise((ok, bad) => execFile(cmd, args, { timeout:60000, maxBuffer:1<<20 }, (e, out, err) => e ? bad(new Error(err || e.message)) : ok(String(out))));
async function repeatPdfPages(file, copies, pageRanges, duplex) {
  if (copies <= 1 && !pageRanges) return null;
  const head = Buffer.alloc(5); const fd = fs.openSync(file, 'r'); fs.readSync(fd, head, 0, 5, 0); fs.closeSync(fd);
  if (head.toString() !== '%PDF-') return null;
  const total = Number(((await runOut('pdfinfo', [file])).match(/^Pages:\s+(\d+)/m) || [])[1]) || 0;
  if (!total) return null;
  let pages = [];
  if (pageRanges) for (const part of pageRanges.split(',')) {
    const [a, b] = part.split('-').map(Number);
    for (let p = a; p <= Math.min(b || a, total); p++) pages.push(p);
  } else for (let p = 1; p <= total; p++) pages.push(p);
  if (!pages.length) throw new Error('Those pages are not in this document (it has ' + total + ')');
  const pad = copies > 1 && duplex && duplex !== 'none' && pages.length % 2;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spool-copies-'));
  let src = [file];
  if (pageRanges) {
    await runOut('pdfseparate', [file, path.join(dir, 'p-%d.pdf')]);
    src = pages.map(p => path.join(dir, 'p-' + p + '.pdf'));
  }
  if (pad) {
    const last = pages[pages.length - 1];
    const m = (await runOut('pdfinfo', ['-f', String(last), '-l', String(last), file])).match(/size:\s+([\d.]+) x ([\d.]+)/);
    const blank = path.join(dir, 'blank.pdf');
    fs.writeFileSync(blank, blankPdf(m ? +m[1] : 612, m ? +m[2] : 792));
    src = [...src, blank];
  }
  const parts = [];
  for (let i = 0; i < copies; i++) parts.push(...src);
  const out = path.join(dir, 'out.pdf');
  if (parts.length === 1) fs.copyFileSync(parts[0], out);
  else await runOut('pdfunite', [...parts, out]);
  return { path: out, dir };
}

// A one-page PDF with nothing on it, w × h points.
function blankPdf(w, h) {
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + w + ' ' + h + '] /Resources << >> >>'];
  let out = '%PDF-1.4\n'; const at = [];
  objs.forEach((o, i) => { at.push(out.length); out += (i + 1) + ' 0 obj\n' + o + '\nendobj\n'; });
  const x = out.length;
  out += 'xref\n0 ' + (objs.length + 1) + '\n0000000000 65535 f \n' + at.map(n => String(n).padStart(10, '0') + ' 00000 n \n').join('');
  return out + 'trailer\n<< /Size ' + (objs.length + 1) + ' /Root 1 0 R >>\nstartxref\n' + x + '\n%%EOF\n';
}

// ── What a printer can do (two-sided, color, quality) ─────────────────────────
// Read from the queue's options (lpoptions -l). Anything we can't read counts as
// possible, so a printer is never locked out by a missing answer.
const DEMO_CAPS = {
  'demo-office-laser': { duplex:true,  color:false, quality:['draft','normal','high'] },
  'demo-photo-inkjet': { duplex:false, color:true,  quality:['draft','normal','high'] },
};
const ALL_CAPS = { duplex:true, color:true, quality:['draft','normal','high'], known:false };
const capsCache = new Map();
function parsePrinterCaps(out) {
  const opts = {}, defaults = {};
  for (const line of String(out||'').split('\n')) {
    const m = line.match(/^([^/:]+)(?:\/[^:]*)?:\s*(.*)$/);
    if (!m) continue;
    const vals = m[2].split(/\s+/).filter(Boolean);
    opts[m[1].trim()] = vals.map(v => v.replace(/^\*/, ''));
    const d = vals.find(v => v.startsWith('*'));
    if (d) defaults[m[1].trim()] = d.slice(1);
  }
  const duplexOpt = opts.Duplex || opts.sides || null;
  const duplex = duplexOpt ? duplexOpt.some(v => /DuplexNoTumble|DuplexTumble|two-sided/i.test(v)) : false;
  const colorOpt = opts.ColorModel || opts['print-color-mode'] || null;
  const color = colorOpt ? colorOpt.some(v => !/^(Gray|Grey|Mono|Monochrome|KGray|FastGray|DeviceGray|Black|monochrome)$/i.test(v)) : true;
  const qOpt = opts.cupsPrintQuality || opts['print-quality'] || null;
  const quality = qOpt ? ['draft','normal','high'].filter(q => qOpt.some(v => v.toLowerCase() === q || ({draft:'3',normal:'4',high:'5'})[q] === v)) : [];
  // The paper size the queue uses by default. Sent with two-sided jobs: some printers (HP
  // LaserJet M227) quietly print one-sided when a two-sided job doesn't name its paper size.
  const paper = defaults.PageSize || defaults.media || '';
  return { duplex, color, quality, paper, known:true };
}
function printerCaps(name) {
  const demo = DEMO_CAPS[String(name||'').toLowerCase()];
  if (demo && isDemoName(name)) return Promise.resolve({ ...demo, known:true });
  const key = queueKey(name), hit = capsCache.get(key);
  // A failed read is only kept briefly: right after a queue is added its driver may not be ready yet.
  if (hit && Date.now() - hit.at < (hit.caps.known ? 10*60*1000 : 30*1000)) return Promise.resolve(hit.caps);
  return new Promise(resolve => execFile('lpoptions', ['-p', name, '-l'], { timeout:8000 }, (err, out) => {
    const caps = err || !String(out||'').trim() ? ALL_CAPS : parsePrinterCaps(out);
    capsCache.set(key, { at: Date.now(), caps });
    resolve(caps);
  }));
}

function printFile(filePath, printerName, copies, duplex, colorMode, title, pageRanges, quality, exactSize, paper) {
  return new Promise((resolve,reject) => {
    const n = Math.min(99, Math.max(1, parseInt(copies,10) || 1));
    if (isDemoName(printerName)) return resolve(demoPrint(printerName, n, filePath));
    const args=['-d', printerName, '-n', String(n)];
    if (title) args.push('-t', String(title).slice(0,120));
    // Always say which: some printers default to two-sided, so "one-sided" must be asked for.
    if (duplex==='long') args.push('-o','sides=two-sided-long-edge');
    else if (duplex==='short') args.push('-o','sides=two-sided-short-edge');
    else args.push('-o','sides=one-sided');
    if (duplex && duplex !== 'none' && paper && /^[\w.-]+$/.test(paper)) args.push('-o','media='+paper);
    // Keep each copy's pages together (1,2,3 1,2,3), never 1,1 2,2 3,3.
    if (n > 1) args.push('-o','collate=true');
    if (colorMode==='color') args.push('-o','print-color-mode=color');
    else if (colorMode==='mono') args.push('-o','print-color-mode=monochrome');
    if (pageRanges) args.push('-o', 'page-ranges='+pageRanges);
    const q = { draft:'3', normal:'4', high:'5' }[quality];
    if (q) args.push('-o', 'print-quality='+q);
    // Photo sheets and sign-in cards are laid out at real size; don't shrink them to fit.
    if (exactSize) args.push('-o', 'print-scaling=none');
    args.push(filePath);
    execFile('lp', args, (err,stdout,stderr) => {
      if (err) return reject(new Error(stderr||err.message));
      const m=(stdout||'').match(/request id is (\S+)/);
      resolve({jobId:m?m[1]:null,message:stdout.trim()});
    });
  });
}

// Parses a raw `lpstat -o` line, e.g. "HP-OGF-27 root 175104 Mon 10 Aug 2026 07:57:49 PM +0530"
// into a structured job object. Printer names may themselves contain hyphens, so we only
// split off the trailing "-<jobNumber>" from the id token.
function parseJobLine(line) {
  const m = line.match(/^(\S+)\s+(\S+)\s+(\d+)\s+(.+)$/);
  if (!m) return { id: line, printer: '', jobNum: '', user: '', sizeBytes: 0, submitted: line, raw: line };
  const [, idToken, user, sizeStr, rest] = m;
  const pm = idToken.match(/^(.+)-(\d+)$/);
  return {
    id: idToken,
    printer: pm ? pm[1] : idToken,
    jobNum: pm ? pm[2] : '',
    user,
    sizeBytes: Number(sizeStr) || 0,
    submitted: rest.trim(),
    raw: line,
  };
}
function getJobStatus() {
  return new Promise(resolve => {
    exec('lpstat -o 2>/dev/null || echo ""', (err,stdout) => {
      const jobs=(stdout||'').split('\n').map(l=>l.trim()).filter(Boolean).map(parseJobLine);
      if (demoOn()) { demoTick(); demo.jobs.filter(j => j.state === 'queued' || j.state === 'printing').forEach(j => jobs.push(demoJobLine(j))); }
      resolve(jobs);
    });
  });
}
function getCompletedJobs() {
  return new Promise(resolve => {
    exec('lpstat -W completed -o 2>/dev/null || echo ""', (err,stdout) => {
      const jobs=(stdout||'').split('\n').map(l=>l.trim()).filter(Boolean).map(parseJobLine);
      if (demoOn()) { demoTick(); demo.jobs.filter(j => j.state === 'completed' || j.state === 'cancelled').forEach(j => jobs.push(demoJobLine(j))); }
      resolve(jobs);
    });
  });
}
// Marks each printer's earliest queued job as "printing" if that printer's CUPS state says so.
async function annotateJobStatuses(jobs) {
  const detail = await getCupsPrinterDetail();
  const printingPrinters = new Set((detail.printers||[]).filter(p=>/printing/i.test(p.state)).map(p=>p.name.toLowerCase()));
  const seenPrinting = new Set();
  return jobs.map(j => {
    if (j.demo) return { ...j, status: j.demoStatus };
    const key = String(j.printer).toLowerCase();
    let status = 'queued';
    if (printingPrinters.has(key) && !seenPrinting.has(key)) { status='printing'; seenPrinting.add(key); }
    return { ...j, status };
  });
}
function cancelJob(jobId) {
  return new Promise((resolve,reject) => {
    const dj = demo.jobs.find(j => j.id === jobId);
    if (dj) { if (dj.state === 'queued' || dj.state === 'printing') dj.state = 'cancelled'; return resolve(true); }
    execFile('cancel', [jobId], (err,stdout,stderr) => err ? reject(new Error(stderr||err.message)) : resolve(true));
  });
}
function setPrinterEnabled(name, enabled) {
  return new Promise((resolve,reject) => {
    if (isDemoName(name)) {
      const p = DEMO_PRINTERS.find(x => x.name.toLowerCase() === name.toLowerCase());
      if (enabled) {
        demo.paused.delete(p.name);
        demo.jobs.filter(j => j.printer === p.name && j.state === 'queued').forEach(j => { j.readyAt = Math.max(j.readyAt, Date.now() + 800); });
        demo.lastDone[p.name] = Math.min(demo.lastDone[p.name] || 0, Date.now());
      } else demo.paused.add(p.name);
      return resolve(true);
    }
    execFile(enabled?'cupsenable':'cupsdisable', [name], (err,stdout,stderr) => err ? reject(new Error(stderr||err.message)) : resolve(true));
  });
}
function setDefaultPrinter(name) {
  defaultCache.at = 0; // printer order follows the new default straight away
  return new Promise((resolve,reject) => {
    if (isDemoName(name)) { demo.defaultName = DEMO_PRINTERS.find(x => x.name.toLowerCase() === name.toLowerCase()).name; return resolve(true); }
    demo.defaultName = null;
    execFile('lpadmin', ['-d', name], (err,stdout,stderr) => { defaultCache.at = 0; err ? reject(new Error(stderr||err.message)) : resolve(true); });
  });
}
function getCupsPrinterDetail() {
  return new Promise(resolve => {
    exec('lpstat -p -d 2>/dev/null || echo ""', (err,stdout) => {
      const lines=(stdout||'').split('\n');
      let defaultPrinter=null;
      const printers=[];
      lines.forEach(line=>{
        const dm=line.match(/system default destination:\s*(\S+)/i);
        if (dm) defaultPrinter=dm[1];
        // CUPS says "now printing <job>" while a job runs (older versions: "is printing").
        const pm=line.match(/^printer\s+(\S+)\s+(is idle|is printing|now printing|disabled)/i);
        if (pm) printers.push({name:pm[1], state:/printing/i.test(pm[2]) ? 'is printing' : pm[2]});
      });
      if (demoOn()) {
        demoTick();
        DEMO_PRINTERS.forEach(p => printers.push({ name: p.name, demo: true,
          state: demo.paused.has(p.name) ? 'disabled' : demo.jobs.some(j => j.printer === p.name && j.state === 'printing') ? 'is printing' : 'is idle' }));
        defaultPrinter = demo.defaultName || defaultPrinter || DEMO_PRINTERS[0].name;
      }
      resolve({defaultPrinter, printers});
    });
  });
}
// Discover printers CUPS can see (network/IPP/DNS-SD) without adding them yet.
// "lpinfo -l -v" also lists the backends themselves ("network socket", "network ipp"…);
// only entries with a real address are printers.
function lpinfoDiscover() {
  return new Promise(resolve => {
    exec('lpinfo -l -v 2>/dev/null || echo ""', { timeout: 60000 }, (err,stdout) => {
      const found=[]; let cur=null;
      (stdout||'').split('\n').forEach(line=>{
        const dev=line.match(/^Device:\s+uri\s*=\s*(\S+)/);
        if (dev) { cur={uri:dev[1]}; found.push(cur); return; }
        const kv=line.match(/^\s+([\w-]+)\s*=\s*(.*)$/);
        if (cur && kv) cur[kv[1]]=kv[2].trim();
      });
      const seen=new Set();
      resolve(found.filter(f => /^[a-z]+:\/\/./i.test(f.uri) && !seen.has(f.uri) && seen.add(f.uri)).map(f => {
        const model = f['make-and-model'] && f['make-and-model'] !== 'Unknown' ? f['make-and-model'] : '';
        const info = f.info && f.info !== 'Unknown' ? f.info : '';
        return { kind: f.class || 'network', uri: f.uri, name: model || info || hostOf(f.uri) || f.uri };
      }));
    });
  });
}
const hostOf = uri => { try { return new URL(uri.replace(/^(socket|lpd|dnssd)/i, 'http')).hostname; } catch { return ''; } };
// IPP Everywhere needs an IPP address. Printers found over raw socket (port 9100) or LPD
// nearly always speak IPP too, so those are tried at the printer's standard IPP addresses.
function lpadminAddPrinter(name, uri) {
  const safe = name.replace(/[^a-zA-Z0-9_-]/g,'_');
  const host = hostOf(uri);
  const tries = /^(ipp|ipps|dnssd):/i.test(uri) ? [uri]
    : host ? [`ipp://${host}/ipp/print`, `ipps://${host}/ipp/print`, `ipp://${host}/ipp`] : [uri];
  const attempt = (i, lastErr) => new Promise((resolve,reject) => {
    if (i >= tries.length) return reject(new Error(/^(socket|lpd):/i.test(uri)
      ? "This printer doesn't answer over IPP, so Spool can't set it up automatically. Add it in CUPS with its own driver instead."
      : (lastErr || 'Could not add the printer')));
    execFile('lpadmin', ['-p', safe, '-E', '-v', tries[i], '-m', 'everywhere'], { timeout: 60000 }, (err,stdout,stderr) => {
      if (err) return attempt(i+1, (stderr||err.message).trim()).then(resolve, reject);
      resolve(safe);
    });
  });
  return attempt(0);
}

// ── SNMP subnet discovery ──────────────────────────────────────────────────────
function guessLocalSubnet() {
  const ifaces = os.networkInterfaces();
  for (const name of Object.keys(ifaces)) {
    for (const ifc of ifaces[name]) {
      if (ifc.family==='IPv4' && !ifc.internal) {
        const parts = ifc.address.split('.');
        return `${parts[0]}.${parts[1]}.${parts[2]}.0/24`;
      }
    }
  }
  return '192.168.1.0/24';
}
function snmpProbe(ip, community) {
  return new Promise(resolve => {
    const s = snmp.createSession(ip, community||'public', {timeout:600,retries:0,version:snmp.Version1});
    s.get([OID.sysDescr], (err, vb) => {
      s.close();
      if (err || !vb || snmp.isVarbindError(vb[0])) return resolve(null);
      resolve(bufToStr(vb[0].value));
    });
  });
}
async function discoverSnmpDevices(cidr, community) {
  const base = (cidr||'').split('/')[0].split('.').slice(0,3).join('.');
  if (!base) return [];
  const ips = Array.from({length:254}, (_,i)=>`${base}.${i+1}`);
  const results = [];
  const BATCH=32;
  for (let i=0;i<ips.length;i+=BATCH) {
    const batch = ips.slice(i,i+BATCH);
    const res = await Promise.all(batch.map(async ip => {
      const descr = await snmpProbe(ip, community);
      return descr ? {ip, descr} : null;
    }));
    res.forEach(r=>{ if (r) results.push(r); });
  }
  return results;
}

// ── Scan folder helpers ───────────────────────────────────────────────────────
function listScans() {
  try {
    return fs.readdirSync(SCAN_DIR)
      .filter(f => /\.(pdf|jpg|jpeg|png|tiff?|bmp)$/i.test(f))
      .map(f => {
        const stat = fs.statSync(path.join(SCAN_DIR,f));
        return {name:f, size:stat.size, mtime:stat.mtime.toISOString()};
      })
      .sort((a,b) => new Date(b.mtime)-new Date(a.mtime));
  } catch { return []; }
}

// Who made each scan. Regular users only see their own; admins see everything, including
// files that arrive in the folder some other way (e.g. the printer's own "scan to folder").
const SCAN_OWNERS_FILE = dataPath('scan-owners.json');
let scanOwners = {};
try { scanOwners = JSON.parse(fs.readFileSync(SCAN_OWNERS_FILE, 'utf8')) || {}; } catch {}
function setScanOwner(name, username) {
  if (username) scanOwners[name] = username; else delete scanOwners[name];
  writeJson(SCAN_OWNERS_FILE, scanOwners);
}
function canSeeScan(user, name) {
  return !!user && (user.role === 'admin' || scanOwners[name] === user.username);
}
function listScansFor(user) {
  return listScans()
    .filter(s => canSeeScan(user, s.name))
    .map(s => user.role === 'admin' ? { ...s, owner: scanOwners[s.name] || '' } : s);
}

// Wraps baseline/progressive JPEG pages in a PDF without re-encoding them.
function jpegInfo(buf) {
  let i = 2;
  while (i < buf.length) {
    if (buf[i] !== 0xFF) { i++; continue; }
    const m = buf[i+1];
    if (m >= 0xC0 && m <= 0xCF && ![0xC4, 0xC8, 0xCC].includes(m))
      return { height: buf.readUInt16BE(i+5), width: buf.readUInt16BE(i+7), comps: buf[i+9] };
    i += 2 + buf.readUInt16BE(i+2);
  }
  throw new Error('Not a JPEG image');
}
function jpegsToPdf(images, dpi) {
  const chunks = [], offsets = [];
  let size = 0;
  const put = b => { const x = Buffer.isBuffer(b) ? b : Buffer.from(b, 'latin1'); chunks.push(x); size += x.length; };
  const obj = (n, body) => { offsets[n] = size; put(n + ' 0 obj\n'); body(); put('\nendobj\n'); };
  const n = images.length, kids = [];
  for (let k = 0; k < n; k++) kids.push((3 + k*3) + ' 0 R');
  put('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  obj(1, () => put('<< /Type /Catalog /Pages 2 0 R >>'));
  obj(2, () => put('<< /Type /Pages /Kids [' + kids.join(' ') + '] /Count ' + n + ' >>'));
  images.forEach((img, k) => {
    const { width, height, comps } = jpegInfo(img);
    const pw = (width * 72 / dpi).toFixed(2), ph = (height * 72 / dpi).toFixed(2);
    const page = 3 + k*3, im = page + 1, cs = page + 2;
    const content = 'q ' + pw + ' 0 0 ' + ph + ' 0 0 cm /Im0 Do Q';
    obj(page, () => put('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + pw + ' ' + ph + '] /Resources << /XObject << /Im0 ' + im + ' 0 R >> >> /Contents ' + cs + ' 0 R >>'));
    obj(im, () => {
      const space = comps === 1 ? '/DeviceGray' : comps === 4 ? '/DeviceCMYK /Decode [1 0 1 0 1 0 1 0]' : '/DeviceRGB';
      put('<< /Type /XObject /Subtype /Image /Width ' + width + ' /Height ' + height + ' /ColorSpace ' + space + ' /BitsPerComponent 8 /Filter /DCTDecode /Length ' + img.length + ' >>\nstream\n');
      put(img); put('\nendstream');
    });
    obj(cs, () => put('<< /Length ' + content.length + ' >>\nstream\n' + content + '\nendstream'));
  });
  const total = 3 + n*3, xref = size;
  let x = 'xref\n0 ' + total + '\n0000000000 65535 f \n';
  for (let k = 1; k < total; k++) x += String(offsets[k]).padStart(10, '0') + ' 00000 n \n';
  put(x + 'trailer\n<< /Size ' + total + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n');
  return Buffer.concat(chunks);
}

// ── eSCL scan trigger (scanimage / sane-airscan) ───────────────────────────────
let scanDevicesCache = { devices: [], at: 0 };
const SCAN_DEVICES_TTL_MS = 30 * 1000;
async function listScanDevices(forceRefresh) {
  const devices = await listRealScanDevices(forceRefresh);
  return demoOn() ? devices.concat(DEMO_SCANNERS) : devices;
}
function listRealScanDevices(forceRefresh) {
  if (!forceRefresh && (Date.now() - scanDevicesCache.at) < SCAN_DEVICES_TTL_MS) {
    return Promise.resolve(scanDevicesCache.devices);
  }
  return new Promise(resolve => {
    exec('scanimage -L 2>/dev/null', (err, stdout) => {
      const devices = [];
      (stdout || '').split('\n').forEach(line => {
        const m = line.match(/device `([^']+)' is a (.+)/);
        if (m) devices.push({ id: m[1], label: m[2] });
      });
      scanDevicesCache = { devices, at: Date.now() };
      resolve(devices);
    });
  });
}
function triggerScan(deviceId, source, username) {
  return new Promise((resolve, reject) => {
    if (!deviceId) return reject(new Error('No scanner device specified'));
    const file = path.join(SCAN_DIR, `scan-${Date.now()}.pdf`);
    if (isDemoScanner(deviceId)) {
      return setTimeout(() => {
        try { fs.writeFileSync(file, jpegsToPdf([demoScanPage('Color')], 200)); setScanOwner(path.basename(file), username); resolve(path.basename(file)); }
        catch (e) { reject(e); }
      }, 2500);
    }
    const args = ['-d', deviceId, '--format=pdf', '-o', file];
    if (source && source !== 'Flatbed') args.push('--source', source);
    execFile('scanimage', args, { timeout: 120000 }, (err, stdout, stderr) => {
      if (err) return reject(new Error(stderr || err.message));
      setScanOwner(path.basename(file), username);
      resolve(path.basename(file));
    });
  });
}

// ── API routes ────────────────────────────────────────────────────────────────
app.use(express.json());

// Printers CRUD
// Every page lists printers in one order: the default printer first, then the rest as added.
// The default comes from CUPS (lpstat), remembered for 30 seconds.
let defaultCache = { at: 0, name: '' };
async function defaultPrinterName() {
  if (Date.now() - defaultCache.at < 30000) return defaultCache.name;
  const name = (await getCupsPrinterDetail()).defaultPrinter || '';
  defaultCache = { at: Date.now(), name };
  return name;
}
const defaultFirst = (list, def, nameOf = p => p.name) => {
  if (!def) return list;
  const i = list.findIndex(p => sameQueue(nameOf(p), def));
  return i > 0 ? [list[i], ...list.slice(0, i), ...list.slice(i + 1)] : list;
};
async function printersFor(req) {
  const allowed = allowedPrinterObjs(req.user);
  const c = liveCache();
  let data = c.data || [];
  if (allowed) { const ids = new Set(allowed.map(p=>p.id)); data = data.filter(p=>ids.has(p.id)); }
  // Alert email addresses are for admins only.
  if (req.user.role !== 'admin') data = data.map(({ emailTo, emailAlerts, ...p }) => p);
  return { ...c, data: defaultFirst(data, await defaultPrinterName()) };
}
app.get('/api/printers', async (req,res) => res.json(await printersFor(req)));
app.get('/api/printers/refresh', async (req,res) => {
  await refreshAll();
  res.json(await printersFor(req));
});
app.post('/api/printers', async (req,res) => {
  const {name,ip,brand,location,community,autoProvision,emailTo,emailAlerts}=req.body;
  if (!name||!ip) return res.status(400).json({error:'name and ip required'});
  const id=Date.now();
  PRINTERS.push({id,name,ip,brand:brand||'generic',location:location||'',community:community||'public',
    ...(emailTo !== undefined ? { emailTo: cleanEmails(emailTo), emailAlerts: cleanEmailAlerts(emailAlerts) } : {})});
  savePrinters(); refreshAll();
  if (autoProvision) {
    const provision = await autoProvisionPrinter(name, ip);
    return res.json({ok:true, id, provision});
  }
  res.json({ok:true,id});
});
const demoLocked = (req,res,next) => String(req.params.id).startsWith('demo-')
  ? res.status(400).json({error:"Demo printers can't be changed. Turn off demo mode in Settings to remove them."}) : next();
app.put('/api/printers/:id', demoLocked, async (req,res) => {
  const idx=PRINTERS.findIndex(p=>p.id===Number(req.params.id));
  if (idx===-1) return res.status(404).json({error:'not found'});
  const {autoProvision, ...rest} = req.body;
  if ('parts' in rest) rest.parts = cleanParts(rest.parts) || {};
  if ('emailTo' in rest) rest.emailTo = cleanEmails(rest.emailTo);
  if ('emailAlerts' in rest) rest.emailAlerts = cleanEmailAlerts(rest.emailAlerts);
  const before = PRINTERS[idx];
  PRINTERS[idx]={...PRINTERS[idx],...rest,id:PRINTERS[idx].id,alertsEnabled:rest.alertsEnabled!==undefined?rest.alertsEnabled:PRINTERS[idx].alertsEnabled};
  const now = PRINTERS[idx];
  // Show the saved settings right away, before the next poll finishes (else reopening Edit shows the old ones).
  { const ci = cache.data.findIndex(x => x.id === PRINTERS[idx].id); if (ci >= 0) cache.data[ci] = { ...cache.data[ci], ...PRINTERS[idx] }; }
  savePrinters(); refreshAll();
  const queue = await syncCupsQueue(before, now);
  if (queue && !queue.ok) console.warn('Could not update the print queue for ' + now.name + ': ' + queue.error);
  if (autoProvision) {
    const provision = await autoProvisionPrinter(now.name, now.ip, [before.name]);
    return res.json({ok:true, provision});
  }
  // A new address or name still has to reach the scanner, if this printer has one set up.
  if ((before.ip !== now.ip || before.name !== now.name) && hasAirscanEntry(before.name))
    await provisionSaneAirscan(now.name, now.ip, [before.name]);
  res.json({ok:true, ...(queue && !queue.ok ? {queueError: queue.error} : {})});
});
app.delete('/api/printers/:id', demoLocked, async (req,res) => {
  const gone = PRINTERS.find(p=>p.id===Number(req.params.id));
  if (gone) { removeSaneAirscan([gone.name]); await removeCupsQueue(gone.name); }
  PRINTERS=PRINTERS.filter(p=>p.id!==Number(req.params.id));
  cache.data=cache.data.filter(p=>p.id!==Number(req.params.id));
  savePrinters(); res.json({ok:true});
});

// Print jobs
app.get('/api/cups/printers', async (req,res) => {
  let list = await listCupsPrinters();
  const allowed = allowedPrinterObjs(req.user);
  if (allowed) {
    const names = new Set(allowed.map(p=>queueKey(p.name)));
    list = list.filter(name => names.has(queueKey(name)));
  }
  // The default printer, when this person may use it, so print screens can start on it.
  const def = (await getCupsPrinterDetail()).defaultPrinter || '';
  res.json({printers:defaultFirst(list, def, n => n), defaultPrinter: list.find(n => sameQueue(n, def)) || ''});
});
app.get('/api/cups/jobs', async (req,res) => {
  let jobs = await getJobStatus();
  const allowed = allowedPrinterObjs(req.user);
  if (allowed) {
    const names = new Set(allowed.map(p=>queueKey(p.name)));
    jobs = jobs.filter(j => names.has(queueKey(j.printer)));
  }
  jobs = await annotateJobStatuses(jobs);
  res.json({jobs});
});
// Poll a single job (used by the Print page to show live status after sending)
app.get('/api/cups/jobs/:jobId/status', async (req,res) => {
  const jobId = req.params.jobId;
  const active = await annotateJobStatuses(await getJobStatus());
  const found = active.find(j=>j.id===jobId);
  if (found) return res.json({status: found.status, job: found});
  const completed = await getCompletedJobs();
  const foundC = completed.find(j=>j.id===jobId);
  if (foundC) return res.json({status:'completed', job: foundC});
  res.json({status:'unknown'});
});
app.post('/api/print', upload.single('file'), async (req,res) => {
  if (!req.file) return res.status(400).json({error:'No file uploaded'});
  const {printer, copies} = req.body;
  let {duplex, color, quality} = req.body;
  const pageRanges = normalizePageRanges(req.body.pages);
  if (pageRanges === null) { try{fs.unlinkSync(req.file.path);}catch{} return res.status(400).json({error:'Pages should look like 1-3, 5'}); }
  if (!printer) { try{fs.unlinkSync(req.file.path);}catch{} return res.status(400).json({error:'printer name required'}); }
  if (!isPrinterNameAllowed(req.user, printer)) {
    try{fs.unlinkSync(req.file.path);}catch{}
    return res.status(403).json({error:'Not permitted to print to this printer'});
  }
  let conv = null, repDir = null;
  try {
    let toPrint = req.file.path;
    if (OFFICE_EXT.test(req.file.originalname) && !isDemoName(printer)) { conv = await convertToPdf(req.file.path); toPrint = conv.pdfPath; }
    // Leave out choices this printer can't do, rather than letting CUPS fail or ignore them oddly.
    const caps = await printerCaps(printer);
    if (!caps.duplex) duplex = 'none';
    if (!caps.color && color === 'color') color = '';
    if (!caps.quality.includes(quality)) quality = '';
    let n = Math.min(99, Math.max(1, parseInt(copies,10) || 1)), ranges = pageRanges;
    if (!isDemoName(printer)) {
      try {
        const rep = await repeatPdfPages(toPrint, n, ranges, duplex);
        if (rep) { repDir = rep.dir; toPrint = rep.path; n = 1; ranges = ''; }
      } catch (e) { if (/not in this document/.test(e.message)) throw e; /* otherwise let CUPS do it */ }
    }
    const exact = req.body.exactSize === '1';
    const result = await printFile(toPrint, printer, n, duplex||'none', color||'', req.file.originalname, ranges, quality, exact, caps.paper);
    if (result.jobId) rememberJobOwner(result.jobId, req.user.username, req.file.originalname);
    res.json({ok:true,...result});
  } catch(e) {
    res.status(500).json({error:e.message});
  } finally {
    try { fs.unlinkSync(req.file.path); } catch {}
    if (conv) { try { fs.rmSync(conv.cleanupDir, {recursive:true, force:true}); } catch {} }
    if (repDir) { try { fs.rmSync(repDir, {recursive:true, force:true}); } catch {} }
  }
});

// What changed in recent updates, in plain words (changelog.json, newest first).
app.get('/api/changelog', (req,res) => {
  if (req.user.role !== 'admin') return res.status(403).json({error:'Forbidden'});
  try { res.json({entries: JSON.parse(fs.readFileSync(path.join(__dirname, 'changelog.json'), 'utf8')).slice(0, 10)}); }
  catch { res.json({entries: []}); }
});

app.get('/api/print/options', async (req,res) => {
  const name = String(req.query.printer || '');
  if (!name || !isPrinterNameAllowed(req.user, name)) return res.status(403).json({error:"You can't use this printer"});
  res.json(await printerCaps(name));
});

// Scans
app.get('/api/scans', (req,res) => res.json({scans:listScansFor(req.user), ...(req.user.role === 'admin' ? {dir:SCAN_DIR} : {})}));
app.get('/api/scans/download/:name', (req,res) => {
  const name = path.basename(req.params.name);
  const full = path.join(SCAN_DIR, name);
  // Someone else's scan looks exactly like a missing one.
  if (!canSeeScan(req.user, name) || !fs.existsSync(full)) return res.status(404).json({error:'not found'});
  res.download(full);
});
app.delete('/api/scans/:name', (req,res) => {
  const name = path.basename(req.params.name);
  const full = path.join(SCAN_DIR, name);
  if (!canSeeScan(req.user, name)) return res.status(404).json({error:'not found'});
  try { fs.unlinkSync(full); setScanOwner(name, null); res.json({ok:true}); }
  catch { res.status(500).json({error:'could not delete'}); }
});
function deviceMatchesAllowed(deviceId, allowed) {
  if (!allowed) return true; // unrestricted
  if (!deviceId) return false;
  return allowed.some(p => p.ip && deviceId.includes(p.ip));
}
app.get('/api/scans/devices', async (req,res) => {
  let devices = await listScanDevices(req.query.refresh === '1');
  const allowed = allowedPrinterObjs(req.user);
  if (allowed) devices = devices.filter(d => deviceMatchesAllowed(d.id, allowed));
  res.json({devices});
});
app.post('/api/scans/trigger', async (req,res) => {
  const { device, source } = req.body || {};
  const allowed = allowedPrinterObjs(req.user);
  if (allowed && !deviceMatchesAllowed(device, allowed)) {
    return res.status(403).json({error:'Not permitted to scan from this device'});
  }
  try { const name = await triggerScan(device, source, req.user.username); res.json({ok:true, name}); }
  catch(e) { res.status(500).json({error:e.message}); }
});

// Samba setup helper — returns config snippet
app.get('/api/samba-config', (_req,res) => {
  const conf=`[scans]\n   path = ${SCAN_DIR}\n   browseable = yes\n   read only = no\n   guest ok = yes\n   create mask = 0777\n   directory mask = 0777`;
  res.json({config:conf, dir:SCAN_DIR});
});

// Settings + Telegram
// The SMTP password is never sent back to the page; saving with it blank keeps the old one.
const publicSettings = () => ({ ...SETTINGS, email: { ...DEFAULT_SETTINGS.email, ...(SETTINGS.email||{}), pass:'', hasPass: !!(SETTINGS.email && SETTINGS.email.pass) } });
app.get('/api/settings', (_req,res) => res.json(publicSettings()));
app.post('/api/settings', (req,res) => {
  const em = req.body.email ? { ...req.body.email } : null;
  if (em) { delete em.hasPass; if (!em.pass) delete em.pass; if (em.clearPass) { em.pass = ''; } delete em.clearPass;
    if ('port' in em) em.port = Number(em.port) || 587;
    if ('security' in em && !['starttls','ssl','none'].includes(em.security)) em.security = 'starttls'; }
  SETTINGS = {...SETTINGS, ...req.body,
    telegram:{...SETTINGS.telegram, ...(req.body.telegram||{})},
    network:{...SETTINGS.network, ...(req.body.network||{})},
    email:{...DEFAULT_SETTINGS.email, ...(SETTINGS.email||{}), ...(em||{})}};
  if (req.body.demoMode !== undefined) { SETTINGS.demoMode = !!req.body.demoMode; if (!SETTINGS.demoMode) resetDemo(); }
  saveSettings();
  res.json({ok:true, settings:publicSettings()});
});
app.post('/api/settings/test-telegram', async (req,res) => {
  const {botToken, chatId} = req.body;
  const r = await sendTelegram('✅ Spool test message — Telegram alerts are working.', botToken, chatId);
  if (r && r.ok) res.json({ok:true});
  else res.status(400).json({ok:false, error:(r&&(r.description||r.error))||'Failed to send'});
});
// The test email: one example of each alert Spool can email, using a real printer and
// cartridge where there is one, so it shows what would really arrive.
function sampleAlertsEmail() {
  const live = (liveCache().data || []).filter(p => p && p.name);
  const p = live.find(x => (x.toners || []).some(t => t.buy)) || live[0] || { name:'Office Printer', ip:'192.168.1.50' };
  const tn0 = (p.toners || []).find(t => t.buy) || (p.toners || [])[0];
  const tn = { name: tn0 ? tn0.name : 'Black ink', pct: 12, pagesLeft: 40, buy: tn0 ? tn0.buy : null };
  const tr = { name: ((p.trays || []).find(t => !t.unsupported) || {}).name || 'Tray 1' };
  const a = { desc: 'Paper jam', severity: 'Warning' };
  const parts = [
    ['Low ink or toner', 'Once per cartridge, when it drops below the low level set in Settings.', MAIL.toner(p, tn)],
    ['Out of paper', 'Once per tray, when it runs empty.', MAIL.tray(p, tr)],
    ['Jams, open doors and errors', 'When the printer reports a new problem. Examples: paper jam, door open, cartridge missing.', MAIL.jams(p, a)],
    ['Printer offline', "When Spool can't reach the printer for a few minutes in a row.", MAIL.offline(p)],
    ['Back online', 'After an offline email, once the printer is reachable again.', MAIL.online(p)],
  ];
  const line = '-'.repeat(40);
  return 'Email from Spool is working.\n\n'
    + 'Below is an example of each alert Spool can email. These are only examples: nothing is wrong with ' + p.name + '.\n'
    + 'Each printer chooses who gets its alerts, and which ones, in Edit printer → Email alerts to.\n\n'
    + parts.map(([title, when, [subj, body]], i) => `${line}\n${i + 1}. ${title}\n${when}\n${line}\nSubject: ${subj}\n\n${body}`).join('\n\n\n')
    + '\n\n\n' + line + '\nEvery alert ends with:' + mailFooter(p).replace(/^\n+/, '\n');
}
app.post('/api/settings/test-email', async (req,res) => {
  const to = cleanEmails(req.body.to);
  if (!to.length) return res.status(400).json({ ok:false, error:'Enter an email address to send the test to' });
  const r = await sendEmail(to, 'Spool test email: examples of every alert', sampleAlertsEmail());
  if (r.ok) res.json({ ok:true }); else res.status(400).json(r);
});

// SNMP subnet discovery
app.get('/api/discover/snmp', async (req,res) => {
  const cidr = req.query.cidr || SETTINGS.network.scanSubnet || guessLocalSubnet();
  const community = req.query.community || 'public';
  try {
    const found = await discoverSnmpDevices(cidr, community);
    const existingIps = new Set(PRINTERS.map(p=>p.ip));
    res.json({cidr, results: found.map(f=>({...f, alreadyAdded: existingIps.has(f.ip)}))});
  } catch(e) { res.status(500).json({error:e.message}); }
});
app.get('/api/discover/subnet-guess', (_req,res) => res.json({cidr: guessLocalSubnet()}));

// CUPS network discovery (lpinfo) + one-click add via lpadmin
app.get('/api/cups/discover', async (_req,res) => {
  try { res.json({found: await lpinfoDiscover()}); }
  catch(e) { res.status(500).json({error:e.message}); }
});
app.post('/api/cups/discover/add', async (req,res) => {
  const {name, uri} = req.body;
  if (!name||!uri) return res.status(400).json({error:'name and uri required'});
  try { const finalName = await lpadminAddPrinter(name, uri); res.json({ok:true, name:finalName}); }
  catch(e) { res.status(500).json({error:e.message}); }
});

// CUPS job management
app.get('/api/cups/jobs/history', async (req,res) => {
  let jobs = await getCompletedJobs();
  const allowed = allowedPrinterObjs(req.user);
  if (allowed) {
    const names = new Set(allowed.map(p=>queueKey(p.name)));
    jobs = jobs.filter(j => names.has(queueKey(j.printer)));
  }
  res.json({jobs});
});
app.post('/api/cups/jobs/:jobId/cancel', async (req,res) => {
  // Regular users may only cancel jobs they sent themselves.
  if (req.user.role !== 'admin' && jobOwners.get(req.params.jobId) !== req.user.username)
    return res.status(403).json({error:'You can only cancel your own print jobs'});
  try { await cancelJob(req.params.jobId); res.json({ok:true}); }
  catch(e) { res.status(500).json({error:e.message}); }
});

// CUPS printer management
app.get('/api/cups/printers/detail', async (_req,res) => res.json(await getCupsPrinterDetail()));
app.post('/api/cups/printers/:name/pause', async (req,res) => {
  try { await setPrinterEnabled(req.params.name, false); res.json({ok:true}); }
  catch(e) { res.status(500).json({error:e.message}); }
});
app.post('/api/cups/printers/:name/resume', async (req,res) => {
  try { await setPrinterEnabled(req.params.name, true); res.json({ok:true}); }
  catch(e) { res.status(500).json({error:e.message}); }
});
app.post('/api/cups/printers/:name/default', async (req,res) => {
  try { await setDefaultPrinter(req.params.name); res.json({ok:true}); }
  catch(e) { res.status(500).json({error:e.message}); }
});

// ── Simple mode: plain-language printer status ────────────────────────────────
// Matches each CUPS queue to its SNMP-monitored printer by name (the same convention the
// rest of Spool uses) and turns the raw state into one short sentence plus a hint.
function describePrinter(queueName, cupsState) {
  const d = describeQueue(queueName, cupsState);
  if (isDemoName(queueName)) d.hint = (d.hint ? d.hint + ' ' : '') + 'This is a demo printer, so nothing really prints.';
  return d;
}
function describeQueue(queueName, cupsState) {
  const snmpP = (liveCache().data||[]).find(p => sameQueue(p.name, queueName));
  const st = String(cupsState||'').toLowerCase();
  const out = (level, title, hint, steps) => ({ level, title, hint: hint||'', ...(steps ? { steps } : {}) });
  // CUPS also pauses a printer by itself after it fails to reach it, so people can turn it back on.
  if (st.includes('disabled')) return { ...out('bad', 'The printer is paused', 'Nothing will print until it is turned back on.'), paused: true };
  if (snmpP && snmpP.online === false && !snmpP.snmpError)
    return out('bad', 'The printer seems to be turned off', 'Spool cannot reach it.', [
      'Make sure the printer is plugged in and switched on. Its power light should be lit.',
      'If it is asleep, press any button on the printer to wake it up.',
      'Look at the Wi-Fi light on the printer. If it is off or blinking, turn the printer off, wait 10 seconds, and turn it back on.',
      'Wait a minute, then tap Check again.',
    ]);
  const alerts = (snmpP && snmpP.alerts) || [];
  const has = re => alerts.some(a => re.test(a.desc||''));
  if (has(/jam/i)) return out('bad', 'Paper is stuck in the printer', 'Gently open the printer and pull out any stuck paper.', [
      'Turn the printer off.',
      'Open the front door or the top lid.',
      'Hold the stuck paper with both hands and pull it out slowly. Check for small torn pieces too.',
      'Close everything and turn the printer back on.',
    ]);
  if (has(/cover|door|open/i)) return out('bad', 'A door on the printer is open', 'Close all the doors and lids on the printer.', [
      'Look for a lid or door that is not fully closed, including the ink door at the front.',
      'Push each one shut until it clicks.',
    ]);
  if (has(/paper out|out of paper|tray empty|no paper|load paper|paper empty|input tray/i))
    return out('bad', 'The printer is out of paper', 'Put more paper in the paper tray.', [
      'Open the paper tray.',
      'Put in a stack of plain paper and slide the guides against its edges.',
      'Close the tray. If the printer shows a message, press OK.',
    ]);
  if (has(/(toner|ink|cartridge|supply).*(empty|replace|out)|marker supply empty/i)) {
    const empty = ((snmpP && snmpP.toners) || []).filter(t => !t.unknown && t.pct <= 5 && t.buy);
    const parts = [...new Set(empty.map(t => t.buy.part))];
    return out('bad', 'The printer is out of ink', 'The ink or toner needs replacing.', [
      'Open the ink door on the printer.',
      parts.length ? 'Take out the empty cartridge and put in a new ' + parts.join(' and ') + '.' : 'Take out the empty cartridge and put in a new one.',
      'Close the door. The printer may print a page to line up the new ink.',
    ]);
  }
  if (st.includes('printing') || (snmpP && snmpP.status === 'Printing')) return out('busy', 'The printer is busy printing', '');
  const lowOnes = snmpP ? (snmpP.toners||[]).filter(t => !t.unknown && t.pct < ((SETTINGS.telegram&&SETTINGS.telegram.tonerThreshold)||20)) : [];
  if (lowOnes.length) {
    const left = Math.min(...lowOnes.map(t => t.pagesLeft || Infinity));
    return out('ok', 'The printer is ready', 'Ink is getting low, but you can still print.' + (isFinite(left) ? ` About ${left.toLocaleString('en-US')} pages left.` : ''));
  }
  return out('ok', 'The printer is ready', '');
}
const prettyName = n => String(n).replace(/[_-]+/g,' ').replace(/\s+/g,' ').trim();
// Supply names in everyday words, with the part number to buy kept apart:
// "Black Cartridge HP CF230A" -> "Black cartridge" + "HP CF230A".
function plainSupply(n) {
  const raw = String(n||'');
  const m = raw.match(/\b(HP\s+[A-Z0-9]{3,}|(?:TN|DR|LC)-?\d{3,4}[A-Z]{0,3})\b/i);
  const part = m && !/unknown/i.test(m[1]) ? m[1].toUpperCase().replace(/^HP\s+/, 'HP ') : '';
  let name = raw.replace(m ? m[1] : '', '').replace(/\bHP unknown\b/i, '').replace(/\s+/g, ' ').trim();
  name = name ? name[0].toUpperCase() + name.slice(1).toLowerCase() : 'Ink';
  return { name, part };
}
// Ink and paper for simple mode, from the same status the dashboard shows.
function simpleSupplies(queueName) {
  const sp = (liveCache().data||[]).find(p => sameQueue(p.name, queueName));
  if (!sp || !sp.online) return null;
  return {
    inks: (sp.toners||[]).map(t => ({ ...plainSupply(t.name), ...(t.buy ? { part: t.buy.part, alt: t.buy.alt, buyUrl: t.buy.url } : {}), pct: t.pct, color: t.color, pagesLeft: t.pagesLeft || null,
      unknown: !!t.unknown, levelUnknown: !!t.levelUnknown })),
    paper: (sp.trays||[]).filter(t => !t.unsupported && t.pct != null).map(t => ({ name: t.name, pct: t.pct })),
  };
}
app.get('/api/simple/status', async (req,res) => {
  const detail = await getCupsPrinterDetail();
  let list = detail.printers || [];
  const allowed = allowedPrinterObjs(req.user);
  if (allowed) {
    const names = new Set(allowed.map(p=>queueKey(p.name)));
    list = list.filter(p => names.has(queueKey(p.name)));
  }
  const pref = req.user.simplePrinter || '';
  // A preferred printer, if set and still available, is the only one shown.
  if (pref && list.some(p => sameQueue(p.name, pref)))
    list = list.filter(p => sameQueue(p.name, pref));
  // Their own prints still waiting, which they can stop; other people's only as a count.
  const waiting = (await annotateJobStatuses(await getJobStatus())).filter(j => list.some(p => sameQueue(p.name, j.printer)));
  const mine = waiting.filter(j => jobOwners.get(j.id) === req.user.username);
  res.json({
    name: req.user.displayName || req.user.username,
    officeSupported: !!SOFFICE,
    printers: defaultFirst(list, detail.defaultPrinter).map(p => ({ name: p.name, label: prettyName(p.name), isDefault: p.name === detail.defaultPrinter,
      ...describePrinter(p.name, p.state), supplies: simpleSupplies(p.name) })),
    jobs: mine.map(j => ({ id: j.id, title: jobTitles.get(j.id) || 'Your print', status: j.status, printer: j.printer })),
    othersWaiting: waiting.length - mine.length,
  });
});

// Anyone may turn a paused printer they're allowed to use back on (not pause it).
app.post('/api/simple/resume', express.json(), async (req,res) => {
  const name = String((req.body && req.body.printer) || '');
  if (!name || !isPrinterNameAllowed(req.user, name)) return res.status(403).json({error:"You can't use this printer"});
  try {
    await setPrinterEnabled(name, true);
    if (!isDemoName(name)) await runCmd('cupsaccept', [name]); // in case it also stopped taking new prints
    res.json({ok:true});
  } catch(e) { res.status(500).json({error:e.message}); }
});

// ── Simple mode: scan page by page, then save as one PDF ──────────────────────
// Pages wait in a per-user folder until "Done", which turns them into a PDF in the
// scan folder owned by that user. Only one scan per user runs at a time.
const SCAN_DPI = 200, MAX_SCAN_PAGES = 30;
const scanBusy = new Set();
const pendingDir = user => path.join(UPLOAD_DIR, 'scan-pages', crypto.createHash('sha256').update(user.username).digest('hex').slice(0, 16));
const pendingPages = user => { try { return fs.readdirSync(pendingDir(user)).filter(f => /^p\d+\.jpg$/.test(f)).sort(); } catch { return []; } };
const clearPending = user => { try { fs.rmSync(pendingDir(user), { recursive: true, force: true }); } catch {} };
// The scanner on this person's printer: limited to printers they may use, preferring
// the one simple mode always prints to.
async function pickScanner(user) {
  let devices = await listScanDevices(false);
  const allowed = allowedPrinterObjs(user);
  if (allowed) devices = devices.filter(d => deviceMatchesAllowed(d.id, allowed));
  const pref = user.simplePrinter && allPrinters().find(p => sameQueue(p.name, user.simplePrinter));
  return (pref && pref.ip && devices.find(d => d.id.includes(pref.ip))) || devices[0] || null;
}
app.get('/api/simple/scanner', async (req,res) => {
  const d = await pickScanner(req.user);
  const pages = pendingPages(req.user);
  // "last" lets the page pick up an unfinished scan, e.g. after a phone reloaded it.
  res.json({ scanner: d ? { label: d.label } : null, pages: pages.length, last: pages.length ? pages[pages.length-1].replace(/\.jpg$/, '') : null });
});
app.post('/api/simple/scan/page', async (req,res) => {
  const user = req.user;
  if (scanBusy.has(user.username)) return res.status(409).json({error:'A scan is already running'});
  if (pendingPages(user).length >= MAX_SCAN_PAGES) return res.status(400).json({error:'That is the most pages one scan can hold. Tap Done to save them.'});
  const dev = await pickScanner(user);
  if (!dev) return res.status(404).json({error:'No scanner found'});
  const dir = pendingDir(user);
  fs.mkdirSync(dir, { recursive: true });
  const id = 'p' + Date.now();
  const file = path.join(dir, id + '.jpg');
  const mode = (req.body && req.body.color) === 'gray' ? 'Gray' : 'Color';
  scanBusy.add(user.username);
  if (isDemoScanner(dev.id)) {
    return setTimeout(() => {
      scanBusy.delete(user.username);
      try { fs.writeFileSync(file, demoScanPage(mode)); res.json({ ok:true, id, pages: pendingPages(user).length }); }
      catch (e) { res.status(500).json({error:e.message}); }
    }, 2500);
  }
  execFile('scanimage', ['-d', dev.id, '--format=jpeg', '--resolution', String(SCAN_DPI), '--mode', mode, '-o', file], { timeout: 120000 }, (err, _o, stderr) => {
    scanBusy.delete(user.username);
    if (err || !fs.existsSync(file)) { try { fs.unlinkSync(file); } catch {} return res.status(500).json({error:(stderr||'').trim() || (err && err.message) || 'Scan failed'}); }
    res.json({ ok:true, id, pages: pendingPages(user).length });
  });
});
app.get('/api/simple/scan/page/:id', (req,res) => {
  const id = String(req.params.id);
  if (!/^p\d+$/.test(id)) return res.status(404).end();
  const file = path.join(pendingDir(req.user), id + '.jpg');
  if (!fs.existsSync(file)) return res.status(404).end();
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(file);
});
app.delete('/api/simple/scan/page/:id', (req,res) => {
  const id = String(req.params.id);
  if (/^p\d+$/.test(id)) { try { fs.unlinkSync(path.join(pendingDir(req.user), id + '.jpg')); } catch {} }
  res.json({ ok:true, pages: pendingPages(req.user).length });
});
app.delete('/api/simple/scan', (req,res) => { clearPending(req.user); res.json({ok:true}); });
app.post('/api/simple/scan/finish', (req,res) => {
  const user = req.user, pages = pendingPages(user);
  if (!pages.length) return res.status(400).json({error:'Nothing has been scanned yet'});
  try {
    const pdf = jpegsToPdf(pages.map(f => fs.readFileSync(path.join(pendingDir(user), f))), SCAN_DPI);
    const stamp = new Date().toISOString().replace(/[-:]/g,'').replace('T','-').slice(0,15);
    const name = 'scan-' + stamp + '-' + crypto.randomBytes(2).toString('hex') + '.pdf';
    fs.writeFileSync(path.join(SCAN_DIR, name), pdf);
    setScanOwner(name, user.username);
    clearPending(user);
    res.json({ ok:true, name, pages: pages.length });
  } catch (e) { res.status(500).json({error:e.message}); }
});

// Remembers who sent each job so regular users can cancel their own prints.
const jobOwners = new Map(), jobTitles = new Map();
function rememberJobOwner(jobId, username, title) {
  jobOwners.set(jobId, username);
  jobFirstSeen.set(jobId, Date.now());
  if (title) jobTitles.set(jobId, String(title).slice(0, 120));
  if (jobOwners.size > 500) { const k = jobOwners.keys().next().value; jobOwners.delete(k); jobTitles.delete(k); }
}


// ── Stuck prints ────────────────────────────────────────────────────────────
// A print still waiting after SETTINGS.stuckJobHours (printer off, unreachable, out of
// paper...) is cancelled, so it doesn't block the ones behind it or come out hours later
// by surprise. Whoever sent it sees a note the next time they open Spool; admins also get
// a Telegram message. Wait times are counted from when Spool first saw the job.
const jobFirstSeen = new Map();
const NOTICES_FILE = dataPath('job-notices.json');
let jobNotices = {};
try { jobNotices = JSON.parse(fs.readFileSync(NOTICES_FILE, 'utf8')) || {}; } catch {}
function addNotice(username, n) {
  const list = (jobNotices[username] = (jobNotices[username] || []).filter(x => Date.now() - x.at < 14 * 864e5));
  list.push({ ...n, at: Date.now() });
  if (list.length > 10) list.splice(0, list.length - 10);
  try { writeJson(NOTICES_FILE, jobNotices); } catch {}
}
const hoursText = h => h < 1 ? (Math.round(h * 60) === 1 ? '1 minute' : Math.round(h * 60) + ' minutes') : (h === 1 ? '1 hour' : (Math.round(h * 10) / 10) + ' hours');
async function clearStuckJobs() {
  const hours = Number(SETTINGS.stuckJobHours);
  const jobs = (await getJobStatus()).filter(j => !j.demo && j.printer);
  const now = Date.now(), live = new Set(jobs.map(j => j.id));
  for (const id of jobFirstSeen.keys()) if (!live.has(id)) jobFirstSeen.delete(id);
  for (const j of jobs) {
    if (!jobFirstSeen.has(j.id)) { jobFirstSeen.set(j.id, now); continue; }
    if (!(hours > 0) || now - jobFirstSeen.get(j.id) < hours * 3600e3) continue;
    try { await cancelJob(j.id); } catch (e) { console.warn('[stuck] could not cancel', j.id, e.message); continue; }
    jobFirstSeen.delete(j.id);
    const owner = jobOwners.get(j.id), title = jobTitles.get(j.id) || 'A print', printer = prettyName(j.printer);
    const why = describeQueue(j.printer, ((await getCupsPrinterDetail()).printers || []).find(p => sameQueue(p.name, j.printer))?.state);
    console.log('[stuck] cancelled', j.id, 'after', hoursText(hours), owner ? 'for ' + owner : '');
    if (owner) addNotice(owner, { title, printer, waited: hoursText(hours), reason: why.level === 'bad' ? why.title : '' });
    if (SETTINGS.telegram.enabled) sendTelegram(`🧹 Cancelled <b>${esc(title)}</b> on ${esc(printer)}${owner ? ' (from ' + esc(owner) + ')' : ''}: it waited more than ${hoursText(hours)}.`);
  }
}
setInterval(() => clearStuckJobs().catch(e => console.warn('[stuck]', e.message)), 60000).unref();
app.get('/api/notices', (req, res) => res.json({ notices: jobNotices[req.user.username] || [] }));
app.post('/api/notices/dismiss', (req, res) => {
  if (jobNotices[req.user.username]) { delete jobNotices[req.user.username]; try { writeJson(NOTICES_FILE, jobNotices); } catch {} }
  res.json({ ok: true });
});

// ── Printer tools (Details drawer) ──────────────────────────────────────────
// The CUPS queue for a dashboard printer, whether it can take a head-cleaning command, and
// the printer's own web page (reachable from the same network, or over Tailscale).
async function printerTools(p) {
  const queues = ((await getCupsPrinterDetail()).printers || []).map(q => q.name);
  const queue = queues.find(n => sameQueue(n, p.name)) || '';
  let canClean = false;
  if (isDemoName(p.name)) canClean = !!queue;
  else if (queue) { try { canClean = /^\*cupsCommands:.*\bClean\b/mi.test(fs.readFileSync('/etc/cups/ppd/' + queue + '.ppd', 'utf8')); } catch {} }
  return { queue, canClean, webUrl: p.ip && !p.demo ? 'http://' + p.ip + '/' : '' };
}
const findPrinter = id => allPrinters().find(x => String(x.id) === String(id));
app.get('/api/printers/:id/tools', async (req, res) => {
  const p = findPrinter(req.params.id);
  if (!p) return res.status(404).json({ error: 'not found' });
  res.json(await printerTools(p));
});
app.post('/api/printers/:id/clean', async (req, res) => {
  const p = findPrinter(req.params.id);
  if (!p) return res.status(404).json({ error: 'not found' });
  const tools = await printerTools(p);
  if (!tools.canClean) return res.status(400).json({ error: 'This printer does not accept a cleaning command from Spool. Use its own web page or the menu on the printer.' });
  if (isDemoName(p.name)) return res.json({ ok: true });
  const f = path.join(os.tmpdir(), 'spool-clean-' + Date.now() + '.cmd');
  try {
    fs.writeFileSync(f, '#CUPS-COMMAND\nClean all\n');
    await runOut('lp', ['-d', tools.queue, '-t', 'Clean print heads', '-o', 'document-format=application/vnd.cups-command', f]);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
  finally { fs.rm(f, { force: true }, () => {}); }
});

// ── PWA manifest + service worker ────────────────────────────────────────────
app.get('/manifest.json', (_req,res) => {
  res.json({
    name:'Spool', short_name:'Spool', start_url:'/',
    display:'standalone', background_color:'#f6f7f9', theme_color:'#4f46e5',
    description:'Print, scan and keep an eye on your printers',
    icons:[
      {src:'/assets/icon-192.png', sizes:'192x192', type:'image/png', purpose:'any'},
      {src:'/assets/icon-512.png', sizes:'512x512', type:'image/png', purpose:'any'},
      {src:'/assets/icon-maskable-512.png', sizes:'512x512', type:'image/png', purpose:'maskable'},
      {src:'/assets/icon.svg', sizes:'any', type:'image/svg+xml', purpose:'any'}
    ],
    // Android: lets the installed app appear in the Share menu. The service worker
    // receives the file, so it never has to be stored on the server.
    share_target:{ action:'/share', method:'POST', enctype:'multipart/form-data',
      params:{ files:[{ name:'file', accept:['application/pdf','image/*','text/plain','.doc','.docx','.odt','.rtf','.xls','.xlsx','.ods','.ppt','.pptx','.odp'] }] } }
  });
});
// Only reached when the service worker isn't running yet; the shared file can't be kept, so start fresh.
app.post('/share', (_req,res) => res.redirect(303, '/'));
app.get('/sw.js', (_req,res) => {
  res.setHeader('Content-Type','application/javascript');
  res.setHeader('Cache-Control','no-cache');
  res.send(`
// Only static assets are cached; pages and API calls always go to the network
// (a page cache could show one user's screen to another on a shared device).
const CACHE='spool-${BUILD}', SHARE='spool-share';
self.addEventListener('install',()=>self.skipWaiting());
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==CACHE&&k!==SHARE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{
  const u=new URL(e.request.url);
  // "Share to Print": keep the shared file in this phone's cache and open the print screen with it.
  if(e.request.method==='POST'&&u.pathname==='/share'){
    e.respondWith((async()=>{
      try{
        const files=(await e.request.formData()).getAll('file').filter(f=>f&&f.size).slice(0,20);
        if(files.length){
          const c=await caches.open(SHARE);
          for(const k of await c.keys())await c.delete(k);
          for(let i=0;i<files.length;i++){
            const f=files[i];
            await c.put('/shared-file-'+i,new Response(f,{headers:{'Content-Type':f.type||'application/octet-stream','X-File-Name':encodeURIComponent(f.name||'Shared file'),'X-Order':String(i)}}));
          }
          return Response.redirect('/?shared=1',303);
        }
      }catch(err){}
      return Response.redirect('/',303);
    })());
    return;
  }
  if(e.request.method!=='GET')return;
  if(!new URL(e.request.url).pathname.startsWith('/assets/'))return;
  e.respondWith(fetch(e.request).then(r=>{
    const clone=r.clone();
    caches.open(CACHE).then(c=>c.put(e.request,clone));
    return r;
  }).catch(()=>caches.match(e.request)));
});
  `);
});

app.listen(PORT, '0.0.0.0', () => {
  console.log('=======================================');
  console.log('  Spool -> http://0.0.0.0:'+PORT);
  console.log('  Data folder  -> '+path.resolve(DATA_DIR));
  console.log('  Scan folder  -> '+SCAN_DIR);
  console.log('  Upload dir   -> '+UPLOAD_DIR);
  console.log('  Telegram     -> '+(SETTINGS.telegram.enabled?'enabled':'disabled (configure in Settings tab)'));
  console.log('=======================================');
});
