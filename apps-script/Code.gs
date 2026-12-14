/**
 * Live sync backend for the Manpower app.
 *
 * SETUP (one time, ~3 minutes):
 *  1. Create a new Google Sheet (e.g. "Manpower Live").
 *  2. Extensions → Apps Script. Replace the code with this file. Save.
 *  3. Deploy → New deployment → type "Web app".
 *       Execute as: Me
 *       Who has access: Anyone
 *     Click Deploy, allow access, and copy the Web App URL (ends in /exec).
 *  4. Paste that URL into SCRIPT_URL in core.js, commit and push.
 *
 * After changing this code later: Deploy → Manage deployments → Edit → Version: New → Deploy
 * (keeps the same URL).
 *
 * Sheets it creates:
 *  - "State": one row per date|shift holding the full JSON (used by the app and the live page).
 *  - "<date> Day" / "<date> Night": readable grid, worker × 2-hour slot ("work · result").
 */

const STATE_SHEET = 'State';

function doGet(e) {
  const key = (e && e.parameter && e.parameter.key) || '';
  const row = findRow_(key);
  const data = row ? JSON.parse(stateSheet_().getRange(row, 2).getValue()) : null;
  return json_({ ok: true, data: data });
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const body = JSON.parse(e.postData.contents);
    const key = String(body.key || '');
    const data = body.data;
    if (!/^\d{4}-\d{2}-\d{2}\|[DN]$/.test(key) || !data) {
      return json_({ ok: false, error: 'bad request' });
    }

    const sh = stateSheet_();
    const row = findRow_(key);
    if (row) {
      // Keep the newest version if two phones save around the same time
      const existing = JSON.parse(sh.getRange(row, 2).getValue() || '{}');
      // (a stored time in the future, e.g. from a phone with a wrong clock, never blocks saves)
      const existingAt = existing.updatedAt || 0;
      if (existingAt <= Date.now() + 5 * 60000 && existingAt > (data.updatedAt || 0)) {
        return json_({ ok: true, kept: 'newer' });
      }
      sh.getRange(row, 2, 1, 2).setValues([[JSON.stringify(data), new Date()]]);
    } else {
      sh.appendRow([key, JSON.stringify(data), new Date()]);
    }

    writeGrid_(data);
    return json_({ ok: true });
  } finally {
    lock.releaseLock();
  }
}

function stateSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(STATE_SHEET);
  if (!sh) {
    sh = ss.insertSheet(STATE_SHEET);
    sh.appendRow(['key', 'json', 'updatedAt']);
    sh.setFrozenRows(1);
  }
  return sh;
}

function findRow_(key) {
  if (!key) return 0;
  const sh = stateSheet_();
  const last = sh.getLastRow();
  if (last < 2) return 0;
  const keys = sh.getRange(2, 1, last - 1, 1).getValues();
  for (let i = 0; i < keys.length; i++) {
    if (keys[i][0] === key) return i + 2;
  }
  return 0;
}

// Same rule as workAt() in core.js
function workAt_(data, name, s, fallback) {
  const entries = (data.log && data.log[name]) || {};
  const own = entries[s];
  for (let k = s; k >= 0; k--) {
    if (entries[k] && entries[k].work) return { work: entries[k].work, result: (own && own.result) || '' };
  }
  return { work: (data.base && data.base[name]) || fallback || '', result: (own && own.result) || '' };
}

function writeGrid_(data) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const name = data.date + (data.shift === 'N' ? ' Night' : ' Day');
  let sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  sh.clearContents();

  const slots = data.slots || [];
  const statusText = { HW: 'Hiwood', HT: 'HiTech', A: 'Absent' };
  const rows = [['Worker', 'Shift', 'Status'].concat(slots)];
  (data.roster || []).forEach(w => {
    const row = [w[0], w[2], statusText[w[3]] || w[3]];
    slots.forEach((_, i) => {
      if (w[3] === 'A') { row.push(''); return; }
      const at = workAt_(data, w[0], i, w[1]);
      row.push(at.work + (at.result ? ' · ' + at.result : ''));
    });
    rows.push(row);
  });

  sh.getRange(1, 1, rows.length, rows[0].length).setValues(rows);
  sh.getRange(1, 1, 1, rows[0].length).setFontWeight('bold');
  sh.setFrozenRows(1);
  sh.setFrozenColumns(1);
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
