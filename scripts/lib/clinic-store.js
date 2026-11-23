// The clinic directory lives in data/clinics.json (served to the site as a static file).
// One clinic per line keeps git diffs readable; empty fields are dropped to keep the file small.

const fs = require('fs');
const path = require('path');

const STORE = path.join(__dirname, '..', '..', 'data', 'clinics.json');

function loadClinics(file = STORE) {
    if (!fs.existsSync(file)) return [];
    return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function compact(row) {
    const out = {};
    for (const [key, value] of Object.entries(row)) {
        if (value === null || value === undefined || value === '') continue;
        if (Array.isArray(value) && !value.length) continue;
        if (typeof value === 'object' && !Array.isArray(value) && !Object.keys(value).length) continue;
        out[key] = value;
    }
    return out;
}

function saveClinics(rows, file = STORE) {
    const sorted = [...rows].sort((a, b) => a.id - b.id).map(compact);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '[\n' + sorted.map(r => JSON.stringify(r)).join(',\n') + '\n]\n');
}

function nextId(rows) {
    return rows.reduce((max, r) => Math.max(max, r.id || 0), 0) + 1;
}

module.exports = { STORE, loadClinics, saveClinics, nextId };
