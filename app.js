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

    let activeFilter = localStorage.getItem("hw_v6_filter") || "ALL";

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
        roster: workers,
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

    function setFilter(f) {
      activeFilter = f;
      localStorage.setItem("hw_v6_filter", f);
      render();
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
      document.getElementById("shiftToggle").textContent = curShift === "D" ? "☀️ Day" : "🌙 Night";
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
        .filter(w => activeFilter === "ALL" || w.shift === activeFilter);
    }

    function nonOpCount(status) {
      return workers
        .filter(w => activeFilter === "ALL" || w[2] === activeFilter)
        .filter(w => w[3] === status && w[1] !== "Operators").length;
    }

    function workPillHtml(w) {
      if (w.status !== "HW") return "";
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

      document.querySelectorAll(".f-btn").forEach(btn => {
        btn.classList.toggle("active", btn.dataset.f === activeFilter);
      });

      const summary = [
        nonOpCount("HW") > 0 ? `HW: ${nonOpCount("HW")}` : null,
        nonOpCount("HT") > 0 ? `HT: ${nonOpCount("HT")}` : null,
        nonOpCount("A") > 0 ? `Abs: ${nonOpCount("A")}` : null
      ].filter(Boolean).join(" | ") || "0 non-ops";

      document.getElementById("counts").textContent = summary;

      const visible = getVisibleWorkers();
      const working = visible.filter(w => w.status === "HW");
      const order = workOrder(working.map(w => w.work));

      // Slot list: only Hiwood workers present today
      const workHtml = order.map(role => {
        const items = working.filter(w => w.work === role);
        if (!items.length) return "";
        return `
          <div class="group-title">${escapeHtml(roleLabel(role))} (${items.length})</div>
          ${items.map(cardHtml).join("")}
        `;
      }).join("");

      // HiTech / Absent: folded away at the bottom, only to change attendance
      const folded = [["HT", "🏭 HiTech"], ["A", "❌ Absent"]].map(([st, title]) => {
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
          <button class="badge-shift ${w.shift === 'A' ? 'shift-a' : 'shift-b'}" onclick="toggleWorkerShift(${w.idx})" title="Tap to switch A/B shift">${w.shift}</button>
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
    function liveLink() {
      return new URL(`live.html?d=${curDate}&s=${curShift}`, location.href).href;
    }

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
      const subShiftTag = activeFilter === "ALL" ? "" : ` (Shift ${activeFilter})`;
      const slot = slotLabels(curShift)[selSlot];

      const blocks = [
        `*Production Manpower allocation ${displayDate(curDate)} - ${shiftLabel}${subShiftTag}*\n🕑 Slot ${slot}`,
        buildMachineStatusBlock(),
        buildSection("HW", "✅", "Hiwood", true),
        buildSection("HT", "🏭", "Sent to HiTech", false),
        buildSection("A", "❌", "Absent", false),
        SCRIPT_URL ? `📍 *Live status (updates every 2 hrs):*\n${liveLink()}` : null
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

    // Move the "now" marker along when the clock passes into a new slot
    setInterval(() => {
      if (sheet && !document.getElementById("picker").classList.contains("open")) renderSlots();
    }, 60000);

    renderNewRoleOptions();
    loadSheet();
