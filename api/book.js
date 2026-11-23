const { sendToSheet, clean } = require('./_lib/sheet');

// Consultation booking requests -> "bookings" tab of the Google Sheet. The site shows this as a
// request; the clinic/operator confirms by email.
module.exports = async (req, res) => {
    if (req.method !== 'POST') {
        return res.status(405).json({ error: 'Method Not Allowed' });
    }

    try {
        const { clinicId, clinicName, clientName, clientEmail, bookingDate, bookingTime, treatment } = req.body || {};

        if (!clinicId || isNaN(parseInt(clinicId, 10))) {
            return res.status(400).json({ error: 'Valid Clinic ID is required.' });
        }
        if (!clientName || typeof clientName !== 'string' || clientName.trim() === '') {
            return res.status(400).json({ error: 'Client Name is required.' });
        }
        if (!clientEmail || typeof clientEmail !== 'string' || clientEmail.length > 254 || !/^\S+@\S+\.\S+$/.test(clientEmail)) {
            return res.status(400).json({ error: 'Valid Client Email is required.' });
        }
        if (!bookingDate || !/^\d{4}-\d{2}-\d{2}$/.test(bookingDate)) {
            return res.status(400).json({ error: 'Valid booking date (YYYY-MM-DD) is required.' });
        }
        if (!bookingTime || typeof bookingTime !== 'string' || bookingTime.trim() === '') {
            return res.status(400).json({ error: 'Booking time slot is required.' });
        }

        await sendToSheet('booking', {
            clinic_id: parseInt(clinicId, 10),
            clinic_name: clean(clinicName, 160) || '',
            client_name: clean(clientName, 120),
            client_email: clean(clientEmail, 254),
            booking_date: bookingDate,
            booking_time: clean(bookingTime, 40),
            treatment: clean(treatment, 120) || 'Consultation Only'
        });
        return res.status(200).json({ success: true });
    } catch (err) {
        console.error("API error saving booking:", err.message);
        return res.status(err.notConfigured ? 503 : 500).json({ error: 'Failed to send the booking request. Please try again.' });
    }
};
