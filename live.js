// Read-only live view: opened from the link in the WhatsApp message.
const params = new URLSearchParams(location.search);
const activeNow = activeShiftNow();
const viewDate = params.get("d") || activeNow.date;
const viewShift = params.get("s") === "N" ? "N" : (params.get("s") === "D" ? "D" : activeNow.shift);

let liveData = null;
let loadError = false;

function loadLive() {
  fetchSheet(viewDate, viewShift)
    .then(d => { liveData = d; loadError = false; renderLive(); })
    .catch(() => { loadError = true; renderLive(); });
}

function agoText(ts) {
  const mins = Math.floor((Date.now() - ts) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const h = Math.floor(mins / 60);
  return h < 24 ? `${h} hr ago` : `${Math.floor(h / 24)} days ago`;
}

function renderLive() {
  const slots = slotLabels(viewShift);
  const nowIdx = currentSlotIdx(viewDate, viewShift);
  const isLive = activeNow.date === viewDate && activeNow.shift === viewShift;
  document.getElementById("liveSub").textContent =
    `${displayDate(viewDate)} · ${viewShift === "D" ? "☀️ Day" : "🌙 Night"} · ${isLive ? "Now" : "Last slot"} ${slots[nowIdx]}`;

  const upd = document.getElementById("liveUpdated");
  const body = document.getElementById("liveBody");

  if (!liveData) {
    upd.textContent = "";
    body.innerHTML = `<div class="empty">${loadError
      ? "Could not load. Check your connection; it will retry automatically."
      : "No updates for this shift yet."}</div>`;
    return;
  }

  upd.textContent = `Updated ${agoText(liveData.updatedAt)}`;
  upd.classList.toggle("stale", Date.now() - liveData.updatedAt > 2.5 * 3.6e6);

  const roster = (liveData.roster || []).map(w => ({ name: w[0], role: w[1], ab: w[2], status: w[3] }));
  const present = roster.filter(w => w.status === "HW" || w.status === "HT");
  const htTag = w => (w.status === "HT" ? ` <span class="ht-tag">HT</span>` : "");

  // Machines
  const machines = liveData.machines || {};
  const machineHtml = MACHINES.map(m => {
    const st = MACHINE_STATES.includes(machines[m]) ? machines[m] : "off";
    return `<span class="${st}">M${m} ${MACHINE_STATE_LABELS[st]}</span>`;
  }).join("");

  // Now: group present workers by current work
  present.forEach(w => { w.now = workAt(liveData, w.name, nowIdx, w.role); });
  const order = workOrder(present.map(w => w.now.work));
  const nowHtml = order.map(role => {
    const items = present.filter(w => w.now.work === role);
    if (!items.length) return "";
    return `<div class="now-group">
      <div class="now-role">${escapeHtml(roleLabel(role))} (${items.length})</div>
      <div class="now-names">${items.map(w =>
        `${escapeHtml(w.name)}${htTag(w)}${w.now.result ? ` <b>${escapeHtml(w.now.result)}</b>` : ""}`).join(", ")}</div>
    </div>`;
  }).join("");

  const hwCount = present.filter(w => w.status === "HW").length;
  const ab = roster.filter(w => w.status === "A");
  const otherHtml = [
    ab.length ? `<div class="other-line">❌ <b>Absent (${ab.length}):</b> ${ab.map(w => escapeHtml(w.name)).join(", ")}</div>` : ""
  ].join("");

  // Timeline: worker × slot
  const sorted = order.flatMap(role => present.filter(w => w.now.work === role));
  const head = `<tr><th>Worker</th>${slots.map((s, i) => `<th class="${i === nowIdx ? "now" : ""}">${s}</th>`).join("")}</tr>`;
  const rows = sorted.map(w => {
    let prev = null;
    const cells = slots.map((_, i) => {
      if (isLive && i > nowIdx) return `<td class="future">·</td>`;
      const at = workAt(liveData, w.name, i, w.role);
      const changed = prev !== null && at.work !== prev;
      prev = at.work;
      const cls = changed ? "change" : (at.explicit || i === 0 ? "" : "carry");
      return `<td class="${cls}">${escapeHtml(shortLabel(at.work))}${at.result ? ` <b>${escapeHtml(at.result)}</b>` : ""}</td>`;
    }).join("");
    return `<tr><td class="name">${escapeHtml(w.name)}${htTag(w)}</td>${cells}</tr>`;
  }).join("");

  body.innerHTML = `
    <div class="live-machines">${machineHtml}</div>
    <div class="section-title">👷 Now doing (${present.length}) <span style="font-weight:500;color:#64748b">· Hiwood ${hwCount} · HiTech ${present.length - hwCount}</span></div>
    ${nowHtml || `<div class="empty">Nobody marked present.</div>`}
    ${otherHtml}
    <div class="section-title">🕑 2-hour timeline <span style="font-weight:500;color:#94a3b8">(blue = changed)</span></div>
    <div class="tl-wrap"><table class="tl">${head}${rows}</table></div>
  `;
}

loadLive();
setInterval(loadLive, 30000);
setInterval(renderLive, 30000);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) loadLive();
});
