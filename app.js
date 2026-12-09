import { FIREBASE_CONFIG } from "./firebase-config.js";

/* =============================================================================
   Household Accounts PWA — app.js (v2)

   Data model
   - Local mode : everything in localStorage (key household_pwa_local_v2).
   - Cloud mode : Firestore
       users/{uid}/folders/{folderId}                 -> folder settings + lists
       users/{uid}/folders/{folderId}/entries/{id}    -> ONE document per deposit/expense
     Because each entry is its own document, two devices never overwrite each
     other, and a folder can hold far more than the 1 MiB single-document limit.
     Firestore offline persistence queues changes made offline and syncs later.
   ========================================================================== */

const FB_VERSION = "10.12.2";
const FB_BASE = "https://www.gstatic.com/firebasejs/" + FB_VERSION + "/";

const CFG = {
  DEP_PREFIX: "DEP-",
  EXP_PREFIX: "EXP-",
  NUM_DIGITS: 5,
  VAT_NAME: "VAT",
  ACTIVE: "ACTIVE",
  CANCELLED: "CANCELLED",
  MONTHS: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
  MON: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
  DEFAULT_UNITS: ["kg", "g", "litre", "ml", "pcs", "dozen", "pack", "bottle"],
  LOCAL_KEY: "household_pwa_local_v2",
  LEGACY_LOCAL_KEY: "household_pwa_user_local_gmail_user",
  MODE_KEY: "household_pwa_mode"
};

const LIST_TITLES = {
  depositCategories: "Deposit Category",
  expenseCategories: "Expense Category",
  paymentMethods: "Payment Method",
  units: "Unit"
};

const hasConfig = Boolean(
  FIREBASE_CONFIG && FIREBASE_CONFIG.apiKey && !String(FIREBASE_CONFIG.apiKey).startsWith("YOUR_")
);

/* ----------------------------- application state ---------------------------- */
const S = {
  booted: false,
  user: null, // { uid, name, email, photoURL, mode: "firebase" | "local" }
  folders: [],
  activeId: null,
  tab: "dashboard",
  selDep: new Set(),
  selExp: new Set(),
  filter: { deposit: { month: "", q: "" }, expense: { month: "", q: "" } },
  editing: null, // { type, id } while a deposit/expense modal edits an existing entry
  listEdit: null, // { list, idx } | { list, idx: -1 }
  itemEdit: null, // { id } | { id: null }
  csvType: "deposit"
};

let fb = null; // { app, auth, db, A (auth module), F (firestore module) }
const cloud = { unsubFolders: null, unsubEntries: new Map(), pending: new Map(), migrated: new Set() };
let deferredInstallPrompt = null;
let waitingWorker = null;
let swReg = null;
let applyingUpdate = false;

/* --------------------------------- helpers ---------------------------------- */
const $ = (id) => document.getElementById(id);
const showEl = (id) => $(id).classList.remove("hidden");
const hideEl = (id) => $(id).classList.add("hidden");
const lc = (s) => String(s ?? "").trim().toLowerCase();
const sameName = (a, b) => lc(a) === lc(b);
const num = (v) => Number(v) || 0;
const pad2 = (n) => String(n).padStart(2, "0");

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function uid(prefix) {
  return prefix + "_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

/* ------------------------- device preferences (this phone only) ------------- */
const PREF_KEY = "household_pwa_prefs_v1";
const APP_VERSION_LABEL = "2.1.0";
const PREF_DEFAULTS = {
  theme: "auto", fs: "L", view: "card", color: "green", currency: "none", digits: "en", fyStart: 1,
  defMethod: "", defCategory: "", remind: true, confirmDel: true, lastBackup: "", pinHash: "", pinSalt: ""
};
const FS_SCALE = { S: 0.9, N: 1, L: 1.15, XL: 1.3 };
const COLORS = {
  green: ["#0B3D2E", "#07291F", "#ECFDF5"],
  blue: ["#1E3A8A", "#172554", "#EFF6FF"],
  brown: ["#78350F", "#451A03", "#FFFBEB"],
  purple: ["#4C1D95", "#2E1065", "#F5F3FF"]
};

function loadPrefs() {
  try {
    const raw = localStorage.getItem(PREF_KEY);
    return { ...PREF_DEFAULTS, ...(raw ? JSON.parse(raw) : {}) };
  } catch {
    return { ...PREF_DEFAULTS };
  }
}
const P = loadPrefs();
function savePrefs() {
  try { localStorage.setItem(PREF_KEY, JSON.stringify(P)); } catch { /* ignore */ }
}

function resolvedTheme() {
  if (P.theme === "dark" || P.theme === "light") return P.theme;
  return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function applyPrefs() {
  const root = document.documentElement;
  const dark = resolvedTheme() === "dark";
  root.dataset.theme = dark ? "dark" : "light";
  root.style.setProperty("--fs", String(FS_SCALE[P.fs] || 1.15));
  const c = COLORS[P.color] || COLORS.green;
  root.style.setProperty("--forest", c[0]);
  root.style.setProperty("--forest-dark", c[1]);
  if (dark) root.style.removeProperty("--forest-soft"); else root.style.setProperty("--forest-soft", c[2]);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", c[0]);
  moneyFmt = null;
}

let moneyFmt = null;
function fmtMoney(n) {
  if (!moneyFmt) {
    moneyFmt = new Intl.NumberFormat(P.digits === "bn" ? "bn-BD" : "en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  const s = moneyFmt.format(Number(n) || 0);
  return P.currency === "taka" ? "৳ " + s : P.currency === "tk" ? "Tk " + s : s;
}

const toBnDigits = (s) => (P.digits === "bn" ? String(s).replace(/\d/g, (d) => "০১২৩৪৫৬৭৮৯"[d]) : String(s));

/** Compact amount for the 12-month grids: 3.2k, 1.5L (lakh). */
function shortMoney(n) {
  n = Number(n) || 0;
  if (!n) return "–";
  const a = Math.abs(n);
  let t;
  if (a >= 100000) t = (n / 100000).toFixed(1).replace(/\.0$/, "") + "L";
  else if (a >= 1000) t = (n / 1000).toFixed(1).replace(/\.0$/, "") + "k";
  else t = String(Math.round(n * 100) / 100);
  return toBnDigits(t);
}

/* Financial year helpers (fyStart = 1 means plain calendar year). */
const monthIdx = (date) => (((Number(String(date).slice(5, 7)) - 1) - (P.fyStart - 1)) % 12 + 12) % 12;
function fyOf(date) {
  const yr = Number(String(date).slice(0, 4));
  const m = Number(String(date).slice(5, 7));
  return m >= P.fyStart ? yr : yr - 1;
}
const yearStartISO = (y) => `${y}-${String(P.fyStart).padStart(2, "0")}-01`;
const fyLabel = (y) => (P.fyStart === 1 ? String(y) : `${y}–${String((y + 1) % 100).padStart(2, "0")}`);
const rotate = (arr) => arr.slice(P.fyStart - 1).concat(arr.slice(0, P.fyStart - 1));
const monNames = () => rotate(CFG.MON);
const monFull = () => rotate(CFG.MONTHS);
const pickDefault = (list, pref) => list.find((x) => pref && sameName(x, pref)) || list[0];

/** Phones in portrait get cards; wide or landscape screens (and the "table" choice) get tables. */
const wideMQ = window.matchMedia("(min-width: 760px) and (orientation: landscape)");
const effView = () => (P.view === "table" || wideMQ.matches ? "table" : "card");

function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function nowTimeStr() {
  return new Date().toTimeString().slice(0, 8);
}

function fmtDate(iso) {
  if (!iso) return "";
  const p = String(iso).split("-");
  if (p.length !== 3) return String(iso);
  return `${pad2(Number(p[2]))}-${CFG.MON[Number(p[1]) - 1] || p[1]}-${p[0]}`;
}

function isVat(s) {
  return lc(s) === lc(CFG.VAT_NAME);
}

function chunk(arr, size) {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

function toast(msg, actionLabel, onAction) {
  const el = $("toastBox");
  el.textContent = msg;
  if (actionLabel) {
    const b = document.createElement("button");
    b.className = "toast-btn";
    b.textContent = actionLabel;
    b.addEventListener("click", () => { el.classList.add("hidden"); onAction(); });
    el.appendChild(b);
  }
  el.classList.remove("hidden");
  clearTimeout(toast.t);
  toast.t = setTimeout(() => el.classList.add("hidden"), actionLabel ? 8000 : 3200);
}

function setMsg(id, kind, text) {
  const el = $(id);
  el.className = "alert-box " + (kind === "ok" ? "alert-ok" : "alert-err");
  el.textContent = text;
  el.classList.remove("hidden");
}

function download(filename, text, mime) {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function safeName(s) {
  return String(s || "folder").replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "folder";
}

function mkDate(y, mo, d) {
  y = Number(y); mo = Number(mo); d = Number(d);
  if (!y || mo < 1 || mo > 12 || d < 1 || d > 31) return "";
  const dt = new Date(y, mo - 1, d);
  if (dt.getMonth() !== mo - 1) return "";
  return `${y}-${pad2(mo)}-${pad2(d)}`;
}

/** Accepts 2026-12-05, 05-Dec-2026, 05/12/2026 (day first), 2026/12/05 */
function parseDateAny(raw) {
  const s = String(raw ?? "").trim();
  if (!s) return "";
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m) return mkDate(m[1], m[2], m[3]);
  m = s.match(/^(\d{1,2})[-/. ]([A-Za-z]{3,9})[-/. ,]+(\d{4})$/);
  if (m) {
    const mi = CFG.MON.findIndex((x) => x.toLowerCase() === m[2].slice(0, 3).toLowerCase());
    if (mi >= 0) return mkDate(m[3], mi + 1, m[1]);
  }
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (m) return mkDate(m[3], m[2], m[1]);
  return "";
}

function parseCSV(text) {
  text = String(text).replace(/^﻿/, "");
  const firstLine = text.split(/\r?\n/)[0] || "";
  const counts = { ",": 0, "\t": 0, ";": 0 };
  for (const ch of firstLine) if (ch in counts) counts[ch]++;
  const delim = Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0];
  const rows = [];
  let row = [];
  let cur = "";
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') {
        if (text[i + 1] === '"') { cur += '"'; i++; } else q = false;
      } else cur += c;
    } else if (c === '"') q = true;
    else if (c === delim) { row.push(cur); cur = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cur); cur = "";
      if (row.some((x) => x.trim() !== "")) rows.push(row);
      row = [];
    } else cur += c;
  }
  row.push(cur);
  if (row.some((x) => x.trim() !== "")) rows.push(row);
  return rows;
}

function csvCell(v) {
  let s = String(v ?? "");
  if (/^[=+\-@]/.test(s) && isNaN(Number(s))) s = "'" + s; // spreadsheet formula guard
  return `"${s.replace(/"/g, '""')}"`;
}

/* ------------------------------ data normalising ---------------------------- */
function strList(v) {
  const out = [];
  (Array.isArray(v) ? v : []).forEach((x) => {
    const s = String(x ?? "").trim();
    if (s && !out.some((y) => sameName(y, s))) out.push(s);
  });
  return out;
}

function normalizeEntry(e, type) {
  const base = {
    id: e.id || uid(type === "deposit" ? "dep" : "exp"),
    type,
    receiptNo: e.receiptNo || "",
    date: parseDateAny(e.date) || todayISO(),
    payer: String(e.payer ?? ""),
    category: String(e.category ?? ""),
    amount: num(e.amount),
    method: String(e.method ?? ""),
    status: e.status === CFG.CANCELLED ? CFG.CANCELLED : CFG.ACTIVE,
    createdAt: String(e.createdAt || new Date().toISOString())
  };
  if (e.updatedAt) base.updatedAt = e.updatedAt;
  if (type === "expense") {
    base.item = String(e.item ?? "");
    base.qty = e.qty === "" || e.qty == null ? "" : num(e.qty);
    base.unit = String(e.unit ?? "");
  }
  return base;
}

function normalizeFolder(raw) {
  const f = {
    id: raw.id || uid("fld"),
    name: String(raw.name || "My Household Account"),
    createdDate: raw.createdDate || todayISO(),
    createdTime: raw.createdTime || "",
    openingBalance: num(raw.openingBalance),
    defaultPayer: String(raw.defaultPayer || "Self"),
    note: String(raw.note || ""),
    depositCategories: strList(raw.depositCategories),
    expenseCategories: strList(raw.expenseCategories),
    paymentMethods: strList(raw.paymentMethods),
    units: strList(raw.units),
    budgetMonthly: num(raw.budgetMonthly),
    lowBalance: num(raw.lowBalance),
    recurring: (Array.isArray(raw.recurring) ? raw.recurring : [])
      .filter((r) => r && r.name)
      .map((r) => ({
        id: r.id || uid("rec"), name: String(r.name), amount: num(r.amount),
        day: Math.min(28, Math.max(1, Math.round(num(r.day)) || 1)),
        category: String(r.category || ""), method: String(r.method || ""), last: String(r.last || "")
      })),
    items: (Array.isArray(raw.items) ? raw.items : [])
      .filter((i) => i && i.name)
      .map((i) => ({ id: i.id || uid("itm"), name: String(i.name), unit: String(i.unit || ""), category: String(i.category || "") })),
    deposits: (Array.isArray(raw.deposits) ? raw.deposits : []).map((e) => normalizeEntry(e, "deposit")),
    expenses: (Array.isArray(raw.expenses) ? raw.expenses : []).map((e) => normalizeEntry(e, "expense"))
  };
  if (f.units.length === 0) f.units = CFG.DEFAULT_UNITS.slice();
  return f;
}

function folderMeta(f) {
  return {
    id: f.id,
    name: f.name,
    createdDate: f.createdDate,
    createdTime: f.createdTime,
    openingBalance: f.openingBalance,
    defaultPayer: f.defaultPayer,
    note: f.note,
    depositCategories: f.depositCategories,
    expenseCategories: f.expenseCategories,
    paymentMethods: f.paymentMethods,
    units: f.units,
    budgetMonthly: f.budgetMonthly || 0,
    lowBalance: f.lowBalance || 0,
    recurring: f.recurring || [],
    items: f.items
  };
}

