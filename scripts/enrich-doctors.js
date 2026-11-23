#!/usr/bin/env node
// Adds director names to public (HIRA) clinics in data/clinics.json.
// Sources, kept in doctor_source_url: the page URL for names found on the clinic's own homepage,
// "komicare:clinic-name" for names read from the clinic name ("김소영피부과의원"), and
// "komicare:operator" for names an operator confirmed (never overwritten here). Clinics that asked to
// be left out (doctor_opt_out) and platform pages (Naver, Instagram, …) are skipped, and robots.txt is
// respected.
//
// Usage:
//   node scripts/enrich-doctors.js                      # homepages not checked in 30 days
//   node scripts/enrich-doctors.js --only-missing       # every homepage clinic still without a name
//   node scripts/enrich-doctors.js --from-clinic-names  # clinics named after their director
//   node scripts/enrich-doctors.js --operator --clinic-id=123 --names=권혜련   # operator-confirmed name
//   node scripts/enrich-doctors.js --dry-run --recheck-days=30 --limit=50 --concurrency=4

const { findDoctorNames } = require('./lib/doctor-names');
const { nameFromClinic } = require('./lib/name-from-clinic');
const { loadClinics, saveClinics } = require('./lib/clinic-store');

const OPERATOR = 'komicare:operator';
const CLINIC_NAME = 'komicare:clinic-name';

function parseArgs(argv) {
    const args = { dryRun: false, recheckDays: 30, limit: Infinity, concurrency: 4, onlyMissing: false, fromClinicNames: false, operator: false, clinicId: null, names: [] };
    for (const arg of argv) {
        if (arg === '--dry-run') args.dryRun = true;
        else if (arg === '--only-missing') args.onlyMissing = true;
        else if (arg === '--from-clinic-names') args.fromClinicNames = true;
        else if (arg === '--operator') args.operator = true;
        else if (arg.startsWith('--clinic-id=')) args.clinicId = parseInt(arg.slice(12), 10);
        else if (arg.startsWith('--names=')) args.names = arg.slice(8).split(',').map(s => s.trim()).filter(Boolean);
        else if (arg.startsWith('--recheck-days=')) args.recheckDays = Number(arg.slice(15));
        else if (arg.startsWith('--limit=')) args.limit = parseInt(arg.slice(8), 10);
        else if (arg.startsWith('--concurrency=')) args.concurrency = Math.max(1, Math.min(8, parseInt(arg.slice(14), 10)));
        else throw new Error(`Unknown option: ${arg}`);
    }
    return args;
}

const isPublic = r => r.source === 'hira' && r.active;
const hasNames = r => (r.doctor_names || []).length > 0;

function homepageTargets(store, { recheckDays, onlyMissing }) {
    const cutoff = Date.now() - recheckDays * 86400000;
    return store.filter(r => isPublic(r) && r.homepage && !r.doctor_opt_out && r.doctor_source_url !== OPERATOR && (onlyMissing
        ? !hasNames(r) || r.doctor_source_url === CLINIC_NAME
        : !r.doctor_checked_at || Date.parse(r.doctor_checked_at) < cutoff));
}

async function scrape(targets, concurrency) {
    const results = [];
    let next = 0, done = 0;
    const worker = async () => {
        while (next < targets.length) {
            const clinic = targets[next++];
            const found = await findDoctorNames(clinic.homepage);
            results.push({ id: clinic.id, name: clinic.name, ...found });
            done++;
            process.stdout.write(`\rchecked ${done}/${targets.length} (names found: ${results.filter(r => r.names.length).length})`);
        }
    };
    await Promise.all(Array.from({ length: concurrency }, worker));
    process.stdout.write('\n');
    return results;
}

// Chain clinics share one site listing every branch's doctors, so a homepage name found at 3+ clinics
// (counting names already stored) can't be tied to a branch; drop it rather than show the wrong director
function dropNetworkNames(results, store) {
    const count = new Map();
    const scraped = new Set(results.map(r => r.id));
    const bump = n => count.set(n, (count.get(n) || 0) + 1);
    store.filter(r => !scraped.has(r.id) && hasNames(r) && /^https?:/.test(r.doctor_source_url || '')).forEach(r => r.doctor_names.forEach(bump));
    results.forEach(r => r.names.forEach(bump));
    let dropped = 0;
    for (const r of results) {
        const kept = r.names.filter(n => count.get(n) <= 2);
        dropped += r.names.length - kept.length;
        if (kept.length !== r.names.length) {
            r.names = kept;
            if (!kept.length) { r.reason = 'names shared across a clinic chain'; delete r.sourceUrl; }
        }
    }
    if (dropped) console.log(`dropped ${dropped} names that appear at 3+ clinics (chain websites)`);
}

function applyHomepageResults(store, results) {
    const byId = new Map(store.map(r => [r.id, r]));
    const checkedAt = new Date().toISOString();
    for (const r of results) {
        const row = byId.get(r.id);
        if (!row || row.doctor_opt_out || row.doctor_source_url === OPERATOR) continue;
        // A clinic with no name found is still marked as checked, so it waits recheck-days before retrying
        row.doctor_checked_at = checkedAt;
        if (r.names.length) {
            row.doctor_names = r.names;
            row.doctor_source_url = r.sourceUrl;
        }
    }
}

function fillFromClinicNames(store) {
    const checkedAt = new Date().toISOString();
    let filled = 0;
    for (const row of store) {
        if (!isPublic(row) || row.doctor_opt_out || hasNames(row)) continue;
        const director = nameFromClinic(row.name);
        if (!director) continue;
        Object.assign(row, { doctor_names: [director], doctor_source_url: CLINIC_NAME, doctor_checked_at: checkedAt });
        filled++;
    }
    console.log(`clinic-name method: ${filled} clinics named after their director`);
}

async function main() {
    const args = parseArgs(process.argv.slice(2));
    const store = loadClinics();
    if (!store.length) throw new Error('data/clinics.json is empty; run scripts/import-hira.js first.');

    if (args.operator) {
        const row = store.find(r => r.id === args.clinicId);
        if (!row || !args.names.length) throw new Error('--operator needs --clinic-id=<id> and --names=<name>[,<name>]');
        Object.assign(row, { doctor_names: args.names, doctor_source_url: OPERATOR, doctor_checked_at: new Date().toISOString() });
        delete row.doctor_opt_out;
        console.log(`${row.name}: director set to ${args.names.join(', ')} (operator-confirmed)`);
    } else if (args.fromClinicNames) {
        fillFromClinicNames(store);
    } else {
        const targets = homepageTargets(store, args).slice(0, args.limit);
        console.log(`clinics to check: ${targets.length}`);
        const results = await scrape(targets, args.concurrency);
        dropNetworkNames(results, store);
        console.log(`names found for ${results.filter(r => r.names.length).length}/${results.length}`);
        applyHomepageResults(store, results);
    }

    if (args.dryRun) {
        console.log('dry run: data/clinics.json not changed');
        return;
    }
    saveClinics(store);
    console.log(`data/clinics.json: ${store.filter(r => isPublic(r) && hasNames(r)).length} public clinics with director names`);
}

if (require.main === module) {
    main().catch(err => {
        console.error(`\nenrich failed: ${err.message}`);
        process.exit(1);
    });
}
