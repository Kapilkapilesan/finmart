const admin = require('../../src/config/firebase');
const db = require('../../src/config/db');

const NOTIFICATION_SETTINGS_DEFAULTS = {
    staff_created: true,
    staff_updated: true,
    staff_deactivated: true,
    task_assigned: true,
    task_assignment_updated: true,
    task_completed: true,
    task_status_changed: true,
    ticket_created: true,
    ticket_message: true,
    ticket_status_changed: true,
    delivery_created: true,
    delivery_approved: true,
    delivery_rejected: true,
    cash_register_pending: true,
    cash_register_approved: true,
    form_published: true,
    form_response_submitted: true,
    license_expiring: true,
    license_expired: true,
};

async function seedBootstrapSettings(updatedByUid) {
    const settingsRef = db.collection('appSettings').doc('notifications');
    const existing = await settingsRef.get();

    if (existing.exists) {
        console.log('[skip] appSettings/notifications already exists (unchanged).');
        return false;
    }

    await settingsRef.set({
        ...NOTIFICATION_SETTINGS_DEFAULTS,
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        updatedBy: updatedByUid,
    });

    console.log('[ok] Created appSettings/notifications with defaults.');
    return true;
}

module.exports = {
    NOTIFICATION_SETTINGS_DEFAULTS,
    seedBootstrapSettings,
};