function sampleItems() {
  const mk = (name, unit, category) => ({ id: uid("itm"), name, unit, category });
  return [
    mk("Potato", "kg", "Vegetables"), mk("Onion", "kg", "Vegetables"),
    mk("Garlic", "kg", "Vegetables"), mk("Tomato", "kg", "Vegetables"),
    mk("Oil", "litre", "Grocery"), mk("Rice", "kg", "Grocery"),
    mk("Milk", "litre", "Grocery"), mk("Tissue", "pack", "Grocery"),
    mk("Egg", "dozen", "Grocery")
  ];
}

function makeFolder({ name, date, time, opening, payer, note, seed = true }) {
  return normalizeFolder({
    id: uid("fld"),
    name: name || "My Household Account",
    createdDate: date || todayISO(),
    createdTime: time || nowTimeStr(),
    openingBalance: opening,
    defaultPayer: (payer || "Self").trim() || "Self",
    note: (note || "").trim(),
    depositCategories: seed ? ["Monthly Fund", "Other"] : [],
    expenseCategories: seed ? ["Vegetables", "Grocery"] : [],
    paymentMethods: seed ? ["Cash", "Card"] : [],
    units: CFG.DEFAULT_UNITS.slice(),
    items: seed ? sampleItems() : []
  });
}

function starterFolders() {
  return [
    makeFolder({ name: "Home / Household Account", note: "Main daily household deposit & grocery tracker" }),
    makeFolder({ name: "Shared / Friend Expense Fund", note: "Expenses tracked from funds given by others" })
  ];
}

/* ------------------------------ ledger utilities ---------------------------- */
function cmpEntry(a, b) {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1;
  if (a.receiptNo !== b.receiptNo) return a.receiptNo < b.receiptNo ? -1 : 1;
  return String(a.createdAt).localeCompare(String(b.createdAt));
}

function sortFolderLists(f) {
  f.deposits.sort(cmpEntry);
  f.expenses.sort(cmpEntry);
}

function sortFolders() {
  S.folders.sort((a, b) => (b.createdDate + b.createdTime).localeCompare(a.createdDate + a.createdTime));
}

const listOf = (f, type) => (type === "deposit" ? f.deposits : f.expenses);

function upsertLocal(f, entry) {
  const list = listOf(f, entry.type);
  const i = list.findIndex((x) => x.id === entry.id);
  if (i >= 0) list[i] = entry; else list.push(entry);
  list.sort(cmpEntry);
}

function removeLocal(f, entry) {
  const list = listOf(f, entry.type);
  const i = list.findIndex((x) => x.id === entry.id);
  if (i >= 0) list.splice(i, 1);
}

function maxReceipt(f, type) {
  let max = 0;
  listOf(f, type).forEach((e) => {
    const n = parseInt(String(e.receiptNo).replace(/\D/g, ""), 10);
    if (n > max) max = n;
  });
  return max;
}

function fmtReceipt(type, n) {
  return (type === "deposit" ? CFG.DEP_PREFIX : CFG.EXP_PREFIX) + String(n).padStart(CFG.NUM_DIGITS, "0");
}

function ensureInList(list, value) {
  if (!value) return false;
  if (list.some((x) => sameName(x, value))) return false;
  list.push(value);
  return true;
}

function getActive() {
  return S.folders.find((f) => f.id === S.activeId) || null;
}

/* ---------------------------------- stores ---------------------------------- */
const localStore = {
  load() {
    try {
      const raw = localStorage.getItem(CFG.LOCAL_KEY) ?? localStorage.getItem(CFG.LEGACY_LOCAL_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.map(normalizeFolder) : [];
    } catch {
      return [];
    }
  },
  flush() {
    try {
      localStorage.setItem(CFG.LOCAL_KEY, JSON.stringify(S.folders));
    } catch {
      toast("Could not save on this device (storage full or blocked).");
    }
  },
  saveFolder() { this.flush(); },
  saveEntries() { this.flush(); },
  deleteEntry() { this.flush(); },
  deleteFolder() { this.flush(); }
};

function cloudErr(err) {
  console.error(err);
  if (err && err.code === "permission-denied") {
    toast("Cloud permission denied. Publish firestore.rules in Firebase Console.");
  } else {
    toast("Cloud error: " + ((err && (err.code || err.message)) || "unknown"));
  }
}

const cloudStore = {
  folderRef(f) { return fb.F.doc(fb.db, "users", S.user.uid, "folders", f.id); },
  entryRef(f, id) { return fb.F.doc(fb.db, "users", S.user.uid, "folders", f.id, "entries", id); },
  saveFolder(f) {
    fb.F.setDoc(this.folderRef(f), JSON.parse(JSON.stringify(folderMeta(f)))).catch(cloudErr);
  },
  saveEntries(f, entries) {
    chunk(entries, 400).forEach((part) => {
      const batch = fb.F.writeBatch(fb.db);
      part.forEach((e) => batch.set(this.entryRef(f, e.id), JSON.parse(JSON.stringify(e))));
      batch.commit().catch(cloudErr);
    });
  },
  deleteEntry(f, e) {
    fb.F.deleteDoc(this.entryRef(f, e.id)).catch(cloudErr);
  },
  deleteFolder(f) {
    const all = [...f.deposits, ...f.expenses];
    chunk(all, 400).forEach((part) => {
      const batch = fb.F.writeBatch(fb.db);
      part.forEach((e) => batch.delete(this.entryRef(f, e.id)));
      batch.commit().catch(cloudErr);
    });
    fb.F.deleteDoc(this.folderRef(f)).catch(cloudErr);
  }
};

const store = () => (S.user && S.user.mode === "firebase" ? cloudStore : localStore);

/* ------------------------------- sync indicator ----------------------------- */
function setPending(key, v) {
  cloud.pending.set(key, Boolean(v));
  updateSyncChip();
}

function updateSyncChip() {
  const el = $("syncChip");
  if (!S.user) { el.classList.add("hidden"); return; }
  el.classList.remove("hidden");
  let txt = "Synced";
  let cls = "sync-ok";
  if (S.user.mode === "local") { txt = "Local only"; cls = "sync-local"; }
  else if (!navigator.onLine) { txt = "Offline"; cls = "sync-off"; }
  else if ([...cloud.pending.values()].some(Boolean)) { txt = "Syncing…"; cls = "sync-busy"; }
  el.textContent = "● " + txt;
  el.className = "sync-chip " + cls;
}

/* ------------------------------- cloud (Firebase) --------------------------- */
async function loadFirebase() {
  const [appM, authM, fsM] = await Promise.all([
    import(FB_BASE + "firebase-app.js"),
    import(FB_BASE + "firebase-auth.js"),
    import(FB_BASE + "firebase-firestore.js")
  ]);
  const app = appM.initializeApp(FIREBASE_CONFIG);
  const auth = authM.getAuth(app);
  let db;
  try {
    db = fsM.initializeFirestore(app, {
      localCache: fsM.persistentLocalCache({ tabManager: fsM.persistentMultipleTabManager() })
    });
  } catch (e) {
    console.warn("Offline persistence unavailable, using memory cache:", e);
    db = fsM.getFirestore(app);
  }
  fb = { app, auth, db, A: authM, F: fsM };
}

function dropFolderLocal(id) {
  S.folders = S.folders.filter((f) => f.id !== id);
  const un = cloud.unsubEntries.get(id);
  if (un) { un(); cloud.unsubEntries.delete(id); }
  cloud.pending.delete("e:" + id);
}

function subscribeEntries(f) {
  if (cloud.unsubEntries.has(f.id)) return;
  const { F, db } = fb;
  const col = F.collection(db, "users", S.user.uid, "folders", f.id, "entries");
  const un = F.onSnapshot(col, (snap) => {
    setPending("e:" + f.id, snap.metadata.hasPendingWrites);
    const folder = S.folders.find((x) => x.id === f.id);
    if (!folder) return;
    snap.docChanges().forEach((ch) => {
      const data = ch.doc.data();
      const type = data.type === "expense" ? "expense" : "deposit";
      const list = listOf(folder, type);
      const idx = list.findIndex((x) => x.id === ch.doc.id);
      if (ch.type === "removed") {
        if (idx >= 0) list.splice(idx, 1);
        return;
      }
      const e = normalizeEntry({ ...data, id: ch.doc.id }, type);
      if (idx >= 0) list[idx] = e; else list.push(e);
    });
    sortFolderLists(folder);
    scheduleRender();
  }, cloudErr);
  cloud.unsubEntries.set(f.id, un);
}

function migrateLegacy(f, data) {
  if (cloud.migrated.has(f.id)) return;
  cloud.migrated.add(f.id);
  const entries = [
    ...(Array.isArray(data.deposits) ? data.deposits : []).map((e) => normalizeEntry(e, "deposit")),
    ...(Array.isArray(data.expenses) ? data.expenses : []).map((e) => normalizeEntry(e, "expense"))
  ];
  entries.forEach((e) => upsertLocal(f, e));
  if (entries.length) cloudStore.saveEntries(f, entries);
  fb.F.setDoc(cloudStore.folderRef(f), { deposits: fb.F.deleteField(), expenses: fb.F.deleteField() }, { merge: true }).catch(cloudErr);
}

function startCloudSync() {
  const { F, db } = fb;
  let seeded = false;
  cloud.unsubFolders = F.onSnapshot(F.collection(db, "users", S.user.uid, "folders"), (snap) => {
    setPending("folders", snap.metadata.hasPendingWrites);
    snap.docChanges().forEach((ch) => {
      const id = ch.doc.id;
      if (ch.type === "removed") { dropFolderLocal(id); return; }
      const data = ch.doc.data();
      const meta = folderMeta(normalizeFolder({ ...data, id, deposits: [], expenses: [] }));
      let f = S.folders.find((x) => x.id === id);
      if (f) Object.assign(f, meta);
      else { f = { ...meta, deposits: [], expenses: [] }; S.folders.push(f); }
      subscribeEntries(f);
      if ("deposits" in data || "expenses" in data) migrateLegacy(f, data);
    });
    sortFolders();
    if (snap.empty && !snap.metadata.fromCache && !seeded) {
      seeded = true;
      starterFolders().forEach((f) => { S.folders.push(f); cloudStore.saveFolder(f); });
      sortFolders();
    }
    if (S.activeId && !getActive()) { S.activeId = null; updateChrome(); }
    scheduleRender();
  }, cloudErr);
}

function stopCloudSync() {
  if (cloud.unsubFolders) { cloud.unsubFolders(); cloud.unsubFolders = null; }
  cloud.unsubEntries.forEach((un) => un());
  cloud.unsubEntries.clear();
  cloud.pending.clear();
  cloud.migrated.clear();
}

/* ------------------------------------ auth ---------------------------------- */
function isStandalone() {
  return window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
}

function authErrorText(err) {
  const code = (err && err.code) || "";
  if (code === "auth/unauthorized-domain") {
    return `This website (${location.hostname}) is not an authorized domain. In Firebase Console open Authentication > Settings > Authorized domains and add it.`;
  }
  if (code === "auth/operation-not-allowed") {
    return "Google sign-in is not enabled. In Firebase Console open Authentication > Sign-in method and enable Google.";
  }
  if (code === "auth/network-request-failed") return "Network error. Check your internet connection and try again.";
  return "Google sign-in failed: " + ((err && (err.message || err.code)) || err);
}

function showAuthError(text) {
  const el = $("authStatus");
  el.textContent = text;
  el.classList.remove("hidden");
}

async function signInGoogle() {
  $("authStatus").classList.add("hidden");
  if (!fb) {
    showAuthError(hasConfig
      ? "Could not load Firebase (are you offline?). You can still use this device only."
      : "Cloud sync is not set up yet. Fill in firebase-config.js (see the guide), or use this device only.");
    return;
  }
  const provider = new fb.A.GoogleAuthProvider();
  try {
    if (isStandalone() && /iphone|ipad|ipod/i.test(navigator.userAgent)) {
      await fb.A.signInWithRedirect(fb.auth, provider);
      return;
    }
    await fb.A.signInWithPopup(fb.auth, provider);
  } catch (err) {
    const code = err && err.code;
    if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") return;
    if (code === "auth/popup-blocked" || code === "auth/operation-not-supported-in-this-environment") {
      try { await fb.A.signInWithRedirect(fb.auth, provider); return; } catch (e2) { showAuthError(authErrorText(e2)); return; }
    }
    showAuthError(authErrorText(err));
  }
}

function enterLocal() {
  S.user = { uid: "local", name: "This device", email: "Local workspace", photoURL: "", mode: "local" };
  try { localStorage.setItem(CFG.MODE_KEY, "local"); } catch { /* ignore */ }
  S.folders = localStore.load();
  if (S.folders.length === 0) { S.folders = starterFolders(); localStore.flush(); }
  S.folders.forEach(sortFolderLists);
  sortFolders();
  afterSignIn();
}

function enterFirebase(user) {
  if (S.user && S.user.mode === "firebase" && S.user.uid === user.uid) return;
  S.user = {
    uid: user.uid,
    name: user.displayName || user.email || "Gmail User",
    email: user.email || "",
    photoURL: user.photoURL || "",
    mode: "firebase"
  };
  try { localStorage.setItem(CFG.MODE_KEY, "google"); } catch { /* ignore */ }
  S.folders = [];
  startCloudSync();
  afterSignIn();
}

function afterSignIn() {
  const yearEl = $("dashYear");
  if (!yearEl.value) yearEl.value = String(fyOf(todayISO()));
  updateChrome();
  updateSyncChip();
  renderAll();
}

async function signOutNow() {
  const wasFirebase = S.user && S.user.mode === "firebase";
  try { localStorage.removeItem(CFG.MODE_KEY); } catch { /* ignore */ }
  stopCloudSync();
  S.user = null;
  S.folders = [];
  S.activeId = null;
  if (wasFirebase && fb) { try { await fb.A.signOut(fb.auth); } catch (e) { console.warn(e); } }
  updateChrome();
  updateSyncChip();
}

/* ------------------------------------ chrome -------------------------------- */
function updateChrome() {
  const signedIn = Boolean(S.user);
  const f = getActive();
  const inFolder = signedIn && Boolean(f);

  $("loadingView").classList.toggle("hidden", S.booted);
  $("authView").classList.toggle("hidden", !S.booted || signedIn);
  $("foldersView").classList.toggle("hidden", !signedIn || inFolder);
  $("folderWorkspace").classList.toggle("hidden", !inFolder);
  $("quickActionBar").classList.toggle("hidden", !inFolder);
  $("bottomNav").classList.toggle("hidden", !inFolder);
  $("backToFoldersBtn").classList.toggle("hidden", !inFolder);
  $("userChip").classList.toggle("hidden", !signedIn);
  $("logoutBtn").classList.toggle("hidden", !signedIn);
  $("logoutBtn").textContent = S.user && S.user.mode === "local" ? "Exit" : "Sign out";
  $("topBar").classList.toggle("expense-mode", inFolder && S.tab === "expenses");

  if (signedIn) {
    $("userNameTxt").textContent = S.user.name;
    const avatar = $("userAvatar");
    if (S.user.photoURL) avatar.innerHTML = `<img src="${esc(S.user.photoURL)}" alt="" referrerpolicy="no-referrer" />`;
    else avatar.textContent = (S.user.name || "U").charAt(0).toUpperCase();
  }

  if (inFolder) {
    $("topTitle").textContent = f.name.toUpperCase();
    $("topSub").textContent = `Created: ${fmtDate(f.createdDate)} • ${f.createdTime}`;
  } else {
    $("topTitle").textContent = "HOUSEHOLD ACCOUNTS";
    $("topSub").textContent = signedIn ? S.user.email : "Sign in to continue";
  }

  const googleBtn = $("googleBtn");
  const note = $("authNote");
  if (!hasConfig) {
    note.textContent = "Cloud sync is not configured yet (firebase-config.js still has placeholders). Google sign-in is off; “this device only” works fully.";
    note.classList.remove("hidden");
    googleBtn.style.opacity = "0.55";
  } else {
    note.classList.add("hidden");
    googleBtn.style.opacity = "1";
  }
}

function switchTab(tab) {
  S.tab = tab;
  const map = { dashboard: "tabDashboard", deposits: "tabDeposits", expenses: "tabExpenses", settings: "tabSettings" };
  Object.entries(map).forEach(([t, id]) => $(id).classList.toggle("hidden", t !== tab));
  ["dashboard", "deposits", "expenses", "settings"].forEach((t) => {
    $("nav" + t.charAt(0).toUpperCase() + t.slice(1)).classList.toggle("active", t === tab);
  });
  $("topBar").classList.toggle("expense-mode", tab === "expenses" && Boolean(getActive()));
  if (tab === "settings") fillFolderSettings();
  window.scrollTo({ top: 0 });
}

let renderQueued = false;
function scheduleRender() {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => { renderQueued = false; renderAll(); });
}

