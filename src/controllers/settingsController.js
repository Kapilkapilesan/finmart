const db = require('../config/db');
const admin = require('../config/firebase');

/**
 * Settings Controller
 * 
 * Manages application-level settings stored in Firestore.
 * Currently supports notification push toggle settings.
 * 
 * Firestore Path: appSettings/notifications
 */

// All notification type keys with their default state (true = push enabled)
const DEFAULT_NOTIFICATION_SETTINGS = {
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

/**
 * GET /api/settings/notifications
 * Returns the current notification toggle settings.
 * If no settings exist yet, returns defaults (all enabled).
 */
exports.getNotificationSettings = async (req, res) => {
    try {
        const doc = await db.collection('appSettings').doc('notifications').get();

        if (!doc.exists) {
            return res.status(200).json(DEFAULT_NOTIFICATION_SETTINGS);
        }

        const savedSettings = doc.data();
        // Merge with defaults so new notification types added in future are always present
        const mergedSettings = { ...DEFAULT_NOTIFICATION_SETTINGS, ...savedSettings };
        // Remove metadata fields from the response toggle map
        delete mergedSettings.updatedAt;
        delete mergedSettings.updatedBy;

        res.status(200).json(mergedSettings);
    } catch (error) {
        console.error('Error fetching notification settings:', error);
        res.status(500).json({ message: 'Error fetching notification settings', error: error.message });
    }
};

/**
 * PUT /api/settings/notifications
 * Update notification toggle settings.
 * Only super-admin can update these settings.
 * 
 * Body: { "staff_created": false, "ticket_message": true, ... }
 */
exports.updateNotificationSettings = async (req, res) => {
    try {
        const user = req.user;
        const userRole = (user.role || '').toLowerCase();

        // Only super-admin can change notification settings
        if (userRole !== 'super-admin') {
            return res.status(403).json({ message: 'Access denied. Only super-admin can update notification settings.' });
        }

        const updates = req.body;

        if (!updates || typeof updates !== 'object' || Object.keys(updates).length === 0) {
            return res.status(400).json({ message: 'Request body must contain notification settings.' });
        }

        // Validate: only accept known notification type keys with boolean values
        const validKeys = Object.keys(DEFAULT_NOTIFICATION_SETTINGS);
        const sanitizedUpdates = {};

        for (const [key, value] of Object.entries(updates)) {
            if (validKeys.includes(key) && typeof value === 'boolean') {
                sanitizedUpdates[key] = value;
            }
        }

        if (Object.keys(sanitizedUpdates).length === 0) {
            return res.status(400).json({ message: 'No valid notification settings provided.' });
        }

        // Add metadata
        sanitizedUpdates.updatedAt = admin.firestore.FieldValue.serverTimestamp();
        sanitizedUpdates.updatedBy = user.uid;

        // Merge with existing settings (don't overwrite unmentioned keys)
        await db.collection('appSettings').doc('notifications').set(sanitizedUpdates, { merge: true });

        console.log(`⚙️ Notification settings updated by ${user.name || user.uid}: ${JSON.stringify(sanitizedUpdates)}`);

        res.status(200).json({ message: 'Notification settings updated successfully.' });
    } catch (error) {
        console.error('Error updating notification settings:', error);
        res.status(500).json({ message: 'Error updating notification settings', error: error.message });
    }
};

/**
 * GET /api/settings/general
 * Returns the current general settings (e.g. appName, supportEmail, maintenanceMode).
 */
const DEFAULT_GENERAL_SETTINGS = {
    appName: 'BranchPulse',
    supportEmail: 'support@freshmart.com',
    maintenanceMode: false,
};

exports.getGeneralSettings = async (req, res) => {
    try {
        const doc = await db.collection('appSettings').doc('general').get();

        if (!doc.exists) {
            return res.status(200).json(DEFAULT_GENERAL_SETTINGS);
        }

        const savedSettings = doc.data();
        const mergedSettings = { ...DEFAULT_GENERAL_SETTINGS, ...savedSettings };

        delete mergedSettings.updatedAt;
        delete mergedSettings.updatedBy;

        res.status(200).json(mergedSettings);
    } catch (error) {
        console.error('Error fetching general settings:', error);
        res.status(500).json({ message: 'Error fetching general settings', error: error.message });
    }
};

/**
 * PUT /api/settings/general
 * Updates general application settings.
 * Only super-admin is allowed to change these settings.
 */
exports.updateGeneralSettings = async (req, res) => {
    try {
        const user = req.user;
        const userRole = (user.role || '').toLowerCase();

        if (userRole !== 'super-admin') {
            return res.status(403).json({ message: 'Access denied. Only super-admin can update general settings.' });
        }

        const updates = req.body;

        if (!updates || typeof updates !== 'object' || Object.keys(updates).length === 0) {
            return res.status(400).json({ message: 'Request body must contain settings updates.' });
        }

        const sanitizedUpdates = {};
        if (updates.appName !== undefined) sanitizedUpdates.appName = String(updates.appName);
        if (updates.supportEmail !== undefined) sanitizedUpdates.supportEmail = String(updates.supportEmail);
        if (updates.maintenanceMode !== undefined) sanitizedUpdates.maintenanceMode = Boolean(updates.maintenanceMode);

        if (Object.keys(sanitizedUpdates).length === 0) {
            return res.status(400).json({ message: 'No valid setting updates provided.' });
        }

        sanitizedUpdates.updatedAt = admin.firestore.FieldValue.serverTimestamp();
        sanitizedUpdates.updatedBy = user.uid;

        await db.collection('appSettings').doc('general').set(sanitizedUpdates, { merge: true });

        console.log(`⚙️ General settings updated by ${user.name || user.uid}: ${JSON.stringify(sanitizedUpdates)}`);

        const responseData = { ...sanitizedUpdates };
        delete responseData.updatedAt;
        delete responseData.updatedBy;

        res.status(200).json({ message: 'General settings updated successfully.', settings: responseData });
    } catch (error) {
        console.error('Error updating general settings:', error);
        res.status(500).json({ message: 'Error updating general settings', error: error.message });
    }
};

const DEFAULT_DATETIME_SETTINGS = {
    systemTimezone: 'Europe/London',
    enableDstPolicy: true,
    dstMode: 'auto',
    manualOffsetHours: 0,
    manualOffsetMinutes: 0,
    manualStartDate: '',
    manualEndDate: '',
};

/**
 * GET /api/settings/datetime
 * Returns the global datetime settings.
 */
exports.getDatetimeSettings = async (req, res) => {
    try {
        const doc = await db.collection('appSettings').doc('datetime').get();
        if (!doc.exists) {
            return res.status(200).json(DEFAULT_DATETIME_SETTINGS);
        }

        const savedSettings = doc.data();
        const mergedSettings = { ...DEFAULT_DATETIME_SETTINGS, ...savedSettings };

        delete mergedSettings.updatedAt;
        delete mergedSettings.updatedBy;

        res.status(200).json(mergedSettings);
    } catch (error) {
        console.error('Error fetching datetime settings:', error);
        res.status(500).json({ message: 'Error fetching datetime settings', error: error.message });
    }
};

/**
 * PUT /api/settings/datetime
 * Updates global datetime settings.
 */
exports.updateDatetimeSettings = async (req, res) => {
    try {
        const user = req.user;
        const userRole = (user.role || '').toLowerCase();

        if (userRole !== 'super-admin') {
            return res.status(403).json({ message: 'Access denied. Only super-admin can update datetime settings.' });
        }

        const updates = req.body;
        if (!updates || typeof updates !== 'object') {
            return res.status(400).json({ message: 'Request body must contain datetime settings.' });
        }

        const manualStartDate = updates.manualStartDate || '';
        const manualEndDate = updates.manualEndDate || '';
        const mmddRegex = /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

        if (updates.dstMode === 'manual') {
            if (manualStartDate && !mmddRegex.test(manualStartDate)) {
                return res.status(400).json({ message: 'Start date must be in MM-DD format (e.g. 03-30).' });
            }
            if (manualEndDate && !mmddRegex.test(manualEndDate)) {
                return res.status(400).json({ message: 'End date must be in MM-DD format (e.g. 10-26).' });
            }
            if (manualStartDate && manualEndDate && manualStartDate === manualEndDate) {
                return res.status(400).json({ message: 'Start and end dates cannot be the same.' });
            }
        }

        const sanitizedUpdates = {
            systemTimezone: updates.systemTimezone || 'Europe/London',
            enableDstPolicy: updates.enableDstPolicy !== false,
            dstMode: updates.dstMode === 'manual' ? 'manual' : 'auto',
            manualOffsetHours: Number(updates.manualOffsetHours) || 0,
            manualOffsetMinutes: Number(updates.manualOffsetMinutes) || 0,
            manualStartDate: manualStartDate,
            manualEndDate: manualEndDate,
            updatedAt: admin.firestore.FieldValue.serverTimestamp(),
            updatedBy: user.uid
        };

        await db.collection('appSettings').doc('datetime').set(sanitizedUpdates, { merge: true });

        console.log(`⚙️ Datetime settings updated by ${user.name || user.uid}: ${JSON.stringify(sanitizedUpdates)}`);

        res.status(200).json({ message: 'Datetime settings updated successfully.' });
    } catch (error) {
        console.error('Error updating datetime settings:', error);
        res.status(500).json({ message: 'Error updating datetime settings', error: error.message });
    }
};
