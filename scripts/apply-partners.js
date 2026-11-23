#!/usr/bin/env node
// Publishes partner registrations approved in the Google Sheet ("partners" tab, 상태 = approved) to
// data/clinics.json, then marks those sheet rows "applied" with the clinic id they got.
//
// A registration with claim_id ("is this your clinic?") converts that public (HIRA) listing in place:
// same id and hira_ykiho, source becomes 'partner', so the monthly HIRA import leaves it alone.
//
// Env: SHEET_WEBHOOK_URL, SHEET_WEBHOOK_SECRET
// Usage: node scripts/apply-partners.js [--dry-run]

const { loadClinics, saveClinics, nextId } = require('./lib/clinic-store');
const { isSafeMapEmbedUrl, sanitizeTranslations } = require('../api/_lib/security');
const { clean } = require('../api/_lib/sheet');

const DRY_RUN = process.argv.includes('--dry-run');

function toClinicFields(data) {
    const doctorName = clean(data.doctor_name, 120);
    return {
        name: clean(data.name, 160),
        location: clean(data.location, 160),
        description: clean(data.description, 2000) || '',
        specialties: Array.isArray(data.specialties) ? data.specialties.map(s => clean(String(s), 80)).filter(Boolean).slice(0, 30) : [],
        doctor_name: doctorName,
        doctor_avatar: clean(data.doctor_avatar, 4) || String(doctorName || '').charAt(0),
        doctor_title: clean(data.doctor_title, 160) || '',
        doctor_bio: clean(data.doctor_bio, 2000) || '',
        hours: clean(data.hours, 200) || '',
        map_iframe: isSafeMapEmbedUrl(data.map_iframe) ? clean(data.map_iframe, 2000) : '',
        slots_tag: clean(data.slots_tag, 60) || '',
        doctor_type: ['dermatologist', 'specialist', 'gp'].includes(data.doctor_type) ? data.doctor_type : 'gp',
        sleep_anesthesia: !!data.sleep_anesthesia,
        anesthesiologist_resident: !!data.anesthesiologist_resident,
        foreign_attraction_registered: !!data.foreign_attraction_registered,
        foreigner_insurance: !!data.foreigner_insurance,
        excellent_aftercare: !!data.excellent_aftercare,
        experience_years: parseInt(data.experience_years, 10) || null,
        translations: sanitizeTranslations(data.translations),
        doctor_names: doctorName ? [doctorName] : [],
        doctor_source_url: 'komicare:partner',
        source: 'partner',
        active: true,
        partner_since: new Date().toISOString().slice(0, 10)
    };
}

function applyApproved(store, approved) {
    const applied = [];
    for (const { row, data } of approved) {
        if (!data || !data.name || !data.location || !data.doctor_name) {
            console.warn(`Sheet row ${row}: missing name/location/doctor_name, skipped`);
            continue;
        }
        const fields = toClinicFields(data);
        const claimId = parseInt(data.claim_id, 10);
        const claimed = Number.isInteger(claimId) ? store.find(c => c.id === claimId) : null;
        if (claimed) {
            // Keep the public facts (address, phone, coordinates, ykiho); partner-entered fields win
            Object.assign(claimed, fields, { doctor_opt_out: false });
            applied.push({ row, clinic_id: claimed.id });
            console.log(`Sheet row ${row}: converted #${claimed.id} ${claimed.name} to a partner listing`);
        } else {
            if (Number.isInteger(claimId)) console.warn(`Sheet row ${row}: claimed clinic #${claimId} not found, adding as new`);
            const id = nextId(store);
            store.push({ id, ...fields });
            applied.push({ row, clinic_id: id });
            console.log(`Sheet row ${row}: added #${id} ${fields.name}`);
        }
    }
    return applied;
}

async function callSheet(method, body) {
    const url = new URL(process.env.SHEET_WEBHOOK_URL);
    if (method === 'GET') {
        url.searchParams.set('secret', process.env.SHEET_WEBHOOK_SECRET);
        url.searchParams.set('type', 'approved_partners');
    }
    const res = await fetch(url, {
        method,
        redirect: 'follow',
        headers: method === 'POST' ? { 'Content-Type': 'text/plain;charset=utf-8' } : undefined,
        body: method === 'POST' ? JSON.stringify({ secret: process.env.SHEET_WEBHOOK_SECRET, ...body }) : undefined,
        signal: AbortSignal.timeout(30000)
    });
    const text = await res.text();
    let json;
    try { json = JSON.parse(text); } catch { throw new Error(`Sheet returned non-JSON (HTTP ${res.status})`); }
    if (!res.ok || json.ok === false) throw new Error(`Sheet error: ${json.error || res.status}`);
    return json;
}

async function main() {
    if (!process.env.SHEET_WEBHOOK_URL || !process.env.SHEET_WEBHOOK_SECRET) {
        console.log('SHEET_WEBHOOK_URL / SHEET_WEBHOOK_SECRET not set; nothing to apply.');
        return;
    }
    const { rows = [] } = await callSheet('GET');
    if (!rows.length) {
        console.log('No approved partner registrations waiting.');
        return;
    }
    const store = loadClinics();
    const applied = applyApproved(store, rows);
    if (DRY_RUN) {
        console.log(`Dry run: would apply ${applied.length} of ${rows.length}.`);
        return;
    }
    if (!applied.length) return;
    saveClinics(store);
    await callSheet('POST', { type: 'mark_applied', rows: applied });
    console.log(`Applied ${applied.length} partner registration(s).`);
}

if (require.main === module) {
    main().catch(err => {
        console.error('apply-partners failed:', err.message);
        process.exit(1);
    });
}

module.exports = { applyApproved, toClinicFields };