/* ---------------------------------- modals ---------------------------------- */
function openModal(id) { $(id).classList.remove("hidden"); }
function closeModal(id) { $(id).classList.add("hidden"); }

/** Fill a <select> with values plus "+ Add new..."; shows the text box when needed. */
function initSelectNew(selectId, inputId, values, selected, placeholder) {
  const sel = $(selectId);
  const inp = $(inputId);
  const vals = values.slice();
  if (selected && !vals.some((v) => sameName(v, selected))) vals.push(selected);
  sel.innerHTML = vals.map((v) => `<option value="${esc(v)}">${esc(v)}</option>`).join("") + `<option value="_new_">+ Add new...</option>`;
  const pick = vals.find((v) => sameName(v, selected)) ?? vals[0];
  sel.value = pick === undefined ? "_new_" : pick;
  inp.value = "";
  if (placeholder) inp.placeholder = placeholder;
  inp.classList.toggle("hidden", sel.value !== "_new_");
}

function readSelectNew(selectId, inputId) {
  const v = $(selectId).value;
  return v === "_new_" ? $(inputId).value.trim() : v;
}

/* --------------------------------- folders ---------------------------------- */
function openCreateFolder() {
  $("newFolderName").value = "";
  $("newFolderDate").value = todayISO();
  $("newFolderTime").value = nowTimeStr();
  $("newFolderOpening").value = "";
  $("newFolderPayer").value = "Self";
  $("newFolderNote").value = "";
  $("newFolderSeed").checked = true;
  hideEl("folderModalErr");
  openModal("folderModal");
}

function createFolder() {
  const name = $("newFolderName").value.trim();
  if (!name) { setMsg("folderModalErr", "err", "Please enter a folder name."); return; }
  const f = makeFolder({
    name,
    date: $("newFolderDate").value,
    time: $("newFolderTime").value,
    opening: $("newFolderOpening").value,
    payer: $("newFolderPayer").value,
    note: $("newFolderNote").value,
    seed: $("newFolderSeed").checked
  });
  S.folders.push(f);
  sortFolders();
  store().saveFolder(f);
  closeModal("folderModal");
  renderAll();
  toast(`Folder "${name}" created.`);
}

function openFolder(id) {
  S.activeId = id;
  S.tab = "dashboard";
  S.selDep.clear();
  S.selExp.clear();
  S.filter = { deposit: { month: "", q: "" }, expense: { month: "", q: "" } };
  ["depMonthFilter", "depSearch", "expMonthFilter", "expSearch"].forEach((x) => { $(x).value = ""; });
  updateChrome();
  switchTab("dashboard");
  renderAll();
  setTimeout(() => runRecurring(getActive()), S.user && S.user.mode === "firebase" ? 1800 : 0);
}

function exitFolder() {
  S.activeId = null;
  updateChrome();
  renderAll();
}

function fillFolderSettings() {
  const f = getActive();
  if (!f) return;
  $("setFolderName").value = f.name;
  $("setDefaultPayer").value = f.defaultPayer || "Self";
  $("setOpeningBalance").value = f.openingBalance ?? 0;
  $("setCreatedAtDisplay").value = `${fmtDate(f.createdDate)} • ${f.createdTime || ""}`;
  $("setFolderNote").value = f.note || "";
}

function saveFolderSettings() {
  const f = getActive();
  if (!f) return;
  const name = $("setFolderName").value.trim();
  if (!name) { toast("Folder name cannot be empty."); return; }
  f.name = name;
  f.defaultPayer = $("setDefaultPayer").value.trim() || "Self";
  f.openingBalance = num($("setOpeningBalance").value);
  f.note = $("setFolderNote").value.trim();
  store().saveFolder(f);
  updateChrome();
  renderAll();
  toast("Folder settings saved.");
}

function deleteFolder() {
  const f = getActive();
  if (!f) return;
  if (S.folders.length <= 1) { toast("Keep at least one folder."); return; }
  const n = f.deposits.length + f.expenses.length;
  if (!confirm(`Delete folder "${f.name}" and its ${n} entries? This cannot be undone.`)) return;
  dropFolderLocal(f.id);
  store().deleteFolder(f);
  S.activeId = null;
  updateChrome();
  renderAll();
  toast("Folder deleted.");
}

/* --------------------------------- deposits --------------------------------- */
function openDeposit(editId) {
  const f = getActive();
  if (!f) return;
  const entry = editId ? f.deposits.find((d) => d.id === editId) : null;
  S.editing = entry ? { type: "deposit", id: entry.id } : null;
  $("depTitle").textContent = entry ? `Edit ${entry.receiptNo}` : "New Deposit";
  $("saveDepBtn").textContent = entry ? "Update" : "Save";
  $("depDate").value = entry ? entry.date : todayISO();
  $("depPayer").value = entry ? entry.payer : f.defaultPayer || "Self";
  $("depAmount").value = entry ? entry.amount : "";
  initSelectNew("depCat", "depCatNew", f.depositCategories, entry ? entry.category : f.depositCategories[0], "Type new category name");
  initSelectNew("depMethod", "depMethodNew", f.paymentMethods, entry ? entry.method : pickDefault(f.paymentMethods, P.defMethod), "Type payment method (e.g. Cash, bKash, Bank)");
  hideEl("depMsg");
  openModal("depositModal");
}

function saveDeposit() {
  const f = getActive();
  if (!f) return;
  hideEl("depMsg");
  const date = $("depDate").value || todayISO();
  const payer = $("depPayer").value.trim() || f.defaultPayer || "Self";
  const cat = readSelectNew("depCat", "depCatNew");
  const method = readSelectNew("depMethod", "depMethodNew");
  const amount = Number($("depAmount").value);
  if (!cat) return setMsg("depMsg", "err", "Please select or type a category.");
  if (!method) return setMsg("depMsg", "err", "Please select or type a payment method.");
  if (!amount || amount <= 0) return setMsg("depMsg", "err", "Please enter a valid deposit amount.");

  let changed = ensureInList(f.depositCategories, cat);
  changed = ensureInList(f.paymentMethods, method) || changed;

  const editing = S.editing && S.editing.type === "deposit" ? f.deposits.find((d) => d.id === S.editing.id) : null;
  let entry;
  if (editing) {
    entry = { ...editing, date, payer, category: cat, amount, method, updatedAt: new Date().toISOString() };
  } else {
    entry = normalizeEntry({
      id: uid("dep"),
      receiptNo: fmtReceipt("deposit", maxReceipt(f, "deposit") + 1),
      date, payer, category: cat, amount, method,
      status: CFG.ACTIVE,
      createdAt: new Date().toISOString()
    }, "deposit");
  }
  upsertLocal(f, entry);
  store().saveEntries(f, [entry]);
  if (changed) store().saveFolder(f);
  renderAll();

  if (editing) {
    S.editing = null;
    closeModal("depositModal");
    toast(`${entry.receiptNo} updated.`);
  } else {
    setMsg("depMsg", "ok", `Saved ${entry.receiptNo} on ${fmtDate(date)}.`);
    $("depAmount").value = "";
    initSelectNew("depCat", "depCatNew", f.depositCategories, cat);
    initSelectNew("depMethod", "depMethodNew", f.paymentMethods, method);
  }
}

/* ---------------------------- expense entry (add) --------------------------- */
const X = { sel: new Set(), vatOn: false, rows: [], seq: 0 };

function openExpense() {
  const f = getActive();
  if (!f) return;
  X.sel = new Set();
  X.vatOn = false;
  X.rows = [];
  X.seq = 0;
  $("expStep1").classList.remove("hidden");
  $("expStep2").classList.add("hidden");
  hideEl("expMsg1");
  hideEl("expMsg2");
  hideEl("expAddCatBox");
  $("expNewCatInput").value = "";
  renderExpenseStep1();
  openModal("expenseModal");
}

function getCategoryGroups(f) {
  const groups = [];
  const map = new Map();
  const ensure = (name) => {
    const k = lc(name);
    if (!map.has(k)) { map.set(k, groups.length); groups.push({ name, items: [] }); }
    return groups[map.get(k)];
  };
  f.expenseCategories.forEach((c) => { if (!isVat(c)) ensure(c); });
  f.items.forEach((it) => {
    if (isVat(it.name)) return;
    ensure(it.category || f.expenseCategories[0] || "Grocery").items.push(it);
  });
  return groups;
}

function updateExpSelectedCount() {
  $("expNextBtn").textContent = `OK (${X.sel.size + (X.vatOn ? 1 : 0)} selected)`;
}

function renderExpenseStep1() {
  const f = getActive();
  if (!f) return;
  const groups = getCategoryGroups(f);
  let html = "";
  if (groups.length === 0) {
    html += `<div class="item-card" style="text-align:center; color:var(--muted); margin-bottom:10px;">
      No categories or items yet. Use <strong>+ New category</strong> below, or <strong>+ Enter Custom Rows Directly</strong>.</div>`;
  }
  groups.forEach((gr, gi) => {
    html += `<div class="cat-heading">${esc(gr.name)}</div>`;
    gr.items.forEach((it) => {
      const on = X.sel.has(it.id);
      html += `<div class="check-row" data-action="toggleExpItem" data-id="${esc(it.id)}">
        <span class="cb ${on ? "on" : ""}">${on ? "✓" : ""}</span>
        <span>${esc(it.name)} <small style="color:var(--muted);">(${esc(it.unit)})</small></span></div>`;
    });
    html += `<div style="color:var(--royal); font-size:12px; font-weight:600; padding:7px 4px; cursor:pointer;" data-action="toggleInlineItem" data-gi="${gi}">+ Add item to ${esc(gr.name)}</div>
      <div id="inlineItemBox_${gi}" class="item-card hidden">
        <input id="inlineItemName_${gi}" placeholder="New item name" style="margin-bottom:6px;" />
        <div class="row-2">
          <select id="inlineItemUnit_${gi}">${f.units.map((u) => `<option value="${esc(u)}" ${u === "kg" ? "selected" : ""}>${esc(u)}</option>`).join("")}</select>
          <button class="btn btn-expense btn-sm" data-action="addInlineItem" data-gi="${gi}" data-cat="${esc(gr.name)}">Add &amp; Tick</button>
        </div>
      </div>`;
  });
  html += `<div class="cat-heading">VAT</div>
    <div class="check-row" data-action="toggleExpVat">
      <span class="cb ${X.vatOn ? "on" : ""}">${X.vatOn ? "✓" : ""}</span>
      <span>VAT (whole bill, saved as separate line)</span></div>`;
  $("expChecklist").innerHTML = html;
  updateExpSelectedCount();
}

function setCb(el, on) {
  const cb = el.querySelector(".cb");
  cb.classList.toggle("on", on);
  cb.textContent = on ? "✓" : "";
}

function toggleExpItem(d, el) {
  if (X.sel.has(d.id)) X.sel.delete(d.id); else X.sel.add(d.id);
  setCb(el, X.sel.has(d.id));
  updateExpSelectedCount();
}

function toggleExpVat(d, el) {
  X.vatOn = !X.vatOn;
  setCb(el, X.vatOn);
  updateExpSelectedCount();
}

function addExpCategory() {
  const f = getActive();
  if (!f) return;
  const name = $("expNewCatInput").value.trim();
  hideEl("expMsg1");
  if (!name || isVat(name)) return setMsg("expMsg1", "err", "Enter a valid category name (not VAT).");
  if (ensureInList(f.expenseCategories, name)) store().saveFolder(f);
  $("expNewCatInput").value = "";
  hideEl("expAddCatBox");
  renderExpenseStep1();
}

