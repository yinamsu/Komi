const { isValidInviteCode, isSafeMapEmbedUrl, sanitizeTranslations } = require('./_lib/security');
const { sendToSheet, clean } = require('./_lib/sheet');

// Partner registrations (and "is this your clinic?" claims) go to the "partners" tab of the Google
// Sheet as "pending". An operator approves them there, and scripts/apply-partners.js publishes approved
// rows to data/clinics.json, converting a claimed public listing in place.
module.exports = async (req, res) => {
    if (req.method !== 'POST') {
        return res.status(405).json({ success: false, error: 'Method Not Allowed' });
    }

    try {
        const {
            inviteCode,
            name,
            location,
            description,
            specialties,
            doctor_name,
            doctor_avatar,
            doctor_title,
            doctor_bio,
            hours,
            map_iframe,
            slots_tag,
            doctor_type,
            sleep_anesthesia,
            anesthesiologist_resident,
            foreign_attraction_registered,
            foreigner_insurance,
            excellent_aftercare,
            experience_years,
            translations,
            claimId,
            verifyOnly
        } = req.body || {};

        // Validate passcode against the server-side secret
        if (!process.env.PARTNER_INVITE_CODE) {
            console.error("PARTNER_INVITE_CODE is not configured. Partner registration is disabled.");
            return res.status(503).json({ success: false, error: 'Partner registration is not available right now' });
        }
        if (!isValidInviteCode(inviteCode)) {
            return res.status(401).json({ success: false, error: 'Invalid invitation code' });
        }
        if (verifyOnly) {
            return res.status(200).json({ success: true });
        }

        // Validate basic inputs
        if (!name || !location || !doctor_name) {
            return res.status(400).json({ success: false, error: 'Missing required fields (name, location, doctor_name)' });
        }
        if (!isSafeMapEmbedUrl(map_iframe)) {
            return res.status(400).json({ success: false, error: 'Map URL must be a Google Maps embed link (https://www.google.com/maps/embed?...)' });
        }
        let claim_id = null;
        if (claimId !== undefined && claimId !== null && claimId !== '') {
            claim_id = parseInt(claimId, 10);
            if (!Number.isInteger(claim_id)) {
                return res.status(400).json({ success: false, error: 'Invalid clinic to claim' });
            }
        }

        const submission = {
            name: clean(name, 160),
            location: clean(location, 160),
            description: clean(description, 2000) || '',
            specialties: Array.isArray(specialties) ? specialties.map(s => clean(String(s), 80)).slice(0, 30) : [],
            doctor_name: clean(doctor_name, 120),
            doctor_avatar: clean(doctor_avatar, 4) || String(doctor_name).trim().charAt(0),
            doctor_title: clean(doctor_title, 160) || '',
            doctor_bio: clean(doctor_bio, 2000) || '',
            hours: clean(hours, 200) || '',
            map_iframe: clean(map_iframe, 2000) || '',
            slots_tag: clean(slots_tag, 60) || '',
            doctor_type: ['dermatologist', 'specialist', 'gp'].includes(doctor_type) ? doctor_type : 'gp',
            sleep_anesthesia: !!sleep_anesthesia,
            anesthesiologist_resident: !!anesthesiologist_resident,
            foreign_attraction_registered: !!foreign_attraction_registered,
            foreigner_insurance: !!foreigner_insurance,
            excellent_aftercare: !!excellent_aftercare,
            experience_years: experience_years ? parseInt(experience_years, 10) || null : null,
            translations: sanitizeTranslations(translations),
            claim_id,
            submitted_at: new Date().toISOString()
        };

        await sendToSheet('partner', submission);
        return res.status(200).json({
            success: true,
            pending: true,
            message: 'Registration received. It will appear on the site after review.'
        });
    } catch (err) {
        console.error("API Error registering clinic:", err.message);
        if (err.notConfigured) {
            return res.status(503).json({ success: false, error: 'Partner registration is not available right now' });
        }
        return res.status(500).json({ success: false, error: 'Internal Server Error. Failed to register clinic.' });
    }
};
