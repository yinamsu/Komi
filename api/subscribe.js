const { sendToSheet, clean } = require('./_lib/sheet');

// Waitlist signups from the skin-type quiz -> "leads" tab of the Google Sheet (duplicates ignored there)
module.exports = async (req, res) => {
    if (req.method !== 'POST') {
        return res.status(405).json({ error: 'Method Not Allowed' });
    }

    try {
        const { email, fitzpatrickType } = req.body || {};

        if (!email || typeof email !== 'string' || email.length > 254 || !/^\S+@\S+\.\S+$/.test(email)) {
            return res.status(400).json({ error: 'Valid email is required.' });
        }
        const type = parseInt(fitzpatrickType, 10);

        await sendToSheet('lead', { email: clean(email, 254), fitzpatrick_type: Number.isInteger(type) && type >= 1 && type <= 6 ? type : '' });
        return res.status(200).json({ success: true, message: 'Successfully added to waitlist!' });
    } catch (err) {
        console.error('API error saving waitlist email:', err.message);
        return res.status(err.notConfigured ? 503 : 500).json({ error: 'Internal Server Error.' });
    }
};