function addInlineItem(d) {
  const f = getActive();
  if (!f) return;
  const name = $("inlineItemName_" + d.gi).value.trim();
  const unit = $("inlineItemUnit_" + d.gi).value;
  hideEl("expMsg1");
  if (!name || isVat(name)) return setMsg("expMsg1", "err", "Enter a valid item name.");
  let item = f.items.find((it) => sameName(it.name, name));
  if (!item) {
    item = { id: uid("itm"), name, unit, category: d.cat };
    f.items.push(item);
    store().saveFolder(f);
  }
  X.sel.add(item.id);
  renderExpenseStep1();
}

function newRow(over) {
  return { rid: ++X.seq, fixed: false, item: "", category: "", unit: "", qty: "", amount: "", ...over };
}

function prepareStep2(f) {
  $("expStep1").classList.add("hidden");
  $("expStep2").classList.remove("hidden");
  $("expDate").value = todayISO();
  $("expPayer").value = f.defaultPayer || "Self";
  initSelectNew("expMethod", "expMethodNew", f.paymentMethods, pickDefault(f.paymentMethods, P.defMethod), "Type payment method (e.g. Cash, bKash, Bank)");
  hideEl("expMsg2");
  $("expSaveBtn").disabled = false;
  renderExpenseRows();
  renderExpenseVatBox();
  recalcExpenseTotals();
}

function startBlankExpense() {
  const f = getActive();
  if (!f) return;
  hideEl("expMsg1");
  X.rows = [newRow({ category: pickDefault(f.expenseCategories, P.defCategory) || "", unit: f.units[0] || "pcs" })];
  prepareStep2(f);
}

function goExpStep2() {
  const f = getActive();
  if (!f) return;
  hideEl("expMsg1");
  X.rows = f.items
    .filter((it) => X.sel.has(it.id))
    .map((it) => newRow({ fixed: true, item: it.name, category: it.category || f.expenseCategories[0] || "Grocery", unit: it.unit || f.units[0] || "pcs" }));
  if (X.rows.length === 0 && !X.vatOn) return setMsg("expMsg1", "err", "Please tick at least one item or VAT.");
  prepareStep2(f);
}

function backExpStep1() {
  $("expStep2").classList.add("hidden");
  $("expStep1").classList.remove("hidden");
}

function renderExpenseRows() {
  const f = getActive();
  if (!f) return;
  $("expCatDatalist").innerHTML = f.expenseCategories.map((c) => `<option value="${esc(c)}"></option>`).join("");
  $("itemDatalist").innerHTML = f.items.map((it) => `<option value="${esc(it.name)}"></option>`).join("");
  $("expRowsContainer").innerHTML = X.rows.map((r) => {
    const units = f.units.includes(r.unit) || !r.unit ? f.units : [...f.units, r.unit];
    return `
    <div class="item-card" id="expCard_${r.rid}">
      <div style="display:flex; justify-content:space-between; align-items:flex-start; margin-bottom:6px;">
        <div>${r.fixed
          ? `<div style="font-weight:700; font-size:16px;">${esc(r.item)}</div><div style="font-size:12px; color:var(--muted);">${esc(r.category)}</div>`
          : `<span class="badge" style="background:var(--royal-soft); color:var(--royal);">Custom Row</span>`}</div>
        <button class="close-x" style="width:26px; height:26px; font-size:13px;" data-action="removeExpRow" data-rid="${r.rid}" aria-label="Remove row">✕</button>
      </div>
      ${r.fixed ? "" : `
      <div class="row-2 keep">
        <div><label>Item Name</label><input id="rItem_${r.rid}" list="itemDatalist" value="${esc(r.item)}" placeholder="e.g. Apple" data-input="expRow" data-rid="${r.rid}" data-field="item" /></div>
        <div><label>Category</label><input id="rCat_${r.rid}" list="expCatDatalist" value="${esc(r.category)}" placeholder="Type category name" data-input="expRow" data-rid="${r.rid}" data-field="category" /></div>
      </div>`}
      <div class="exp-trio">
        <div><label>Qty</label><input id="rQty_${r.rid}" type="number" min="0" step="0.001" inputmode="decimal" value="${esc(r.qty)}" data-input="expRow" data-rid="${r.rid}" data-field="qty" /></div>
        <div><label>Unit</label><select id="rUnit_${r.rid}" data-input="expRow" data-change="expRow" data-rid="${r.rid}" data-field="unit">${units.map((u) => `<option value="${esc(u)}" ${u === r.unit ? "selected" : ""}>${esc(u)}</option>`).join("")}</select></div>
        <div><label>Amount</label><input id="rAmt_${r.rid}" type="number" min="0" step="0.01" inputmode="decimal" value="${esc(r.amount)}" data-input="expRow" data-rid="${r.rid}" data-field="amount" /></div>
      </div>
    </div>`;
  }).join("");
}

function onExpRowInput(el) {
  const f = getActive();
  const row = X.rows.find((r) => r.rid === Number(el.dataset.rid));
  if (!row || !f) return;
  const field = el.dataset.field;
  row[field] = el.value;
  if (field === "item" && !row.fixed) {
    const known = f.items.find((it) => sameName(it.name, el.value));
    if (known) {
      row.category = known.category || row.category;
      row.unit = known.unit || row.unit;
      const c = $("rCat_" + row.rid);
      const u = $("rUnit_" + row.rid);
      if (c) c.value = row.category;
      if (u && [...u.options].some((o) => o.value === row.unit)) u.value = row.unit;
    }
  }
  recalcExpenseTotals();
}

function addExpRow() {
  const f = getActive();
  if (!f) return;
  X.rows.push(newRow({ category: pickDefault(f.expenseCategories, P.defCategory) || "", unit: f.units[0] || "pcs" }));
  renderExpenseRows();
  recalcExpenseTotals();
}

function removeExpRow(d) {
  X.rows = X.rows.filter((r) => r.rid !== Number(d.rid));
  renderExpenseRows();
  recalcExpenseTotals();
}

function renderExpenseVatBox() {
  const keep = $("expVatInput") ? $("expVatInput").value : "";
  $("expVatContainer").innerHTML = X.vatOn
    ? `<div class="item-card vat-card">
        <div style="display:flex; justify-content:space-between; align-items:center;">
          <div><div style="font-weight:700;">VAT</div><div style="font-size:12px; color:var(--muted);">Whole bill, saved as separate VAT row</div></div>
          <button class="close-x" style="width:26px; height:26px; font-size:13px;" data-action="toggleVatLine" data-state="off" aria-label="Remove VAT">✕</button>
        </div>
        <label for="expVatInput">VAT Amount</label>
        <input id="expVatInput" type="number" min="0" step="0.01" inputmode="decimal" value="${esc(keep)}" data-input="expVat" />
      </div>`
    : `<button class="btn-dashed" data-action="toggleVatLine" data-state="on">+ Add VAT</button>`;
}

function toggleVatLine(d) {
  X.vatOn = d.state === "on";
  renderExpenseVatBox();
  recalcExpenseTotals();
}

function recalcExpenseTotals() {
  const items = X.rows.reduce((s, r) => s + num(r.amount), 0);
  const vat = X.vatOn ? num($("expVatInput") && $("expVatInput").value) : 0;
  $("expSumItems").textContent = fmtMoney(items);
  $("expSumVat").textContent = fmtMoney(vat);
  $("expSumTotal").textContent = fmtMoney(items + vat);
  $("expSaveBtn").textContent = `Save all (${X.rows.length + (X.vatOn ? 1 : 0)} entries)`;
}

function saveExpenseBatch() {
  const f = getActive();
  if (!f) return;
  hideEl("expMsg2");
  const date = $("expDate").value || todayISO();
  const payer = $("expPayer").value.trim() || f.defaultPayer || "Self";
  const method = readSelectNew("expMethod", "expMethodNew");
  if (!method) return setMsg("expMsg2", "err", "Please select or type a payment method.");

  const lines = [];
  for (let i = 0; i < X.rows.length; i++) {
    const r = X.rows[i];
    const item = String(r.item).trim();
    const qty = Number(r.qty);
    const amount = Number(r.amount);
    if (!item || isVat(item)) return setMsg("expMsg2", "err", `Row ${i + 1}: enter a valid item name.`);
    if (!qty || qty <= 0) return setMsg("expMsg2", "err", `Row ${i + 1} (${item}): enter quantity greater than 0.`);
    if (!amount || amount <= 0) return setMsg("expMsg2", "err", `Row ${i + 1} (${item}): enter amount greater than 0.`);
    lines.push({ item, category: String(r.category).trim() || f.expenseCategories[0] || "Grocery", qty, unit: String(r.unit).trim() || "pcs", amount });
  }
  let vat = 0;
  if (X.vatOn) {
    vat = Number($("expVatInput") && $("expVatInput").value);
    if (!vat || vat <= 0) return setMsg("expMsg2", "err", "Enter a valid VAT amount or remove the VAT line.");
  }
  if (lines.length === 0 && vat <= 0) return setMsg("expMsg2", "err", "Nothing to save.");

  $("expSaveBtn").disabled = true; // prevents a double tap from saving twice

  let folderChanged = ensureInList(f.paymentMethods, method);
  let n = maxReceipt(f, "expense");
  const base = Date.now();
  const made = [];
  lines.forEach((ln, idx) => {
    folderChanged = ensureInList(f.expenseCategories, ln.category) || folderChanged;
    folderChanged = ensureInList(f.units, ln.unit) || folderChanged;
    if (!f.items.some((it) => sameName(it.name, ln.item))) {
      f.items.push({ id: uid("itm"), name: ln.item, unit: ln.unit, category: ln.category });
      folderChanged = true;
    }
    made.push(normalizeEntry({
      id: uid("exp"), receiptNo: fmtReceipt("expense", ++n), date, payer,
      category: ln.category, item: ln.item, qty: ln.qty, unit: ln.unit, amount: ln.amount, method,
      status: CFG.ACTIVE, createdAt: new Date(base + idx).toISOString()
    }, "expense"));
  });
  if (vat > 0) {
    made.push(normalizeEntry({
      id: uid("exp"), receiptNo: fmtReceipt("expense", ++n), date, payer,
      category: CFG.VAT_NAME, item: CFG.VAT_NAME, qty: "", unit: "", amount: vat, method,
      status: CFG.ACTIVE, createdAt: new Date(base + lines.length).toISOString()
    }, "expense"));
  }
  made.forEach((e) => upsertLocal(f, e));
  store().saveEntries(f, made);
  if (folderChanged) store().saveFolder(f);
  closeModal("expenseModal");
  renderAll();
  toast(`Saved ${made.length} entries: ${made[0].receiptNo}${made.length > 1 ? " – " + made[made.length - 1].receiptNo : ""}`);
}

/* ---------------------------- expense entry (edit) -------------------------- */
function editExpense(id) {
  const f = getActive();
  const e = f && f.expenses.find((x) => x.id === id);
  if (!e) return;
  S.editing = { type: "expense", id };
  const vat = isVat(e.item) || isVat(e.category);
  $("eeTitle").textContent = `Edit ${e.receiptNo}`;
  $("eeDate").value = e.date;
  $("eePayer").value = e.payer;
  $("eeAmount").value = e.amount;
  $("eeItemFields").classList.toggle("hidden", vat);
  $("itemDatalist").innerHTML = f.items.map((it) => `<option value="${esc(it.name)}"></option>`).join("");
  if (!vat) {
    $("eeItem").value = e.item;
    $("eeQty").value = e.qty;
    initSelectNew("eeCat", "eeCatNew", f.expenseCategories, e.category, "Type new category name");
    const units = f.units.includes(e.unit) || !e.unit ? f.units : [...f.units, e.unit];
    $("eeUnit").innerHTML = units.map((u) => `<option value="${esc(u)}">${esc(u)}</option>`).join("");
    $("eeUnit").value = e.unit || units[0];
  }
  initSelectNew("eeMethod", "eeMethodNew", f.paymentMethods, e.method, "Type payment method");
  hideEl("eeMsg");
  openModal("expEditModal");
}

function saveExpEdit() {
  const f = getActive();
  const old = f && S.editing && S.editing.type === "expense" ? f.expenses.find((x) => x.id === S.editing.id) : null;
  if (!old) return;
  hideEl("eeMsg");
  const vat = isVat(old.item) || isVat(old.category);
  const date = $("eeDate").value || todayISO();
  const payer = $("eePayer").value.trim() || f.defaultPayer || "Self";
  const amount = Number($("eeAmount").value);
  const method = readSelectNew("eeMethod", "eeMethodNew");
  if (!amount || amount <= 0) return setMsg("eeMsg", "err", "Enter a valid amount.");
  if (!method) return setMsg("eeMsg", "err", "Please select or type a payment method.");

  let changed = ensureInList(f.paymentMethods, method);
  let entry;
  if (vat) {
    entry = { ...old, date, payer, amount, method, updatedAt: new Date().toISOString() };
  } else {
    const item = $("eeItem").value.trim();
    const cat = readSelectNew("eeCat", "eeCatNew");
    const qty = Number($("eeQty").value);
    const unit = $("eeUnit").value;
    if (!item || isVat(item)) return setMsg("eeMsg", "err", "Enter a valid item name.");
    if (!cat) return setMsg("eeMsg", "err", "Please select or type a category.");
    if (!qty || qty <= 0) return setMsg("eeMsg", "err", "Enter quantity greater than 0.");
    changed = ensureInList(f.expenseCategories, cat) || changed;
    changed = ensureInList(f.units, unit) || changed;
    if (!f.items.some((it) => sameName(it.name, item))) {
      f.items.push({ id: uid("itm"), name: item, unit, category: cat });
      changed = true;
    }
    entry = { ...old, date, payer, amount, method, item, category: cat, qty, unit, updatedAt: new Date().toISOString() };
  }
  upsertLocal(f, entry);
  store().saveEntries(f, [entry]);
  if (changed) store().saveFolder(f);
  S.editing = null;
  closeModal("expEditModal");
  renderAll();
  toast(`${entry.receiptNo} updated.`);
}

