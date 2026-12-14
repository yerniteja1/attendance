// Shared by the editor (app.js) and the live view (live.js).

// Paste the deployed Apps Script Web App URL here (see apps-script/Code.gs).
// Leave empty to run local-only (no live link sync).
const SCRIPT_URL = "https://script.google.com/macros/s/AKfycbyPdps7dibCfiNJWSKQBRzC2L8yvIZUVXM42ZeR55PuH-j_Cim8A6IDmy04hd5KNIM/exec";

const MACHINES = [1, 2, 3, 4, 5];
const MACHINE_TASKS = ["Mixing", "Cutting", "Hopping", "Cleaning", "Maintenance"];
const TASK_SHORT = { Mixing: "Mix", Cutting: "Cut", Hopping: "Hop", Cleaning: "Clean", Maintenance: "Maint" };

// Display priority (top to bottom). Custom work types are placed before TAIL_ROLES.
const GENERAL_ROLES = [
  "Mixers",
  "Cutting",
  "Grinding",
  "PVC",
  "WPC",
  "RUC",
  "RUC Sewing Bags",
  "Grinding Cleaning",
  "Floor Cleaning",
  "Shifting",
  "Others",
  "Office Work",
  "Maintenance Work",
  "Carpenter"
];
const TAIL_ROLES = ["Office Work", "Maintenance Work", "Carpenter"];

const ROLE_GROUPS = [
  { label: "Operators", roles: ["Operators"] },
  ...MACHINES.map(m => ({
    label: `Machine ${m}`,
    roles: MACHINE_TASKS.map(task => `M${m} ${task}`)
  })),
  { label: "General", roles: GENERAL_ROLES }
];

const ROLES = ROLE_GROUPS.flatMap(group => group.roles);

// Display labels (data values stay unchanged so existing workers keep working)
const ROLE_LABELS = {
  Mixers: "Mixing (Unassigned)"
};

// Group order for a set of works in use: known roles in priority order,
// with any custom work types inserted before Office / Maintenance / Carpenter.
function workOrder(works) {
  const extra = [...new Set(works)].filter(w => w && !ROLES.includes(w));
  const cut = ROLES.indexOf(TAIL_ROLES[0]);
  return [...ROLES.slice(0, cut), ...extra, ...ROLES.slice(cut)];
}

function roleLabel(role) {
  return ROLE_LABELS[role] || role;
}

// Compact label for pills/chips: "M4 Maintenance" -> "M4 Maint"
function shortLabel(role) {
  const m = /^M(\d) (\w+)$/.exec(role || "");
  if (m && TASK_SHORT[m[2]]) return `M${m[1]} ${TASK_SHORT[m[2]]}`;
  return roleLabel(role);
}

const MACHINE_STATES = ["off", "running", "willrun", "maintenance"];
const MACHINE_STATE_LABELS = {
  off: "Off",
  running: "Running",
  willrun: "Will Run",
  maintenance: "Maintenance"
};

// ---- 2-hour slots ----
const SLOT_COUNT = 6;
const SHIFT_START = { D: 8, N: 20 };

function fmtHour(h) {
  h = h % 24;
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return String(h12);
}

function slotLabels(shift) {
  const start = SHIFT_START[shift];
  return Array.from({ length: SLOT_COUNT }, (_, i) =>
    `${fmtHour(start + i * 2)}–${fmtHour(start + i * 2 + 2)}`);
}

// Index of the slot running "now" for a given shift date; clamps to 0..5
// (a past shift gives the last slot, a future one the first).
function currentSlotIdx(dateStr, shift, now = new Date()) {
  const [y, m, d] = dateStr.split("-").map(Number);
  const start = new Date(y, m - 1, d, SHIFT_START[shift], 0, 0);
  const hours = (now - start) / 3.6e6;
  return Math.max(0, Math.min(SLOT_COUNT - 1, Math.floor(hours / 2)));
}

// Which (date, shift) is running right now. Night shift before 8 AM belongs to yesterday.
function activeShiftNow(now = new Date()) {
  const h = now.getHours();
  const d = new Date(now);
  let shift = "D";
  if (h >= 20) shift = "N";
  else if (h < 8) { shift = "N"; d.setDate(d.getDate() - 1); }
  return { date: toISODate(d), shift };
}

function toISODate(d) {
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().split("T")[0];
}

function displayDate(iso) {
  const [y, m, d] = iso.split("-");
  return `${d}/${m}/${y}`;
}

// Work for a worker at slot s: latest explicit entry at or before s,
// else the role they started the shift with, else their roster role.
// Returns { work, result, explicit }.
function workAt(sheet, name, s, fallbackRole) {
  const entries = (sheet.log && sheet.log[name]) || {};
  const own = entries[s];
  for (let k = s; k >= 0; k--) {
    const e = entries[k];
    if (e && e.work) {
      return { work: e.work, result: (own && own.result) || "", explicit: k === s };
    }
  }
  const base = (sheet.base && sheet.base[name]) || fallbackRole || "";
  return { work: base, result: (own && own.result) || "", explicit: false };
}

function escapeHtml(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, c => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));
}

function sheetKey(date, shift) {
  return `${date}|${shift}`;
}

function fetchSheet(date, shift) {
  if (!SCRIPT_URL) return Promise.reject(new Error("SCRIPT_URL not set"));
  const url = `${SCRIPT_URL}?key=${encodeURIComponent(sheetKey(date, shift))}&t=${Date.now()}`;
  return fetch(url, { cache: "no-store" })
    .then(r => r.json())
    .then(res => (res && res.data) || null);
}
