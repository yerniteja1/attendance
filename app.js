    // Constants and slot helpers live in core.js

    function roleOptionsHtml(selectedRole) {
      return ROLE_GROUPS.map(group => `
        <optgroup label="${group.label}">
          ${group.roles.map(r => `<option value="${r}" ${r === selectedRole ? "selected" : ""}>${roleLabel(r)}</option>`).join("")}
        </optgroup>
      `).join("");
    }

    function renderNewRoleOptions() {
      document.getElementById("newRole").innerHTML = roleOptionsHtml("Mixers");
    }

    // Roster: [name, role, shiftAB, status]. role = what they are doing now.
    let workers = [];

    let machineStatus = {};
    try {
      machineStatus = JSON.parse(localStorage.getItem("hw_v6_machine_status") || "{}");
    } catch (e) {
      machineStatus = {};
    }

    const ROSTER_KEY = "hw_v6_roster";

    // Defaults come from workers.json
    function loadDefaults() {
      return fetch('workers.json', { cache: 'no-store' })
        .then(response => response.json());
    }

    // Use the last saved roster from localStorage; fall back to workers.json
    function loadSavedRoster() {
      try {
        const saved = JSON.parse(localStorage.getItem(ROSTER_KEY));
        return Array.isArray(saved) && saved.length ? saved : null;
      } catch (e) {
        return null;
      }
    }

    const savedRoster = loadSavedRoster();
    if (savedRoster) {
      workers = savedRoster; // rendered by the initial loadSheet() at the end of this file
    } else {
      loadDefaults()
        .then(data => {
          workers = data;
          render();
        })
        .catch(err => {
          console.error('Failed to load workers.json', err);
          workers = [];
          render();
        });
    }

    function resetToDefault() {
      if (!confirm("Reset all workers to default? Your saved changes will be lost.")) return;
      loadDefaults()
        .then(data => {
          workers = data;
          localStorage.removeItem(ROSTER_KEY);
          save();
        })
        .catch(err => {
          console.error('Failed to load workers.json', err);
          alert("Could not load default workers. Please check your connection and try again.");
        });
    }

    // ---- Current shift sheet (2-hour work log) ----
    const active = activeShiftNow();
    let curDate = active.date;
    let curShift = active.shift;
    let selSlot = 0;
    let sheet = null;
    document.getElementById("shiftDate").value = curDate;

    // Crew follows the shift: Day = A, Night = B
    function crew() {
      return curShift === "D" ? "A" : "B";
    }

    function sheetStorageKey() {
      return `hw_v6_sheet_${curDate}_${curShift}`;
    }

    function emptySheet() {
      return { date: curDate, shift: curShift, updatedAt: 0, base: {}, log: {} };
    }

    function isActiveShift() {
      const a = activeShiftNow();
      return a.date === curDate && a.shift === curShift;
    }

    // Remember the role each worker started the shift with, so earlier
    // slots keep showing it after their work changes later.
    function ensureBase() {
      workers.forEach(w => {
        if (!(w[0] in sheet.base)) sheet.base[w[0]] = w[1];
      });
    }

    function loadSheet() {
      flushPush();
      try {
        sheet = JSON.parse(localStorage.getItem(sheetStorageKey())) || emptySheet();
      } catch (e) {
        sheet = emptySheet();
      }
      sheet.base = sheet.base || {};
      sheet.log = sheet.log || {};
      selSlot = currentSlotIdx(curDate, curShift);
      render();
      pullRemote();
    }

    function pullRemote() {
      if (!SCRIPT_URL) return;
      const date = curDate, shift = curShift;
      fetchSheet(date, shift)
        .then(remote => {
          if (date !== curDate || shift !== curShift) return;
          if (remote) mergeCustomWorks(remote.customWorks);
          if (remote && remote.updatedAt > (sheet.updatedAt || 0)) {
            sheet = { date, shift, updatedAt: remote.updatedAt, base: remote.base || {}, log: remote.log || {} };
            localStorage.setItem(sheetStorageKey(), JSON.stringify(sheet));
            render();
          }
          setSync("ok");
        })
        .catch(() => setSync("error"));
    }

    function save() {
      ensureBase();
      sheet.updatedAt = Date.now();
      localStorage.setItem(ROSTER_KEY, JSON.stringify(workers));
      localStorage.setItem(sheetStorageKey(), JSON.stringify(sheet));
      render();
      schedulePush();
    }

    // ---- Sync to Google Sheet (Apps Script) ----
    let pushTimer = null;
    let syncState = SCRIPT_URL ? "ok" : "local";

    function setSync(state) {
      if (!SCRIPT_URL) state = "local";
      syncState = state;
      const el = document.getElementById("syncDot");
      if (!el) return;
      const labels = { ok: "✓ Synced", pending: "⟳ Saving…", error: "⚠ Offline", local: "Local only" };
      el.textContent = labels[state];
      el.className = `sync-dot sync-${state}`;
    }

    function buildPayload() {
      return {
        date: curDate,
        shift: curShift,
        updatedAt: sheet.updatedAt,
        slots: slotLabels(curShift),
        machines: machineStatus,
        base: sheet.base,
        log: sheet.log,
        roster: workers.filter(w => w[2] === crew()),
        customWorks
      };
    }

    function schedulePush() {
      if (!SCRIPT_URL) return;
      setSync("pending");
      clearTimeout(pushTimer);
      pushTimer = setTimeout(push, 1500);
    }

    // Send a pending change right away (before switching date/shift)
    function flushPush() {
      if (pushTimer) {
        clearTimeout(pushTimer);
        push();
      }
    }

    function push() {
      pushTimer = null;
      if (!SCRIPT_URL || !sheet) return;
      const body = JSON.stringify({ key: sheetKey(curDate, curShift), data: buildPayload() });
      fetch(SCRIPT_URL, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body
      })
        .then(r => r.json())
        .then(res => {
          if (!res || !res.ok) throw new Error("save failed");
          setSync("ok");
        })
        .catch(() => setSync("error"));
    }

    window.addEventListener("online", () => {
      if (syncState === "error") push();
    });

    // ---- Controls ----
    function changeDate(val) {
      if (!val) return;
      curDate = val;
      loadSheet();
    }

    function toggleDayNight() {
      curShift = curShift === "D" ? "N" : "D";
      loadSheet();
    }

    function selectSlot(i) {
      selSlot = i;
      render();
    }

    function moveToOtherShift(i) {
      const to = workers[i][2] === "A" ? "Night (B)" : "Day (A)";
      if (!confirm(`Move ${workers[i][0]} to ${to}?`)) return;
      toggleWorkerShift(i);
    }

    function toggleWorkerShift(i) {
      workers[i][2] = workers[i][2] === "A" ? "B" : "A";
      save();
    }

    function toggleMachine(num) {
      const current = machineStatus[num] || "off";
      const next = MACHINE_STATES[(MACHINE_STATES.indexOf(current) + 1) % MACHINE_STATES.length];
      machineStatus[num] = next;
      localStorage.setItem("hw_v6_machine_status", JSON.stringify(machineStatus));
      renderMachines();
      schedulePush();
    }

    function renderMachines() {
      document.querySelectorAll(".m-btn").forEach(btn => {
        const num = Number(btn.dataset.m);
        const state = MACHINE_STATES.includes(machineStatus[num]) ? machineStatus[num] : "off";
        btn.classList.remove("m-running", "m-willrun", "m-maintenance");
        if (state !== "off") btn.classList.add(`m-${state}`);
        btn.title = `M${num}: ${MACHINE_STATE_LABELS[state]} (tap to change)`;
      });
    }

    function renderDayNightBtn() {
      document.getElementById("shiftToggle").textContent = curShift === "D" ? "☀️ Day A" : "🌙 Night B";
    }

    function renderSlots() {
      const labels = slotLabels(curShift);
      const nowIdx = isActiveShift() ? currentSlotIdx(curDate, curShift) : -1;
      document.getElementById("slotStrip").innerHTML = labels.map((l, i) => `
        <button class="slot-chip ${i === selSlot ? "active" : ""} ${i === nowIdx ? "now" : ""}"
          onclick="selectSlot(${i})">${l}</button>
      `).join("");
    }

    function setStatus(i, status) {
      workers[i][3] = status;
      save();
    }

    function addWorker() {
      const input = document.getElementById("newName");
      const role = document.getElementById("newRole").value;
      const shift = document.getElementById("newShift").value;
      const name = input.value.trim();
      if (!name) return;
      workers.push([name, role, shift, "HW"]);
      input.value = "";
      save();
    }

    function removeWorker(i) {
      if (confirm(`Remove ${workers[i][0]}?`)) {
        workers.splice(i, 1);
        save();
      }
    }

    function getVisibleWorkers() {
      return workers
        .map((w, idx) => {
          const at = workAt(sheet, w[0], selSlot, w[1]);
          return { name: w[0], role: w[1], shift: w[2], status: w[3], idx, work: at.work, result: at.result, explicit: at.explicit };
        })
        .filter(w => w.shift === crew());
    }

    function nonOpCount(status) {
      return workers
        .filter(w => w[2] === crew())
        .filter(w => w[3] === status && w[1] !== "Operators").length;
    }

    function workPillHtml(w) {
      if (w.status === "A") return "";
      const label = w.work ? shortLabel(w.work) : "+ Assign";
      const result = w.result ? ` · <b>${escapeHtml(w.result)}</b>` : "";
      return `<button class="work-pill ${w.explicit ? "" : "inherited"}" onclick="openPicker(${w.idx})">${escapeHtml(label)}${result}</button>`;
    }

    function render() {
      if (!sheet) return;
      ensureBase();
      renderDayNightBtn();
      renderMachines();
      renderSlots();
      setSync(syncState);

      document.getElementById("newShift").value = crew();

      const summary = [
        nonOpCount("HW") > 0 ? `HW: ${nonOpCount("HW")}` : null,
        nonOpCount("HT") > 0 ? `HT: ${nonOpCount("HT")}` : null,
        nonOpCount("A") > 0 ? `Abs: ${nonOpCount("A")}` : null
      ].filter(Boolean).join(" | ") || "0 non-ops";

      document.getElementById("counts").textContent = summary;

      const visible = getVisibleWorkers();
      const working = visible.filter(w => w.status !== "A");
      const order = workOrder(working.map(w => w.work));

      // Slot list: everyone present (Hiwood + HiTech mixed), grouped by work
      const workHtml = order.map(role => {
        const items = working.filter(w => w.work === role);
        if (!items.length) return "";
        return `
          <div class="group-title">${escapeHtml(roleLabel(role))} (${items.length})</div>
          ${items.map(cardHtml).join("")}
        `;
      }).join("");

      // Absent: folded away at the bottom, only to change attendance
      const folded = [["A", "❌ Absent"]].map(([st, title]) => {
        const items = visible.filter(w => w.status === st);
        if (!items.length) return "";
        return `
          <details class="fold" ${openFolds[st] ? "open" : ""} ontoggle="openFolds['${st}'] = this.open">
            <summary>${title} (${items.length})</summary>
            ${items.map(cardHtml).join("")}
          </details>
        `;
      }).join("");

      document.getElementById("list").innerHTML = workHtml + folded;
    }

    const openFolds = {};

    function statusSegHtml(w) {
      return `
        <div class="seg">
          <button class="${w.status === 'HW' ? 'active-hw' : ''}" onclick="setStatus(${w.idx},'HW')" title="Hiwood">HW</button>
          <button class="${w.status === 'HT' ? 'active-ht' : ''}" onclick="setStatus(${w.idx},'HT')" title="Sent to HiTech">HT</button>
          <button class="${w.status === 'A' ? 'active-a' : ''}" onclick="setStatus(${w.idx},'A')" title="Absent">Ab</button>
        </div>`;
    }

    function cardHtml(w) {
      return `
        <div class="row">
          <button class="badge-shift ${w.shift === 'A' ? 'shift-a' : 'shift-b'}" onclick="moveToOtherShift(${w.idx})" title="Move to ${w.shift === 'A' ? 'Night (B)' : 'Day (A)'}">${w.shift}</button>
          <span class="name">${escapeHtml(w.name)}</span>
          ${workPillHtml(w)}
          ${statusSegHtml(w)}
        </div>`;
    }

    // ---- Bottom-sheet work picker ----
    let pickerIdx = null;
    let pickedWork = "";

    function openPicker(i) {
      pickerIdx = i;
      const name = workers[i][0];
      const at = workAt(sheet, name, selSlot, workers[i][1]);
      pickedWork = at.work;
      document.getElementById("pickerTitle").textContent = name;
      document.getElementById("pickerSlot").textContent = `Slot ${slotLabels(curShift)[selSlot]}`;
      document.getElementById("pickerResult").value = at.result;
      renderPickerChips();
      document.getElementById("picker").classList.add("open");
    }

    function closePicker() {
      document.getElementById("picker").classList.remove("open");
      pickerIdx = null;
    }

    function pickWork(role) {
      pickedWork = role;
      renderPickerChips();
    }

    // Custom work types (added from the picker), shared via the Sheet
    const CUSTOM_KEY = "hw_v6_custom_works";
    let customWorks = [];
    try {
      customWorks = JSON.parse(localStorage.getItem(CUSTOM_KEY)) || [];
    } catch (e) {
      customWorks = [];
    }

    function saveCustomWorks() {
      localStorage.setItem(CUSTOM_KEY, JSON.stringify(customWorks));
    }

    function mergeCustomWorks(list) {
      (list || []).forEach(w => {
        if (!ROLES.includes(w) && !customWorks.includes(w)) customWorks.push(w);
      });
      saveCustomWorks();
    }

    function addCustomWork() {
      const input = document.getElementById("customWork");
      const v = input.value.trim().replace(/\s+/g, " ");
      if (!v) return;
      const known = [...ROLES, ...customWorks].find(r => r.toLowerCase() === v.toLowerCase());
      if (!known) {
        customWorks.push(v);
        saveCustomWorks();
      }
      input.value = "";
      pickWork(known || v);
    }

    function removeCustomWork(i) {
      if (!confirm(`Remove "${customWorks[i]}" from the list?`)) return;
      customWorks.splice(i, 1);
      saveCustomWorks();
      renderPickerChips();
    }

    function renderPickerChips() {
      const groups = ROLE_GROUPS.map(g => `
        <div class="chip-group">
          <div class="chip-group-label">${g.label}</div>
          <div class="chips">
            ${g.roles.map(r => `
              <button class="chip ${r === pickedWork ? "active" : ""}" onclick="pickWork('${r}')">
                ${escapeHtml(g.label.startsWith("Machine") ? TASK_SHORT[r.split(" ")[1]] : roleLabel(r))}
              </button>`).join("")}
          </div>
        </div>
      `).join("");

      const custom = `
        <div class="chip-group">
          <div class="chip-group-label">Custom work</div>
          <div class="chips">
            ${customWorks.map((r, i) => `
              <span class="chip custom ${r === pickedWork ? "active" : ""}">
                <button onclick="pickWork(customWorks[${i}])">${escapeHtml(r)}</button>
                <button class="chip-x" onclick="removeCustomWork(${i})" title="Remove from list">×</button>
              </span>`).join("")}
          </div>
          <div class="custom-add">
            <input id="customWork" placeholder="New work, e.g. Loading truck"
              onkeydown="if(event.key==='Enter') addCustomWork()" />
            <button class="add-btn" onclick="addCustomWork()">+ Add</button>
          </div>
        </div>`;

      document.getElementById("pickerChips").innerHTML = groups + custom;
    }

    // After any log change, the roster role follows what they are doing now
    function syncRoleToNow(i) {
      if (!isActiveShift()) return;
      const name = workers[i][0];
      workers[i][1] = workAt(sheet, name, currentSlotIdx(curDate, curShift), workers[i][1]).work;
    }

    function savePicker() {
      if (pickerIdx === null) return;
      const i = pickerIdx;
      const name = workers[i][0];
      const result = document.getElementById("pickerResult").value.trim();
      ensureBase();
      const entries = sheet.log[name] || (sheet.log[name] = {});
      delete entries[selSlot];
      const inherited = workAt(sheet, name, selSlot, workers[i][1]).work;
      if (pickedWork !== inherited || result) {
        entries[selSlot] = { work: pickedWork, result };
      }
      if (!Object.keys(entries).length) delete sheet.log[name];
      syncRoleToNow(i);
      closePicker();
      save();
    }

    function clearPickerSlot() {
      if (pickerIdx === null) return;
      const i = pickerIdx;
      const name = workers[i][0];
      if (sheet.log[name]) {
        delete sheet.log[name][selSlot];
        if (!Object.keys(sheet.log[name]).length) delete sheet.log[name];
      }
      syncRoleToNow(i);
      closePicker();
      save();
    }

    // ---- WhatsApp message ----
    function formatSectionBlock(list, useRoleHeaders) {
      let lines = [];
      let counter = 1;

      const ops = list.filter(w => w.work === "Operators");
      if (ops.length) {
        lines.push(`_Operators:_`);
        ops.forEach(w => lines.push(`• ${w.name}`));
      }

      workOrder(list.map(w => w.work)).filter(r => r !== "Operators").forEach(role => {
        const matched = list.filter(w => w.work === role);
        if (!matched.length) return;

        if (useRoleHeaders) {
          lines.push(`_${roleLabel(role)}:_`);
        }

        matched.forEach(w => lines.push(`${counter++}. ${w.name}${useRoleHeaders && w.result ? ` (${w.result})` : ""}`));
      });

      return lines.join("\n");
    }

    function buildSection(status, emoji, title, useRoleHeaders) {
      const list = getVisibleWorkers().filter(w => w.status === status);
      if (list.length <= 0) return null;

      const count = nonOpCount(status);
      const countTag = count > 0 ? ` (${count})` : "";
      return `${emoji} *${title}${countTag}:*\n${formatSectionBlock(list, useRoleHeaders)}`;
    }

    function buildMachineStatusBlock() {
      const groups = { running: [], willrun: [], maintenance: [], off: [] };
      MACHINES.forEach(num => {
        const state = MACHINE_STATES.includes(machineStatus[num]) ? machineStatus[num] : "off";
        groups[state].push(`M${num}`);
      });

      const lines = [];
      if (groups.running.length) lines.push(`🟢 Running: ${groups.running.join(", ")}`);
      if (groups.willrun.length) lines.push(`🟡 Will run: ${groups.willrun.join(", ")}`);
      if (groups.maintenance.length) lines.push(`🔴 Maintenance: ${groups.maintenance.join(", ")}`);
      if (groups.off.length && lines.length) lines.push(`⚪ Off: ${groups.off.join(", ")}`);

      if (!lines.length) return null;
      return `⚙️ *Machine Status:*\n${lines.join("\n")}`;
    }

    function buildMessage() {
      const shiftLabel = curShift === "D" ? "Day" : "Night";
      const subShiftTag = "";
      const slot = slotLabels(curShift)[selSlot];

      const blocks = [
        `*Production Manpower allocation ${displayDate(curDate)} - ${shiftLabel}${subShiftTag}*\n🕑 Slot ${slot}`,
        buildMachineStatusBlock(),
        buildSection("HW", "✅", "Hiwood", true),
        buildSection("HT", "🏭", "Sent to HiTech", false),
        buildSection("A", "❌", "Absent", false)
      ].filter(Boolean);

      return blocks.join("\n\n");
    }

    function sendWhatsApp() {
      flushPush();
      window.open("https://wa.me/?text=" + encodeURIComponent(buildMessage()), "_blank");
    }

    function copyText() {
      navigator.clipboard.writeText(buildMessage()).then(() => alert("Copied to clipboard!"));
    }

    // ---- 2-hour update: one PNG "mini Excel" + short caption ----
    function presentWorkers() {
      return getVisibleWorkers().filter(w => w.status !== "A");
    }

    // First slot of the shift: everyone (Hiwood + HiTech, Absent listed).
    // Later slots: Hiwood only.
    function snapshotWorkers() {
      return selSlot === 0 ? presentWorkers() : getVisibleWorkers().filter(w => w.status === "HW");
    }

    function fitText(ctx, text, maxW) {
      if (ctx.measureText(text).width <= maxW) return text;
      while (text.length > 1 && ctx.measureText(text + "…").width > maxW) text = text.slice(0, -1);
      return text + "…";
    }

    function buildSnapshotCanvas() {
      const labels = slotLabels(curShift);
      const first = selSlot === 0;
      const cols = first ? [0] : [selSlot - 1, selSlot]; // previous + current slot only
      const slots = cols.map(i => labels[i]);
      const people = snapshotWorkers();
      const hiwood = people.filter(w => w.status === "HW");
      const hitech = people.filter(w => w.status === "HT");
      const absent = first ? getVisibleWorkers().filter(w => w.status === "A") : [];
      const order = workOrder(hiwood.map(w => w.work)).filter(r => hiwood.some(w => w.work === r));
      const rowsSpec = order.flatMap(role => [
        { group: role, count: hiwood.filter(w => w.work === role).length },
        ...hiwood.filter(w => w.work === role).map(w => ({ w }))
      ]);
      // Below Hiwood: HiTech (sorted by work), then Absent
      if (hitech.length) {
        const htOrder = workOrder(hitech.map(w => w.work));
        rowsSpec.push({ group: "HiTech", count: hitech.length, hitech: true },
          ...htOrder.flatMap(role => hitech.filter(w => w.work === role)).map(w => ({ w })));
      }
      if (absent.length) {
        rowsSpec.push({ group: "Absent", count: absent.length, absent: true },
          ...absent.map(w => ({ w, absent: true })));
      }

      const S = 2, pad = 12, numW = 26, nameW = 150, slotW = cols.length === 1 ? 300 : 150;
      const headH = 52, thH = 24, rowH = 22, grpH = 20, footH = 0;
      const W = pad * 2 + numW + nameW + slots.length * slotW;
      const H = pad * 2 + headH + thH + rowsSpec.reduce((h, r) => h + (r.group ? grpH : rowH), 0) + footH;
      const tableW = W - pad * 2;

      const canvas = document.createElement("canvas");
      canvas.width = W * S;
      canvas.height = H * S;
      const ctx = canvas.getContext("2d");
      ctx.scale(S, S);
      ctx.textBaseline = "middle";
      const font = (w, px) => `${w} ${px}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;

      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, W, H);

      // Title block
      ctx.fillStyle = "#0f172a";
      ctx.fillRect(pad, pad, tableW, headH);
      ctx.fillStyle = "#fff";
      ctx.font = font(800, 15);
      ctx.fillText(fitText(ctx, `${displayDate(curDate)} · ${curShift === "D" ? "Day" : "Night"} · ${labels[selSlot]}`, tableW - 20), pad + 10, pad + 17);
      const running = MACHINES.filter(m => machineStatus[m] === "running").map(m => `M${m}`).join(", ") || "none";
      // Operators counted on their own; other counts exclude them
      const isOp = w => w.work === "Operators";
      const ops = hiwood.filter(isOp).length;
      const hw = hiwood.length - ops;
      const htOps = hitech.filter(isOp).length;
      const ht = hitech.length - htOps;
      const counts = first
        ? `Operators ${ops + htOps} · Hiwood ${hw} · HiTech ${ht} · Absent ${absent.length}`
        : `Operators ${ops} · Hiwood ${hw}`;
      ctx.fillStyle = "#cbd5e1";
      ctx.font = font(600, 11.5);
      ctx.fillText(fitText(ctx, `Running: ${running}   ·   ${counts}`, tableW - 20), pad + 10, pad + 38);

      // Column headers
      let y = pad + headH;
      ctx.fillStyle = "#334155";
      ctx.fillRect(pad, y, tableW, thH);
      ctx.fillStyle = "#fff";
      ctx.font = font(800, 11);
      ctx.fillText("#", pad + 8, y + thH / 2);
      ctx.fillText("Worker", pad + numW + 6, y + thH / 2);
      cols.forEach((c, j) => {
        const x = pad + numW + nameW + j * slotW;
        if (c === selSlot) {
          ctx.fillStyle = "#16a34a";
          ctx.fillRect(x, y, slotW, thH);
          ctx.fillStyle = "#fff";
        }
        ctx.fillText(labels[c], x + 6, y + thH / 2);
      });
      y += thH;

      // Rows
      let n = 0, stripe = 0;
      rowsSpec.forEach(r => {
        if (r.group) {
          if (r.hitech || r.absent) n = 0; // each section numbers from 1
          ctx.fillStyle = "#e2e8f0";
          ctx.fillRect(pad, y, tableW, grpH);
          ctx.fillStyle = r.absent ? "#b91c1c" : r.hitech ? "#2563eb" : "#1e3a8a";
          ctx.font = font(800, 10.5);
          ctx.fillText(`${roleLabel(r.group).toUpperCase()} (${r.count})`, pad + 8, y + grpH / 2);
          y += grpH;
          return;
        }
        const w = r.w;
        const op = !r.absent && w.work === "Operators";
        if (!op) n++; // operators get a bullet; numbering counts workers only
        stripe++;
        ctx.fillStyle = stripe % 2 ? "#fff" : "#f8fafc";
        ctx.fillRect(pad, y, tableW, rowH);
        ctx.fillStyle = "#94a3b8";
        ctx.font = font(600, 10);
        ctx.fillText(op ? "•" : String(n), pad + 6, y + rowH / 2);
        ctx.fillStyle = "#0f172a";
        ctx.font = font(700, 11.5);
        const tag = w.status === "HT" ? " HT" : "";
        const nm = fitText(ctx, w.name, nameW - 12 - (tag ? 24 : 0));
        ctx.fillText(nm, pad + numW + 4, y + rowH / 2);
        if (tag) {
          const tx = pad + numW + 4 + ctx.measureText(nm).width + 5;
          ctx.fillStyle = "#2563eb";
          ctx.fillRect(tx, y + 5, 20, rowH - 10);
          ctx.fillStyle = "#fff";
          ctx.font = font(800, 8.5);
          ctx.fillText("HT", tx + 3.5, y + rowH / 2 + 0.5);
        }

        cols.forEach((i, j) => {
          const x = pad + numW + nameW + j * slotW;
          if (r.absent) {
            ctx.fillStyle = "#b91c1c";
            ctx.font = font(600, 10.5);
            ctx.fillText("Absent", x + 5, y + rowH / 2);
            return;
          }
          const at = workAt(sheet, w.name, i, w.role);
          // Highlight only the current slot, when it differs from the slot before
          const changed = i === selSlot && i > 0 && at.work !== workAt(sheet, w.name, i - 1, w.role).work;
          if (changed) {
            ctx.fillStyle = "#dbeafe";
            ctx.fillRect(x, y, slotW, rowH);
          }
          ctx.fillStyle = changed ? "#1e40af" : (at.explicit || j === 0 ? "#0f172a" : "#94a3b8");
          ctx.font = font(changed ? 800 : 600, 10.5);
          let txt = shortLabel(at.work);
          if (at.result) txt += ` · ${at.result}`;
          ctx.fillText(fitText(ctx, txt, slotW - 10), x + 5, y + rowH / 2);
        });

        ctx.strokeStyle = "#e2e8f0";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(pad, y + rowH - 0.5);
        ctx.lineTo(pad + tableW, y + rowH - 0.5);
        [pad + numW, ...cols.map((_, j) => pad + numW + nameW + j * slotW)].forEach(x => {
          ctx.moveTo(x + 0.5, y);
          ctx.lineTo(x + 0.5, y + rowH);
        });
        ctx.stroke();
        y += rowH;
      });

      // Outer border
      ctx.strokeStyle = "#cbd5e1";
      const top = pad + headH;
      ctx.strokeRect(pad + 0.5, top + 0.5, tableW - 1, y - top - 1);

      return canvas;
    }

    // Short caption: only who moved / results in the selected slot
    function buildChangeCaption() {
      const slot = slotLabels(curShift)[selSlot];
      const lines = [`*${displayDate(curDate)} ${curShift === "D" ? "Day" : "Night"} · ${slot}*`];
      const moved = [];
      const results = [];
      snapshotWorkers().forEach(w => {
        const now = workAt(sheet, w.name, selSlot, w.role);
        if (selSlot > 0) {
          const before = workAt(sheet, w.name, selSlot - 1, w.role).work;
          if (before !== now.work) moved.push(`• ${w.name}: ${shortLabel(before)} → *${shortLabel(now.work)}*`);
        }
        if (now.result) results.push(`• ${w.name}: ${now.result}`);
      });
      if (moved.length) lines.push(`🔄 Changed (${moved.length}):`, ...moved);
      if (results.length) lines.push("📊 Results:", ...results);
      return lines.join("\n");
    }

    function shareSnapshot() {
      flushPush();
      const canvas = buildSnapshotCanvas();
      const caption = buildChangeCaption();
      const fileName = `Work_${curDate}_${curShift === "D" ? "Day" : "Night"}_${slotLabels(curShift)[selSlot].replace("–", "-")}.png`;
      canvas.toBlob(async blob => {
        const file = new File([blob], fileName, { type: "image/png" });
        if (navigator.canShare && navigator.canShare({ files: [file] })) {
          try {
            await navigator.share({ files: [file], text: caption });
            return;
          } catch (e) {
            if (e && e.name === "AbortError") return; // user closed the share sheet
          }
        }
        // Fallback (desktop): download the image and copy the caption
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = fileName;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
        navigator.clipboard && navigator.clipboard.writeText(caption).catch(() => {});
        alert("Image downloaded and caption copied. Attach it in WhatsApp.");
      }, "image/png");
    }

    // Move the "now" marker along when the clock passes into a new slot
    setInterval(() => {
      if (sheet && !document.getElementById("picker").classList.contains("open")) renderSlots();
    }, 60000);

    renderNewRoleOptions();
    loadSheet();
