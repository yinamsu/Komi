// Sends form submissions to the Google Sheets web app (scripts/google-apps-script.gs).
// Env: SHEET_WEBHOOK_URL (the Apps Script web app URL), SHEET_WEBHOOK_SECRET (its KOMICARE_SECRET).

function sheetConfigured() {
    return Boolean(process.env.SHEET_WEBHOOK_URL && process.env.SHEET_WEBHOOK_SECRET);
}

async function sendToSheet(type, data) {
    if (!sheetConfigured()) {
        const err = new Error('SHEET_WEBHOOK_URL / SHEET_WEBHOOK_SECRET are not configured');
        err.notConfigured = true;
        throw err;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
        // Apps Script answers POSTs with a redirect to the result; fetch follows it
        const res = await fetch(process.env.SHEET_WEBHOOK_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify({ secret: process.env.SHEET_WEBHOOK_SECRET, type, data }),
            redirect: 'follow',
            signal: controller.signal
        });
        const text = await res.text();
        let body;
        try { body = JSON.parse(text); } catch (e) { throw new Error(`Sheet web app returned non-JSON (HTTP ${res.status})`); }
        if (!body.ok) throw new Error(`Sheet web app error: ${body.error || 'unknown'}`);
        return body;
    } finally {
        clearTimeout(timer);
    }
}

// Trims strings and caps their length so a form can't push huge cells into the sheet
function clean(value, max = 500) {
    return typeof value === 'string' ? value.trim().slice(0, max) : value;
}

module.exports = { sendToSheet, sheetConfigured, clean };