function deleteEntry(d) {
  const f = getActive();
  const list = f && listOf(f, d.type);
  const e = list && list.find((x) => x.id === d.id);
  if (!e) return;
  if (P.confirmDel && !confirm(`Delete ${e.receiptNo}?\n(Tip: use "Toggle Selected Status" to cancel an entry and keep a record.)`)) return;
  removeLocal(f, e);
  (d.type === "deposit" ? S.selDep : S.selExp).delete(e.id);
  store().deleteEntry(f, e);
  renderAll();
  toast(`${e.receiptNo} deleted.`, "Undo", () => {
    const ff = S.folders.find((x) => x.id === f.id);
    if (!ff) return;
    upsertLocal(ff, e);
    store().saveEntries(ff, [e]);
    renderAll();
    toast(`${e.receiptNo} restored.`);
  });
}

/* ------------------------------ ledger interaction -------------------------- */
function filteredEntries(f, type) {
  const flt = S.filter[type];
  const q = lc(flt.q);
  return listOf(f, type).filter((e) => {
    if (flt.month && !String(e.date).startsWith(flt.month)) return false;
    if (!q) return true;
    const hay = [e.receiptNo, e.payer, e.category, e.item, e.method, e.unit, e.status, e.date, fmtDate(e.date)].join(" ").toLowerCase();
    return hay.includes(q);
  });
}

function toggleStatus(d) {
  const f = getActive();
  if (!f) return;
  const set = d.type === "deposit" ? S.selDep : S.selExp;
  if (set.size === 0) return toast("Select one or more rows first.");
  const changed = [];
  listOf(f, d.type).forEach((row) => {
    if (set.has(row.id)) {
      row.status = row.status === CFG.ACTIVE ? CFG.CANCELLED : CFG.ACTIVE;
      row.updatedAt = new Date().toISOString();
      changed.push(row);
    }
  });
  set.clear();
  store().saveEntries(f, changed);
  renderAll();
  toast(`${changed.length} row(s) updated.`);
}

function exportCsv(d) {
  const f = getActive();
  if (!f) return;
  const rows = d.type === "deposit"
    ? [["Receipt No", "Date", "Payer Name", "Category", "Amount", "Payment Method", "Status"],
       ...f.deposits.map((e) => [e.receiptNo, fmtDate(e.date), e.payer, e.category, e.amount, e.method, e.status])]
    : [["Receipt No", "Date", "Payer Name", "Category", "Item", "Quantity", "Unit", "Amount", "Payment Method", "Status"],
       ...f.expenses.map((e) => [e.receiptNo, fmtDate(e.date), e.payer, e.category, e.item, e.qty, e.unit, e.amount, e.method, e.status])];
  const csv = "﻿" + rows.map((r) => r.map(csvCell).join(",")).join("\r\n");
  download(`${safeName(f.name)}_${d.type}_${todayISO()}.csv`, csv, "text/csv;charset=utf-8");
  toast("CSV downloaded.");
}

function importCsv(d) {
  S.csvType = d.type;
  const input = $("fileCsv");
  input.value = "";
  input.click();
}

