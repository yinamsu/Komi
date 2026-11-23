/**
 * KOMICARE — Google Sheets storage (paste into the spreadsheet's Extensions → Apps Script).
 *
 * The site's serverless functions POST here; this script appends rows to three tabs:
 *   leads     waitlist emails from the skin-type quiz (one row per email)
 *   bookings  consultation booking requests
 *   partners  partner portal registrations and "is this your clinic?" claims
 *
 * Partner rows start as "pending". Change the 상태(status) cell to "approved" after checking the
 * clinic; the monthly GitHub Action (scripts/apply-partners.js) then publishes approved rows to the
 * site and marks them "applied".
 *
 * Setup: Project Settings → Script properties → add KOMICARE_SECRET (any long random string, the same
 * value as SHEET_WEBHOOK_SECRET in Vercel / GitHub). Deploy → New deployment → Web app,
 * Execute as: Me, Who has access: Anyone. Copy the web app URL into SHEET_WEBHOOK_URL.
 */

const TABS = {
  leads: ['접수 시각', '이메일', '피츠패트릭 타입'],
  bookings: ['접수 시각', '병원 id', '병원 이름', '이름', '이메일', '날짜', '시간', '시술'],
  partners: ['접수 시각', '상태', '병원 이름', '위치', '원장', '연락용 메모', '전환할 공공데이터 병원 id', '사이트 반영 id', '등록 내용(JSON)']
};

function secretOk(secret) {
  const expected = PropertiesService.getScriptProperties().getProperty('KOMICARE_SECRET');
  return Boolean(expected) && secret === expected;
}

function sheet(name) {
  const book = SpreadsheetApp.getActiveSpreadsheet();
  let tab = book.getSheetByName(name);
  if (!tab) {
    tab = book.insertSheet(name);
    tab.appendRow(TABS[name]);
    tab.setFrozenRows(1);
  }
  return tab;
}

// Values typed on the site are stored as text, never evaluated as formulas (=IMPORTXML(...) etc.)
function cell(value) {
  if (typeof value !== 'string') return value;
  return /^[=+\-@\t\r]/.test(value) ? "'" + value : value;
}

function append(tab, values) {
  tab.appendRow(values.map(cell));
}

function json(body) {
  return ContentService.createTextOutput(JSON.stringify(body)).setMimeType(ContentService.MimeType.JSON);
}

function doPost(e) {
  let req;
  try {
    req = JSON.parse(e.postData.contents);
  } catch (err) {
    return json({ ok: false, error: 'bad request' });
  }
  if (!secretOk(req.secret)) return json({ ok: false, error: 'unauthorized' });

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const d = req.data || {};
    const now = new Date();
    if (req.type === 'lead') {
      const tab = sheet('leads');
      const emails = tab.getRange(2, 2, Math.max(tab.getLastRow() - 1, 1), 1).getValues().map(r => String(r[0]).toLowerCase());
      if (!emails.includes(String(d.email).toLowerCase())) append(tab, [now, d.email, d.fitzpatrick_type || '']);
      return json({ ok: true });
    }
    if (req.type === 'booking') {
      append(sheet('bookings'), [now, d.clinic_id, d.clinic_name || '', d.client_name, d.client_email, d.booking_date, d.booking_time, d.treatment || '']);
      return json({ ok: true });
    }
    if (req.type === 'partner') {
      const tab = sheet('partners');
      append(tab, [now, 'pending', d.name, d.location, d.doctor_name, '', d.claim_id || '', '', JSON.stringify(d)]);
      return json({ ok: true, row: tab.getLastRow() });
    }
    if (req.type === 'mark_applied') {
      const tab = sheet('partners');
      (req.rows || []).forEach(item => {
        tab.getRange(item.row, 2).setValue('applied');
        tab.getRange(item.row, 8).setValue(item.clinic_id);
      });
      return json({ ok: true });
    }
    return json({ ok: false, error: 'unknown type' });
  } finally {
    lock.releaseLock();
  }
}

// GET ?secret=…&type=approved_partners → approved partner rows for scripts/apply-partners.js
function doGet(e) {
  const p = e.parameter || {};
  if (!secretOk(p.secret)) return json({ ok: false, error: 'unauthorized' });
  if (p.type !== 'approved_partners') return json({ ok: false, error: 'unknown type' });
  const tab = sheet('partners');
  const last = tab.getLastRow();
  if (last < 2) return json({ ok: true, rows: [] });
  const values = tab.getRange(2, 1, last - 1, TABS.partners.length).getValues();
  const rows = [];
  values.forEach((v, i) => {
    if (String(v[1]).trim().toLowerCase() !== 'approved') return;
    let data = {};
    try { data = JSON.parse(v[8]); } catch (err) {}
    rows.push({ row: i + 2, data });
  });
  return json({ ok: true, rows });
}