async function onCsvFile(input) {
  const file = input.files && input.files[0];
  const f = getActive();
  if (!file || !f) return;
  const type = S.csvType;
  let rows;
  try { rows = parseCSV(await file.text()); } catch { return toast("Could not read that file."); }
  if (rows.length < 2) return toast("The file has no data rows.");

  const head = rows[0].map(lc);
  const col = (...names) => head.findIndex((h) => names.includes(h));
  const ci = {
    date: col("date"), payer: col("payer name", "payer"), category: col("category"), item: col("item"),
    qty: col("quantity", "qty"), unit: col("unit"), amount: col("amount"), method: col("payment method", "method"), status: col("status")
  };
  if (ci.date < 0 || ci.amount < 0) return toast("CSV needs at least Date and Amount columns.");
  if (type === "expense" && ci.item < 0) return toast("Expense CSV needs an Item column.");
  const get = (r, i) => (i < 0 ? "" : String(r[i] ?? "").trim().replace(/^'(?=[=+\-@])/, ""));

  const parsed = [];
  let skipped = 0;
  rows.slice(1).forEach((r) => {
    const date = parseDateAny(get(r, ci.date));
    const amount = Number(String(get(r, ci.amount)).replace(/,/g, ""));
    if (!date || !amount || amount <= 0) { skipped++; return; }
    const base = {
      date, amount,
      payer: get(r, ci.payer) || f.defaultPayer || "Self",
      category: get(r, ci.category) || (type === "deposit" ? f.depositCategories[0] || "Other" : f.expenseCategories[0] || "Grocery"),
      method: get(r, ci.method) || f.paymentMethods[0] || "Cash",
      status: lc(get(r, ci.status)) === "cancelled" ? CFG.CANCELLED : CFG.ACTIVE
    };
    if (type === "expense") {
      const item = get(r, ci.item);
      if (!item) { skipped++; return; }
      const vat = isVat(item);
      base.item = vat ? CFG.VAT_NAME : item;
      if (vat) base.category = CFG.VAT_NAME;
      const q = Number(String(get(r, ci.qty)).replace(/,/g, ""));
      base.qty = vat || !q ? "" : q;
      base.unit = vat ? "" : get(r, ci.unit);
    }
    parsed.push(base);
  });
  if (parsed.length === 0) return toast(`Nothing to import (${skipped} rows skipped).`);
  if (!confirm(`Import ${parsed.length} ${type} rows into "${f.name}"?${skipped ? `\n${skipped} invalid rows will be skipped.` : ""}\nNew receipt numbers will be assigned.`)) return;

  parsed.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  let n = maxReceipt(f, type);
  const base = Date.now();
  let folderChanged = false;
  const made = parsed.map((p, idx) => {
    if (type === "deposit") {
      folderChanged = ensureInList(f.depositCategories, p.category) || folderChanged;
    } else if (!isVat(p.item)) {
      folderChanged = ensureInList(f.expenseCategories, p.category) || folderChanged;
      if (p.unit) folderChanged = ensureInList(f.units, p.unit) || folderChanged;
      if (!f.items.some((it) => sameName(it.name, p.item))) {
        f.items.push({ id: uid("itm"), name: p.item, unit: p.unit || f.units[0] || "pcs", category: p.category });
        folderChanged = true;
      }
    }
    folderChanged = ensureInList(f.paymentMethods, p.method) || folderChanged;
    return normalizeEntry({ ...p, id: uid(type === "deposit" ? "dep" : "exp"), receiptNo: fmtReceipt(type, ++n), createdAt: new Date(base + idx).toISOString() }, type);
  });
  made.forEach((e) => upsertLocal(f, e));
  store().saveEntries(f, made);
  if (folderChanged) store().saveFolder(f);
  renderAll();
  toast(`Imported ${made.length} rows${skipped ? `, skipped ${skipped}` : ""}.`);
}

/* ------------------------------- settings lists ----------------------------- */
function renderSettings(f) {
  const block = (key, title) => `
    <div class="list-block" style="margin-top:12px;">
      <div class="list-head"><strong>${title}</strong>
        <button class="btn btn-sec btn-sm" data-action="addListItem" data-list="${key}">+ Add</button></div>
      <div class="tag-list">${f[key].length
        ? f[key].map((v, i) => `<span class="tag">${esc(v)}
            <button class="tag-btn" data-action="editListItem" data-list="${key}" data-idx="${i}" aria-label="Rename ${esc(v)}">✎</button>
            <button class="tag-btn danger" data-action="delListItem" data-list="${key}" data-idx="${i}" aria-label="Remove ${esc(v)}">✕</button></span>`).join("")
        : `<span class="empty-note">None yet</span>`}</div>
    </div>`;

  const groups = getCategoryGroups(f);
  const itemsHtml = groups.map((g) => `
    <div class="item-group"><div class="item-group-title">${esc(g.name)}</div>
      <div class="tag-list">${g.items.length
        ? g.items.map((it) => `<span class="tag">${esc(it.name)} <small style="color:var(--muted);">(${esc(it.unit)})</small>
            <button class="tag-btn" data-action="editItem" data-id="${esc(it.id)}" aria-label="Edit ${esc(it.name)}">✎</button>
            <button class="tag-btn danger" data-action="delItem" data-id="${esc(it.id)}" aria-label="Remove ${esc(it.name)}">✕</button></span>`).join("")
        : `<span class="empty-note">No items</span>`}</div></div>`).join("");

  $("settingsLists").innerHTML =
    `<div class="settings-grid">${block("depositCategories", "Deposit Categories")}${block("expenseCategories", "Expense Categories")}${block("paymentMethods", "Payment Methods")}${block("units", "Units")}</div>
     <div class="list-block" style="margin-top:16px;">
       <div class="list-head"><strong>Expense Items (default unit + category)</strong>
         <button class="btn btn-sec btn-sm" data-action="addItem">+ Add item</button></div>
       ${itemsHtml || `<div class="empty-note">No items yet</div>`}
     </div>`;
}

function addListItem(d) {
  S.listEdit = { list: d.list, idx: -1 };
  $("listModalTitle").textContent = "Add " + LIST_TITLES[d.list];
  $("listModalLabel").textContent = LIST_TITLES[d.list] + " name";
  $("listModalInput").value = "";
  hideEl("listModalMsg");
  openModal("listModal");
  $("listModalInput").focus();
}

function editListItem(d) {
  const f = getActive();
  if (!f) return;
  const idx = Number(d.idx);
  S.listEdit = { list: d.list, idx };
  $("listModalTitle").textContent = "Rename " + LIST_TITLES[d.list];
  $("listModalLabel").textContent = LIST_TITLES[d.list] + " name";
  $("listModalInput").value = f[d.list][idx];
  hideEl("listModalMsg");
  openModal("listModal");
  $("listModalInput").focus();
}

function bulk(f, type, predicate, patch) {
  const changed = [];
  listOf(f, type).forEach((e) => {
    if (predicate(e)) { Object.assign(e, patch(e), { updatedAt: new Date().toISOString() }); changed.push(e); }
  });
  if (changed.length) store().saveEntries(f, changed);
  return changed.length;
}

function saveListItem() {
  const f = getActive();
  if (!f || !S.listEdit) return;
  const { list, idx } = S.listEdit;
  const val = $("listModalInput").value.trim();
  if (!val) return setMsg("listModalMsg", "err", "Please enter a name.");
  if (list === "expenseCategories" && isVat(val)) return setMsg("listModalMsg", "err", "“VAT” is reserved.");
  if (f[list].some((x, i) => i !== idx && sameName(x, val))) return setMsg("listModalMsg", "err", "That name already exists.");

  let updated = 0;
  if (idx < 0) {
    f[list].push(val);
  } else {
    const old = f[list][idx];
    f[list][idx] = val;
    if (old !== val) {
      const is = (x) => sameName(x, old);
      if (list === "depositCategories") updated += bulk(f, "deposit", (e) => is(e.category), () => ({ category: val }));
      if (list === "expenseCategories") {
        updated += bulk(f, "expense", (e) => is(e.category), () => ({ category: val }));
        f.items.forEach((it) => { if (is(it.category)) it.category = val; });
      }
      if (list === "paymentMethods") {
        updated += bulk(f, "deposit", (e) => is(e.method), () => ({ method: val }));
        updated += bulk(f, "expense", (e) => is(e.method), () => ({ method: val }));
      }
      if (list === "units") {
        updated += bulk(f, "expense", (e) => is(e.unit), () => ({ unit: val }));
        f.items.forEach((it) => { if (is(it.unit)) it.unit = val; });
      }
    }
  }
  store().saveFolder(f);
  closeModal("listModal");
  S.listEdit = null;
  renderAll();
  toast(updated ? `Saved. ${updated} entries updated.` : "Saved.");
}

function delListItem(d) {
  const f = getActive();
  if (!f) return;
  const idx = Number(d.idx);
  const v = f[d.list][idx];
  if (!confirm(`Remove "${v}" from the list?\nExisting entries keep this text; they just won't be suggested any more.`)) return;
  f[d.list].splice(idx, 1);
  store().saveFolder(f);
  renderAll();
}

function openItemModal(item) {
  const f = getActive();
  if (!f) return;
  S.itemEdit = { id: item ? item.id : null };
  $("itemModalTitle").textContent = item ? "Edit Item" : "Add Item";
  $("itemName").value = item ? item.name : "";
  const units = item && item.unit && !f.units.includes(item.unit) ? [...f.units, item.unit] : f.units;
  $("itemUnit").innerHTML = units.map((u) => `<option value="${esc(u)}">${esc(u)}</option>`).join("");
  $("itemUnit").value = item ? item.unit : "kg";
  const cats = item && item.category && !f.expenseCategories.some((c) => sameName(c, item.category)) ? [...f.expenseCategories, item.category] : f.expenseCategories;
  $("itemCat").innerHTML = cats.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join("");
  if (item) $("itemCat").value = item.category;
  hideEl("itemModalMsg");
  openModal("itemModal");
  $("itemName").focus();
}

function saveItem() {
  const f = getActive();
  if (!f || !S.itemEdit) return;
  const name = $("itemName").value.trim();
  const unit = $("itemUnit").value;
  const category = $("itemCat").value;
  if (!name || isVat(name)) return setMsg("itemModalMsg", "err", "Enter a valid item name.");
  if (!category) return setMsg("itemModalMsg", "err", "Add an expense category first, then choose it here.");
  if (f.items.some((it) => it.id !== S.itemEdit.id && sameName(it.name, name))) return setMsg("itemModalMsg", "err", "An item with this name already exists.");

  let updated = 0;
  if (S.itemEdit.id) {
    const it = f.items.find((x) => x.id === S.itemEdit.id);
    const old = it.name;
    Object.assign(it, { name, unit, category });
    if (old !== name) updated = bulk(f, "expense", (e) => sameName(e.item, old), () => ({ item: name }));
  } else {
    f.items.push({ id: uid("itm"), name, unit, category });
  }
  store().saveFolder(f);
  closeModal("itemModal");
  S.itemEdit = null;
  renderAll();
  toast(updated ? `Saved. ${updated} entries renamed.` : "Item saved.");
}

function delItem(d) {
  const f = getActive();
  const it = f && f.items.find((x) => x.id === d.id);
  if (!it) return;
  if (!confirm(`Remove item "${it.name}" from the list?\nExisting entries keep their text.`)) return;
  f.items = f.items.filter((x) => x.id !== d.id);
  store().saveFolder(f);
  renderAll();
}

/* ------------------------------ backup / restore ---------------------------- */
function exportJson() {
  const data = {
    app: "household-accounts-pwa",
    version: 2,
    exportedAt: new Date().toISOString(),
    folders: S.folders.map((f) => ({ ...folderMeta(f), deposits: f.deposits, expenses: f.expenses }))
  };
  download(`household-accounts-backup-${todayISO()}.json`, JSON.stringify(data, null, 2), "application/json");
  P.lastBackup = todayISO();
  savePrefs();
  renderAll();
  toast("Backup downloaded.");
}

function importJson() {
  const input = $("fileJson");
  input.value = "";
  input.click();
}

async function onJsonFile(input) {
  const file = input.files && input.files[0];
  if (!file) return;
  let data;
  try { data = JSON.parse(await file.text()); } catch { return toast("That file is not valid JSON."); }
  if (!data || data.app !== "household-accounts-pwa" || !Array.isArray(data.folders)) return toast("This is not a Household Accounts backup file.");
  const total = data.folders.reduce((s, f) => s + (f.deposits || []).length + (f.expenses || []).length, 0);
  if (!confirm(`Restore ${data.folders.length} folder(s) with ${total} entries as new copies?`)) return;
  data.folders.forEach((raw) => {
    const f = normalizeFolder({ ...raw, id: uid("fld") });
    if (S.folders.some((x) => sameName(x.name, f.name))) f.name += " (restored)";
    sortFolderLists(f);
    S.folders.push(f);
    store().saveFolder(f);
    store().saveEntries(f, [...f.deposits, ...f.expenses]);
    if (S.user.mode === "firebase") subscribeEntries(f);
  });
  sortFolders();
  renderAll();
  toast("Backup restored.");
}

/* -------------------------------- quantity merge ---------------------------- */
function formatMergedQty(byUnit) {
  let grams = 0, ml = 0, pcs = 0;
  const others = {};
  Object.keys(byUnit).forEach((u) => {
    const k = lc(u);
    const v = Number(byUnit[u]) || 0;
    if (k === "kg") grams += v * 1000;
    else if (k === "g") grams += v;
    else if (k === "litre" || k === "liter" || k === "l") ml += v * 1000;
    else if (k === "ml") ml += v;
    else if (k === "dozen") pcs += v * 12;
    else if (k === "pcs" || k === "piece" || k === "pieces") pcs += v;
    else others[u] = (others[u] || 0) + v;
  });
  const parts = [];
  const two = (big, small, bigName, smallName, factor) => {
    const b = Math.floor(big / factor);
    const s = Math.round((big - b * factor) * 1000) / 1000;
    return (b > 0 ? `${b} ${bigName}` : "") + (b > 0 && s > 0 ? " " : "") + (s > 0 ? `${s} ${smallName}` : "");
  };
  grams = Math.round(grams);
  if (grams > 0) parts.push(two(grams, 0, "kg", "g", 1000));
  ml = Math.round(ml);
  if (ml > 0) parts.push(two(ml, 0, "litre", "ml", 1000));
  pcs = Math.round(pcs * 1000) / 1000;
  if (pcs > 0) parts.push(two(pcs, 0, "dozen", "pcs", 12));
  Object.keys(others).forEach((u) => {
    const v = Math.round(others[u] * 1000) / 1000;
    if (v > 0) parts.push(`${v} ${u}`);
  });
  return parts.length ? parts.join(" + ") : "–";
}

/* --------------------------------- rendering -------------------------------- */
function folderTotals(f) {
  const dep = f.deposits.filter((d) => d.status === CFG.ACTIVE).reduce((s, d) => s + num(d.amount), 0);
  const exp = f.expenses.filter((e) => e.status === CFG.ACTIVE).reduce((s, e) => s + num(e.amount), 0);
  return { dep, exp, balance: num(f.openingBalance) + dep - exp };
}

function renderFolders() {
  $("folderSummaryLine").textContent = `Total Folders: ${S.folders.length}`;
  $("folderGrid").innerHTML = S.folders.map((f) => {
    const st = folderTotals(f);
    return `
    <div class="folder-card" data-action="openFolder" data-id="${esc(f.id)}" role="button" tabindex="0">
      <div>
        <div class="folder-top">
          <div><h3 class="folder-name">${esc(f.name)}</h3>
            <div class="folder-meta">📅 ${esc(fmtDate(f.createdDate))} • 🕒 ${esc(f.createdTime || "")}</div></div>
          <span class="badge badge-active">${f.deposits.length + f.expenses.length} entries</span>
        </div>
        ${f.note ? `<div class="folder-meta" style="margin-top:6px;">${esc(f.note)}</div>` : ""}
      </div>
      <div class="folder-stats">
        <div><div class="f-stat-lbl">Deposit</div><div class="f-stat-val" style="color:var(--ok-fg);">${fmtMoney(st.dep)}</div></div>
        <div><div class="f-stat-lbl">Expense</div><div class="f-stat-val" style="color:var(--sienna);">${fmtMoney(st.exp)}</div></div>
        <div><div class="f-stat-lbl">Balance</div><div class="f-stat-val" style="color:var(--forest);">${fmtMoney(st.balance)}</div></div>
      </div>
      <div class="folder-foot">
        <span class="folder-meta">Default Payer: ${esc(f.defaultPayer || "Self")}</span>
        <span style="font-size:12px; font-weight:700; color:var(--forest);">Open Folder →</span>
      </div>
    </div>`;
  }).join("");
}

function renderChart(dArr, eArr) {
  const max = Math.max(1, ...dArr, ...eArr);
  const W = 640, H = 220, padL = 6, padB = 24, padT = 10;
  const plotH = H - padB - padT;
  const gw = (W - padL * 2) / 12;
  const bw = Math.min(16, gw / 2 - 2);
  let s = `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Deposit versus expense for each month">`;
  [0, 0.5, 1].forEach((t) => {
    const y = padT + plotH * (1 - t);
    s += `<line class="grid" x1="${padL}" x2="${W - padL}" y1="${y}" y2="${y}" />`;
  });
  for (let i = 0; i < 12; i++) {
    const cx = padL + gw * i + gw / 2;
    const hd = (dArr[i] / max) * plotH;
    const he = (eArr[i] / max) * plotH;
    s += `<rect class="bar-dep" x="${cx - bw - 1}" y="${padT + plotH - hd}" width="${bw}" height="${hd}" rx="2"><title>${monNames()[i]} deposit ${fmtMoney(dArr[i])}</title></rect>`;
    s += `<rect class="bar-exp" x="${cx + 1}" y="${padT + plotH - he}" width="${bw}" height="${he}" rx="2"><title>${monNames()[i]} expense ${fmtMoney(eArr[i])}</title></rect>`;
    s += `<text x="${cx}" y="${H - 8}" text-anchor="middle">${monNames()[i]}</text>`;
  }
  return s + "</svg>";
}

function matrixShell(boxId, label, headCells, bodyRows) {
  $(boxId).innerHTML = `<div class="table-wrap"><table class="matrix"><thead><tr><th>${esc(label)}</th>${headCells}<th class="num">Total</th></tr></thead><tbody>${bodyRows}</tbody></table></div>`;
}

function buildMatrix(boxId, label, rowKeys, rows, keyGetter) {
  const box = $(boxId);
  if (rowKeys.length === 0) {
    box.innerHTML = `<div class="empty-note">No ${esc(label.toLowerCase())} added yet</div>`;
    return;
  }
  const known = new Map(rowKeys.map((k, i) => [lc(k), i]));
  const grid = rowKeys.map(() => Array(12).fill(0));
  const other = Array(12).fill(0);
  const total = Array(12).fill(0);
  rows.forEach((r) => {
    const m = monthIdx(r.date);
    const amt = num(r.amount);
    total[m] += amt;
    const i = known.get(lc(keyGetter(r)));
    if (i === undefined) other[m] += amt; else grid[i][m] += amt;
  });
  const names = monNames();
  const sumOf = (arr) => arr.reduce((a, b) => a + b, 0);
  const items = rowKeys.map((k, i) => [k, grid[i], ""]);
  if (other.some((v) => v)) items.push(["Other (not in list)", other, ""]);
  items.push(["Total Expense", total, "total-row"]);

  if (effView() === "table") {
    matrixShell(boxId, label, names.map((m) => `<th class="num">${m}</th>`).join(""),
      items.map(([n, arr, cls]) => `<tr${cls ? ` class="${cls}"` : ""}><td>${esc(n)}</td>${arr.map((v) => `<td class="num">${fmtMoney(v)}</td>`).join("")}<td class="num">${fmtMoney(sumOf(arr))}</td></tr>`).join(""));
  } else {
    box.innerHTML = items.map(([n, arr, cls]) => `
      <div class="mcard ${cls ? "mc-total" : ""}">
        <div class="mc-h"><span>${esc(n)}</span><b>${fmtMoney(sumOf(arr))}</b></div>
        <div class="mc-g">${arr.map((v, i) => `<i class="${v ? "" : "z"}"><em>${names[i]}</em>${shortMoney(v)}</i>`).join("")}</div>
      </div>`).join("");
  }
}

function buildQtyMatrix(items, rows) {
  const box = $("qtyMatrix");
  if (items.length === 0) {
    box.innerHTML = `<div class="empty-note">No items added yet</div>`;
    return;
  }
  const idx = new Map(items.map((it, i) => [lc(it.name), i]));
  const month = items.map(() => Array.from({ length: 12 }, () => ({})));
  const total = items.map(() => ({}));
  rows.forEach((r) => {
    const i = idx.get(lc(r.item));
    const m = monthIdx(r.date);
    const q = num(r.qty);
    const u = String(r.unit || "").trim();
    if (i === undefined || q <= 0 || !u) return;
    month[i][m][u] = (month[i][m][u] || 0) + q;
    total[i][u] = (total[i][u] || 0) + q;
  });
  const names = monNames();
  if (effView() === "table") {
    matrixShell("qtyMatrix", "Item", names.map((m) => `<th class="num">${m}</th>`).join(""),
      items.map((it, i) => `<tr><td>${esc(it.name)}</td>${month[i].map((b) => `<td class="num">${esc(formatMergedQty(b))}</td>`).join("")}<td class="num">${esc(formatMergedQty(total[i]))}</td></tr>`).join(""));
  } else {
    box.innerHTML = items.map((it, i) => `
      <div class="mcard">
        <div class="mc-h"><span>${esc(it.name)}</span><b>${esc(formatMergedQty(total[i]))}</b></div>
        <div class="mc-g q">${month[i].map((b, k) => { const t = formatMergedQty(b); return `<i class="${t === "–" ? "z" : ""}"><em>${names[k]}</em>${esc(t)}</i>`; }).join("")}</div>
      </div>`).join("");
  }
}

function renderDashboard(f) {
  const year = Number($("dashYear").value) || fyOf(todayISO());
  const ys = yearStartISO(year);
  const activeDep = f.deposits.filter((d) => d.status === CFG.ACTIVE);
  const activeExp = f.expenses.filter((e) => e.status === CFG.ACTIVE);
  const sum = (arr) => arr.reduce((s, x) => s + num(x.amount), 0);

  const openingYear = num(f.openingBalance)
    + sum(activeDep.filter((d) => d.date < ys))
    - sum(activeExp.filter((e) => e.date < ys));
  const yDep = activeDep.filter((d) => fyOf(d.date) === year);
  const yExp = activeExp.filter((e) => fyOf(e.date) === year);
  const totalDepYear = sum(yDep);
  const totalExpYear = sum(yExp);
  const totalVatYear = sum(yExp.filter((e) => isVat(e.category) || isVat(e.item)));
  const closingYear = openingYear + totalDepYear - totalExpYear;
  const currentAll = num(f.openingBalance) + sum(activeDep) - sum(activeExp);

  renderNotices(f, currentAll);
  renderViewSwitch();
  $("kpiGrid").innerHTML = `
    <div class="kpi"><div class="kpi-label">Opening (${fyLabel(year)})</div><div class="kpi-val">${fmtMoney(openingYear)}</div></div>
    <div class="kpi"><div class="kpi-label">Total Deposit (${fyLabel(year)})</div><div class="kpi-val" style="color:var(--ok-fg);">${fmtMoney(totalDepYear)}</div></div>
    <div class="kpi"><div class="kpi-label">Total Expense (${fyLabel(year)})</div><div class="kpi-val" style="color:var(--sienna);">${fmtMoney(totalExpYear)}</div></div>
    <div class="kpi"><div class="kpi-label">Total VAT (${fyLabel(year)})</div><div class="kpi-val">${fmtMoney(totalVatYear)}</div></div>
    <div class="kpi highlight-ok"><div class="kpi-label">Closing (${fyLabel(year)})</div><div class="kpi-val">${fmtMoney(closingYear)}</div></div>
    <div class="kpi highlight-info"><div class="kpi-label">Current Balance (All Time)</div><div class="kpi-val">${fmtMoney(currentAll)}</div></div>`;

  const dM = Array(12).fill(0);
  const eM = Array(12).fill(0);
  yDep.forEach((d) => { dM[monthIdx(d.date)] += num(d.amount); });
  yExp.forEach((e) => { eM[monthIdx(e.date)] += num(e.amount); });
  let run = openingYear, sd = 0, se = 0;
  $("monthSummaryBody").innerHTML = monFull().map((name, i) => {
    const net = dM[i] - eM[i];
    run += net; sd += dM[i]; se += eM[i];
    return `<tr><td>${name}</td><td class="num">${fmtMoney(dM[i])}</td><td class="num">${fmtMoney(eM[i])}</td><td class="num">${fmtMoney(net)}</td><td class="num">${fmtMoney(run)}</td></tr>`;
  }).join("") + `<tr class="total-row"><td>Total</td><td class="num">${fmtMoney(sd)}</td><td class="num">${fmtMoney(se)}</td><td class="num">${fmtMoney(sd - se)}</td><td class="num">${fmtMoney(run)}</td></tr>`;

  $("monthChart").innerHTML = renderChart(dM, eM);

  const cats = f.expenseCategories.filter((c) => !isVat(c)).concat([CFG.VAT_NAME]);
  buildMatrix("catMatrix", "Category", cats, yExp, (r) => r.category || "Other");
  const items = f.items.filter((it) => !isVat(it.name));
  buildQtyMatrix(items, yExp);
  buildMatrix("itemMatrix", "Item", items.map((i) => i.name).concat([CFG.VAT_NAME]), yExp, (r) => r.item || "Other");

  const methods = Array.from(new Set([...f.paymentMethods, ...activeDep.map((d) => d.method), ...activeExp.map((e) => e.method)].filter(Boolean)));
  $("methodSummaryBody").innerHTML = methods.map((m) => {
    const dy = sum(yDep.filter((d) => d.method === m));
    const ey = sum(yExp.filter((e) => e.method === m));
    const net = sum(activeDep.filter((d) => d.method === m)) - sum(activeExp.filter((e) => e.method === m));
    return `<tr><td>${esc(m)}</td><td class="num">${fmtMoney(dy)}</td><td class="num">${fmtMoney(ey)}</td><td class="num">${fmtMoney(dy - ey)}</td><td class="num">${fmtMoney(net)}</td></tr>`;
  }).join("");
}

function statusBadge(e) {
  return `<span class="badge ${e.status === CFG.ACTIVE ? "badge-active" : "badge-cancelled"}">${esc(e.status)}</span>`;
}

function actionCell(type, e) {
  const edit = type === "deposit" ? "editDeposit" : "editExpense";
  return `<td class="act-cell">
    <button class="icon-btn" data-action="${edit}" data-id="${esc(e.id)}" aria-label="Edit ${esc(e.receiptNo)}">✎</button>
    <button class="icon-btn danger" data-action="deleteEntry" data-type="${type}" data-id="${esc(e.id)}" aria-label="Delete ${esc(e.receiptNo)}">🗑</button></td>`;
}

function renderLedgers(f) {
  const dep = filteredEntries(f, "deposit");
  const exp = filteredEntries(f, "expense");
  const info = (rows, total) => {
    const act = rows.filter((r) => r.status === CFG.ACTIVE).reduce((s, r) => s + num(r.amount), 0);
    return `Showing ${rows.length} of ${total} entries • Active total: ${fmtMoney(act)}`;
  };
  $("depLedgerInfo").textContent = info(dep, f.deposits.length);
  $("expLedgerInfo").textContent = info(exp, f.expenses.length);

  const row = (type, sel, e, cells) => `
    <tr class="${sel.has(e.id) ? "selected-row" : ""}">
      <td><input type="checkbox" ${sel.has(e.id) ? "checked" : ""} data-change="rowSel" data-type="${type}" data-id="${esc(e.id)}" aria-label="Select ${esc(e.receiptNo)}" /></td>
      ${cells}${actionCell(type, e)}</tr>`;

  $("depositTableBody").innerHTML = dep.map((e) => row("deposit", S.selDep, e,
    `<td>${esc(e.receiptNo)}</td><td>${esc(fmtDate(e.date))}</td><td>${esc(e.payer)}</td><td>${esc(e.category)}</td>
     <td class="num">${fmtMoney(e.amount)}</td><td>${esc(e.method)}</td><td>${statusBadge(e)}</td>`)).join("")
    || `<tr><td colspan="9" style="text-align:center; color:var(--muted);">No deposits to show</td></tr>`;

  $("expenseTableBody").innerHTML = exp.map((e) => row("expense", S.selExp, e,
    `<td>${esc(e.receiptNo)}</td><td>${esc(fmtDate(e.date))}</td><td>${esc(e.payer)}</td><td>${esc(e.category)}</td><td>${esc(e.item)}</td>
     <td class="num">${e.qty === "" ? "" : esc(e.qty)}</td><td>${esc(e.unit || "")}</td><td class="num">${fmtMoney(e.amount)}</td>
     <td>${esc(e.method)}</td><td>${statusBadge(e)}</td>`)).join("")
    || `<tr><td colspan="12" style="text-align:center; color:var(--muted);">No expenses to show</td></tr>`;
}

/* ------------------------- notices: budget, balance, backup ----------------- */
function renderNotices(f, balance) {
  const out = [];
  const ym = todayISO().slice(0, 7);
  const spent = f.expenses.filter((e) => e.status === CFG.ACTIVE && String(e.date).startsWith(ym)).reduce((s, e) => s + num(e.amount), 0);
  if (f.budgetMonthly > 0) {
    const pct = Math.round((spent / f.budgetMonthly) * 100);
    const cls = pct >= 100 ? "over" : pct >= 80 ? "warn" : "ok";
    const sub = pct >= 100 ? `⚠ বাজেট ${fmtMoney(spent - f.budgetMonthly)} পার হয়েছে`
      : pct >= 80 ? `⚠ বাজেটের ${toBnDigits(pct)}% খরচ হয়ে গেছে`
      : `${toBnDigits(pct)}% খরচ — আর ${fmtMoney(f.budgetMonthly - spent)} বাকি`;
    out.push(`<div class="notice ${cls}"><div class="nc-row"><span>এই মাসের বাজেট</span><b>${fmtMoney(spent)} / ${fmtMoney(f.budgetMonthly)}</b></div>
      <div class="pb"><i style="width:${Math.min(100, Math.max(0, pct))}%"></i></div><div class="nc-sub">${sub}</div></div>`);
  }
  if (f.lowBalance > 0 && balance < f.lowBalance) {
    out.push(`<div class="notice over">⚠ ব্যালেন্স ${fmtMoney(balance)} — সীমা ${fmtMoney(f.lowBalance)}-এর নিচে নেমেছে</div>`);
  }
  const total = S.folders.reduce((s, x) => s + x.deposits.length + x.expenses.length, 0);
  if (P.remind && total >= 5) {
    const days = P.lastBackup ? Math.floor((Date.now() - new Date(P.lastBackup + "T00:00:00").getTime()) / 86400000) : null;
    if (days === null || days >= 30) {
      out.push(`<div class="notice warn"><div class="nc-row"><span>${days === null ? "এখনো কোনো ব্যাকআপ নেওয়া হয়নি" : `${toBnDigits(days)} দিন ব্যাকআপ নেওয়া হয়নি`}</span>
        <button class="btn btn-sm" data-action="exportJson">Backup নিন</button></div></div>`);
    }
  }
  $("noticeBox").innerHTML = out.join("");
}

function renderViewSwitch() {
  $("viewSwitch").innerHTML = ["card", "table"].map((v) =>
    `<button class="${P.view === v ? "on" : ""}" data-action="setPref" data-key="view" data-val="${v}">${v === "card" ? "কার্ড ভিউ" : "টেবিল ভিউ"}</button>`).join("");
}

/* ------------------------------ app settings UI ------------------------------ */
function seg(key, opts, cur) {
  return `<div class="seg">${opts.map(([v, l]) => `<button class="${String(cur) === String(v) ? "on" : ""}" data-action="setPref" data-key="${key}" data-val="${v}">${l}</button>`).join("")}</div>`;
}
const srow = (label, ctl, sub) => `<div class="srow"><div class="sl">${label}${sub ? `<small>${sub}</small>` : ""}</div>${ctl}</div>`;
const tgl = (key, on) => `<button class="tg ${on ? "on" : ""}" data-action="togglePref" data-key="${key}" role="switch" aria-checked="${on}"></button>`;

function renderAppSettings(f) {
  const opt = (list, cur) => `<option value="">—</option>` + list.map((v) => `<option value="${esc(v)}" ${sameName(v, cur) ? "selected" : ""}>${esc(v)}</option>`).join("");
  const dots = Object.keys(COLORS).map((k) => `<button class="cdot ${P.color === k ? "on" : ""}" style="background:${COLORS[k][0]}" data-action="setPref" data-key="color" data-val="${k}" aria-label="${k}"></button>`).join("");
  $("appSettings").innerHTML =
    srow("থিম", seg("theme", [["light", "Light"], ["dark", "Dark"], ["auto", "Auto"]], P.theme)) +
    srow("লেখার সাইজ", seg("fs", [["S", "A−"], ["N", "Normal"], ["L", "Large"], ["XL", "XL"]], P.fs)) +
    srow("ড্যাশবোর্ড ভিউ", seg("view", [["card", "কার্ড"], ["table", "টেবিল"]], P.view), "ফোন আড়াআড়ি ধরলে বা বড় স্ক্রিনে নিজে থেকে টেবিল দেখাবে") +
    srow("থিম রং", `<div class="dots">${dots}</div>`) +
    srow("মুদ্রার চিহ্ন", seg("currency", [["none", "নেই"], ["taka", "৳"], ["tk", "Tk"]], P.currency)) +
    srow("সংখ্যা", seg("digits", [["en", "1,234"], ["bn", "১,২৩৪"]], P.digits)) +
    srow("অর্থবছর শুরু", seg("fyStart", [[1, "Jan"], [7, "Jul"]], P.fyStart), "জুলাই বাছলে হিসাব জুলাই–জুন হবে") +
    srow("ডিফল্ট Payment", `<select class="sel-sm" data-change="prefSelect" data-key="defMethod">${opt(f ? f.paymentMethods : [], P.defMethod)}</select>`) +
    srow("ডিফল্ট Category", `<select class="sel-sm" data-change="prefSelect" data-key="defCategory">${opt(f ? f.expenseCategories : [], P.defCategory)}</select>`) +
    srow("ব্যাকআপ রিমাইন্ডার", tgl("remind", P.remind), "৩০ দিন ব্যাকআপ না নিলে মনে করাবে") +
    srow("মোছার আগে নিশ্চিতকরণ", tgl("confirmDel", P.confirmDel), "বন্ধ থাকলেও মোছার পর Undo পাবেন");

  const bk = P.lastBackup ? `সর্বশেষ ব্যাকআপ: ${fmtDate(P.lastBackup)}` : "এখনো ব্যাকআপ নেওয়া হয়নি";
  $("backupInfo").textContent = bk;

  $("securitySettings").innerHTML =
    srow("অ্যাপ লক (PIN)", P.pinHash
      ? `<div class="btn-row"><button class="btn btn-sec btn-sm" data-action="pinChange">বদলান</button><button class="btn btn-danger btn-sm" data-action="pinOff">বন্ধ করুন</button></div>`
      : `<button class="btn btn-sm" data-action="pinSet">PIN সেট করুন</button>`,
      P.pinHash ? "অ্যাপ খুলতে ৪ সংখ্যার PIN লাগবে" : "অ্যাপ খুলতে ৪ সংখ্যার PIN লাগবে") +
    `<div class="hint">PIN শুধু পর্দা আড়াল করে, ব্যাংকের মতো এনক্রিপশন নয়। ভুলে গেলে সাইন আউট করে আবার ঢুকতে হবে।</div>`;

  $("aboutSettings").innerHTML =
    srow("অ্যাপ ভার্শন", `<b>${APP_VERSION_LABEL}</b>`) +
    srow("নতুন ভার্শন", `<button class="btn btn-sec btn-sm" data-action="checkUpdate">আপডেট আছে কি?</button>`) +
    srow(S.user ? esc(S.user.name) : "অ্যাকাউন্ট", `<button class="btn btn-danger btn-sm" data-action="signOut">${S.user && S.user.mode === "local" ? "Exit" : "Sign out"}</button>`, S.user ? esc(S.user.email) : "");
}

function renderBudgetSettings(f) {
  $("setBudget").value = f.budgetMonthly || "";
  $("setLowBal").value = f.lowBalance || "";
  $("recurringList").innerHTML = f.recurring.length
    ? f.recurring.map((r) => `<div class="srow"><div class="sl">${esc(r.name)}<small>প্রতি মাসের ${toBnDigits(r.day)} তারিখ • ${esc(r.category || "")} • ${esc(r.method || "")}</small></div>
        <div style="display:flex; gap:8px; align-items:center;"><b>${fmtMoney(r.amount)}</b>
        <button class="tag-btn danger" data-action="delRecurring" data-id="${esc(r.id)}" aria-label="Remove ${esc(r.name)}">✕</button></div></div>`).join("")
    : `<div class="empty-note">কোনো নিয়মিত খরচ নেই</div>`;
}

function saveBudget() {
  const f = getActive();
  if (!f) return;
  f.budgetMonthly = Math.max(0, num($("setBudget").value));
  f.lowBalance = Math.max(0, num($("setLowBal").value));
  store().saveFolder(f);
  renderAll();
  toast("বাজেট সেভ হয়েছে।");
}

function setPref(d) {
  P[d.key] = d.key === "fyStart" ? Number(d.val) : d.val;
  savePrefs();
  applyPrefs();
  renderAll();
}

function togglePref(d) {
  P[d.key] = !P[d.key];
  savePrefs();
  renderAll();
}

/* ------------------------------ recurring expenses --------------------------- */
function openRecurring() {
  const f = getActive();
  if (!f) return;
  $("recName").value = "";
  $("recAmount").value = "";
  $("recDay").value = "1";
  const fill = (id, list, sel) => { $(id).innerHTML = list.map((v) => `<option value="${esc(v)}" ${sameName(v, sel) ? "selected" : ""}>${esc(v)}</option>`).join(""); };
  fill("recCat", f.expenseCategories, pickDefault(f.expenseCategories, P.defCategory));
  fill("recMethod", f.paymentMethods, pickDefault(f.paymentMethods, P.defMethod));
  hideEl("recMsg");
  openModal("recModal");
}

const monthAdd = (ym, n) => {
  let [y, m] = ym.split("-").map(Number);
  m += n;
  y += Math.floor((m - 1) / 12);
  m = (((m - 1) % 12) + 12) % 12 + 1;
  return `${y}-${pad2(m)}`;
};

function saveRecurring() {
  const f = getActive();
  if (!f) return;
  const name = $("recName").value.trim();
  const amount = Number($("recAmount").value);
  const day = Math.min(28, Math.max(1, Math.round(Number($("recDay").value)) || 1));
  if (!name || isVat(name)) return setMsg("recMsg", "err", "একটি নাম লিখুন (যেমন: বাসা ভাড়া)।");
  if (!amount || amount <= 0) return setMsg("recMsg", "err", "টাকার পরিমাণ লিখুন।");
  const today = todayISO();
  const cur = today.slice(0, 7);
  // Start from the next occurrence so this month's bill you may have already entered is not duplicated.
  const last = Number(today.slice(8, 10)) >= day ? cur : monthAdd(cur, -1);
  f.recurring.push({ id: uid("rec"), name, amount, day, category: $("recCat").value, method: $("recMethod").value, last });
  store().saveFolder(f);
  closeModal("recModal");
  renderAll();
  toast("নিয়মিত খরচ যোগ হয়েছে।");
  runRecurring(f);
}

function delRecurring(d) {
  const f = getActive();
  if (!f) return;
  f.recurring = f.recurring.filter((r) => r.id !== d.id);
  store().saveFolder(f);
  renderAll();
}

function runRecurring(f) {
  if (!f || !f.recurring || f.recurring.length === 0) return;
  const today = todayISO();
  const curYM = today.slice(0, 7);
  const curDay = Number(today.slice(8, 10));
  const made = [];
  let changed = false;
  let n = maxReceipt(f, "expense");
  f.recurring.forEach((r) => {
    let ym = r.last ? monthAdd(r.last, 1) : curYM;
    let guard = 0;
    while (ym <= curYM && guard++ < 24) {
      if (ym < curYM || curDay >= r.day) {
        const id = `exp_rec_${r.id}_${ym}`;
        if (!f.expenses.some((e) => e.id === id)) {
          made.push(normalizeEntry({
            id, receiptNo: fmtReceipt("expense", ++n), date: `${ym}-${pad2(r.day)}`, payer: f.defaultPayer || "Self",
            category: r.category || f.expenseCategories[0] || "", item: r.name, qty: "", unit: "", amount: r.amount,
            method: r.method || f.paymentMethods[0] || "", status: CFG.ACTIVE, createdAt: new Date().toISOString()
          }, "expense"));
        }
        r.last = ym;
        changed = true;
      } else break;
      ym = monthAdd(ym, 1);
    }
  });
  if (made.length) { made.forEach((e) => upsertLocal(f, e)); store().saveEntries(f, made); }
  if (changed) store().saveFolder(f);
  if (made.length) { renderAll(); toast(`${toBnDigits(made.length)}টি নিয়মিত খরচ যোগ হয়েছে।`); }
}

/* ----------------------------------- PIN lock -------------------------------- */
const LOCK = { mode: "", buf: "", first: "", next: "", busy: false };
let lastHidden = 0;

async function hashPin(pin) {
  const str = (P.pinSalt || "") + ":" + pin;
  try {
    const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(str));
    return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
  } catch {
    return "w" + btoa(unescape(encodeURIComponent(str)));
  }
}

function showLock(mode, title, next) {
  LOCK.mode = mode; LOCK.buf = ""; LOCK.first = ""; LOCK.next = next || ""; LOCK.busy = false;
  $("lockTitle").textContent = title;
  $("lockMsg").textContent = "";
  $("lockForgot").classList.toggle("hidden", mode !== "unlock");
  $("lockCancel").classList.toggle("hidden", mode === "unlock");
  drawLockDots();
  showEl("lockView");
}

function drawLockDots() {
  $("lockDots").innerHTML = [0, 1, 2, 3].map((i) => `<i class="${i < LOCK.buf.length ? "f" : ""}"></i>`).join("");
}

function lockKey(d) {
  if (LOCK.busy) return;
  if (d.k === "del") LOCK.buf = LOCK.buf.slice(0, -1);
  else if (LOCK.buf.length < 4) LOCK.buf += d.k;
  drawLockDots();
  if (LOCK.buf.length === 4) { LOCK.busy = true; setTimeout(lockComplete, 120); }
}

async function lockComplete() {
  const pin = LOCK.buf;
  LOCK.buf = "";
  try { await lockStep(pin); } finally { LOCK.busy = false; }
}

async function lockStep(pin) {
  const bad = (msg) => { $("lockMsg").textContent = msg; drawLockDots(); $("lockDots").classList.add("shake"); setTimeout(() => $("lockDots").classList.remove("shake"), 400); };
  if (LOCK.mode === "unlock" || LOCK.mode === "verify") {
    if ((await hashPin(pin)) !== P.pinHash) return bad("ভুল PIN, আবার চেষ্টা করুন");
    if (LOCK.mode === "unlock") { hideEl("lockView"); return; }
    if (LOCK.next === "off") {
      P.pinHash = ""; P.pinSalt = ""; savePrefs(); hideEl("lockView"); renderAll(); toast("PIN বন্ধ হয়েছে।");
    } else showLock("set1", "নতুন PIN দিন");
    return;
  }
  if (LOCK.mode === "set1") {
    LOCK.first = pin; LOCK.mode = "set2"; $("lockTitle").textContent = "আবার একই PIN দিন"; drawLockDots();
    return;
  }
  if (LOCK.mode === "set2") {
    if (pin !== LOCK.first) { LOCK.mode = "set1"; $("lockTitle").textContent = "নতুন PIN দিন"; return bad("মেলেনি, আবার প্রথম থেকে দিন"); }
    P.pinSalt = uid("s");
    P.pinHash = await hashPin(pin);
    savePrefs();
    hideEl("lockView");
    renderAll();
    toast("PIN চালু হয়েছে।");
  }
}

async function lockForgot() {
  let mode = "";
  try { mode = localStorage.getItem(CFG.MODE_KEY) || ""; } catch { /* ignore */ }
  if (mode === "google") {
    if (!confirm("PIN মুছে Sign out করা হবে। আবার Google দিয়ে ঢুকলে আপনার ক্লাউডের ডেটা ফিরে পাবেন। এগিয়ে যাবেন?")) return;
    try { if (fb && fb.auth) await fb.A.signOut(fb.auth); } catch { /* ignore */ }
  } else {
    if (!confirm("এই ডিভাইসের সব ডেটা মুছে PIN রিসেট হবে। (আগে ব্যাকআপ নিয়ে থাকলে Restore করা যাবে)। নিশ্চিত?")) return;
    try { localStorage.removeItem(CFG.LOCAL_KEY); localStorage.removeItem(CFG.LEGACY_LOCAL_KEY); } catch { /* ignore */ }
  }
  try { localStorage.removeItem(CFG.MODE_KEY); } catch { /* ignore */ }
  P.pinHash = ""; P.pinSalt = ""; savePrefs();
  location.reload();
}

function renderAll() {
  if (!S.user) return;
  renderFolders();
  const f = getActive();
  if (!f) return;
  $("activeFolderTitle").textContent = f.name;
  $("activeFolderMeta").textContent =
    `Created: ${fmtDate(f.createdDate)} at ${f.createdTime || ""} • Opening Balance: ${fmtMoney(f.openingBalance)}${f.note ? " • " + f.note : ""}`;
  $("topTitle").textContent = f.name.toUpperCase();
  renderDashboard(f);
  renderLedgers(f);
  renderSettings(f);
  renderAppSettings(f);
  renderBudgetSettings(f);
}

/* ------------------------------ events & actions ---------------------------- */
const ACTIONS = {
  signInGoogle, signInLocal: enterLocal, signOut: signOutNow,
  installPWA: async () => {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null;
    hideEl("installBtn");
  },
  openCreateFolder, createFolder, openFolder: (d) => openFolder(d.id), exitFolder,
  switchTab: (d) => switchTab(d.tab), closeModal: (d) => closeModal(d.id),
  openDeposit: () => openDeposit(), saveDeposit, editDeposit: (d) => openDeposit(d.id),
  openExpense, toggleExpItem, toggleExpVat, toggleAddCat: () => $("expAddCatBox").classList.toggle("hidden"),
  addExpCategory, toggleInlineItem: (d) => $("inlineItemBox_" + d.gi).classList.toggle("hidden"),
  addInlineItem, startBlankExpense, goExpStep2, backExpStep1, addExpRow, removeExpRow, toggleVatLine,
  saveExpenseBatch, editExpense: (d) => editExpense(d.id), saveExpEdit, deleteEntry,
  toggleStatus, exportCsv, importCsv,
  clearFilter: (d) => {
    S.filter[d.type] = { month: "", q: "" };
    const p = d.type === "deposit" ? "dep" : "exp";
    $(p + "MonthFilter").value = "";
    $(p + "Search").value = "";
    renderLedgers(getActive());
  },
  saveFolderSettings, deleteFolder,
  addListItem, editListItem, delListItem, saveListItem,
  addItem: () => openItemModal(null),
  editItem: (d) => openItemModal(getActive().items.find((i) => i.id === d.id)),
  delItem, saveItem, exportJson, importJson,
  setPref, togglePref, saveBudget, openRecurring, saveRecurring, delRecurring,
  lockKey, lockForgot,
  lockCancel: () => hideEl("lockView"),
  pinSet: () => showLock("set1", "নতুন PIN দিন"),
  pinChange: () => showLock("verify", "বর্তমান PIN দিন", "change"),
  pinOff: () => showLock("verify", "PIN বন্ধ করতে বর্তমান PIN দিন", "off"),
  checkUpdate: async () => {
    if (!swReg) return toast("এই ব্রাউজারে আপডেট চেক চলে না।");
    try { await swReg.update(); } catch { return toast("ইন্টারনেট সংযোগ দেখুন।"); }
    if (swReg.waiting) showUpdate(swReg.waiting); else toast("আপনি সর্বশেষ ভার্শনেই আছেন।");
  },
  applyUpdate: () => {
    if (waitingWorker) { applyingUpdate = true; waitingWorker.postMessage({ type: "SKIP_WAITING" }); }
    else location.reload();
  }
};

const ON_CHANGE = {
  dashYear: () => renderAll(),
  selectNew: (el) => $(el.dataset.inputId).classList.toggle("hidden", el.value !== "_new_"),
  rowSel: (el) => {
    const set = el.dataset.type === "deposit" ? S.selDep : S.selExp;
    if (el.checked) set.add(el.dataset.id); else set.delete(el.dataset.id);
    renderLedgers(getActive());
  },
  selAll: (el) => {
    const f = getActive();
    if (!f) return;
    const set = el.dataset.type === "deposit" ? S.selDep : S.selExp;
    filteredEntries(f, el.dataset.type).forEach((e) => { if (el.checked) set.add(e.id); else set.delete(e.id); });
    renderLedgers(f);
  },
  csvFile: onCsvFile,
  jsonFile: onJsonFile,
  expRow: onExpRowInput,
  prefSelect: (el) => { P[el.dataset.key] = el.value; savePrefs(); }
};

const ON_INPUT = {
  expRow: onExpRowInput,
  expVat: () => recalcExpenseTotals(),
  filterMonth: (el) => { S.filter[el.dataset.type].month = el.value; renderLedgers(getActive()); },
  filterQ: (el) => { S.filter[el.dataset.type].q = el.value; renderLedgers(getActive()); }
};

function bindEvents() {
  document.addEventListener("click", (ev) => {
    const el = ev.target.closest("[data-action]");
    if (!el) return;
    const fn = ACTIONS[el.dataset.action];
    if (fn) fn(el.dataset, el, ev);
  });
  document.addEventListener("keydown", (ev) => {
    if (ev.key !== "Enter" && ev.key !== " ") return;
    const el = ev.target.closest(".folder-card[data-action]");
    if (el) { ev.preventDefault(); ACTIONS[el.dataset.action](el.dataset, el, ev); }
  });
  document.addEventListener("change", (ev) => {
    const el = ev.target.closest("[data-change]");
    if (el && ON_CHANGE[el.dataset.change]) ON_CHANGE[el.dataset.change](el, ev);
  });
  document.addEventListener("input", (ev) => {
    const el = ev.target.closest("[data-input]");
    if (el && ON_INPUT[el.dataset.input]) ON_INPUT[el.dataset.input](el, ev);
  });
  window.addEventListener("online", updateSyncChip);
  window.addEventListener("offline", updateSyncChip);
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    showEl("installBtn");
  });
}

/* --------------------------------- service worker --------------------------- */
function showUpdate(worker) {
  waitingWorker = worker;
  showEl("updateBar");
}

function registerSW() {
  if (!("serviceWorker" in navigator) || !/^https?:$/.test(location.protocol)) return;
  navigator.serviceWorker.register("./sw.js").then((reg) => {
    swReg = reg;
    if (reg.waiting && navigator.serviceWorker.controller) showUpdate(reg.waiting);
    reg.addEventListener("updatefound", () => {
      const nw = reg.installing;
      if (!nw) return;
      nw.addEventListener("statechange", () => {
        if (nw.state === "installed" && navigator.serviceWorker.controller) showUpdate(nw);
      });
    });
  }).catch((e) => console.warn("Service worker registration failed:", e));
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (applyingUpdate) location.reload();
  });
}

/* ------------------------------------- boot --------------------------------- */
async function boot() {
  applyPrefs();
  bindEvents();
  registerSW();
  if (P.pinHash) showLock("unlock", "PIN দিন");
  if (window.matchMedia) {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onScheme = () => { if (P.theme === "auto") { applyPrefs(); renderAll(); } };
    mq.addEventListener ? mq.addEventListener("change", onScheme) : mq.addListener(onScheme);
    wideMQ.addEventListener ? wideMQ.addEventListener("change", scheduleRender) : wideMQ.addListener(scheduleRender);
  }
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) { lastHidden = Date.now(); return; }
    if (P.pinHash && lastHidden && Date.now() - lastHidden > 60000 && $("lockView").classList.contains("hidden")) showLock("unlock", "PIN দিন");
  });
  let lastMode = "";
  try { lastMode = localStorage.getItem(CFG.MODE_KEY) || ""; } catch { /* ignore */ }

  if (hasConfig) {
    try {
      await loadFirebase();
      try { await fb.A.getRedirectResult(fb.auth); } catch (e) { showAuthError(authErrorText(e)); }
      fb.A.onAuthStateChanged(fb.auth, (user) => {
        if (S.user && S.user.mode === "local") return;
        if (user) {
          S.booted = true;
          enterFirebase(user);
        } else if (S.user && S.user.mode === "firebase") {
          stopCloudSync();
          S.user = null; S.folders = []; S.activeId = null;
          updateChrome(); updateSyncChip();
        } else {
          S.booted = true;
          updateChrome();
        }
      });
    } catch (e) {
      console.warn("Firebase failed to load:", e);
      fb = null;
    }
  }

  if (lastMode === "local" && !S.user) {
    S.booted = true;
    enterLocal();
  } else if (!fb || lastMode !== "google") {
    // no Firebase session to wait for -> show sign-in screen
    S.booted = true;
    updateChrome();
  } else {
    // lastMode === "google": give Firebase a moment to restore the session
    setTimeout(() => { if (!S.booted) { S.booted = true; updateChrome(); } }, 3000);
  }
}

boot();

