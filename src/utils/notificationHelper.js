const db = require('../config/db');
const admin = require('../config/firebase');

/**
 * Notification Helper
 * 
 * Central utility for creating in-app notifications.
 * Notifications are stored in Firestore 'notifications' collection
 * and consumed by the mobile app via real-time listeners.
 * 
 * Auto-cleanup: Notifications older than 30 days are purged on each read.
 */

const NOTIFICATION_TYPES = {
    // Tickets
    TICKET_CREATED: 'ticket_created',
    TICKET_MESSAGE: 'ticket_message',
    TICKET_STATUS_CHANGED: 'ticket_status_changed',
    TICKET_ASSIGNED: 'ticket_assigned',

    // Tasks
    TASK_ASSIGNED: 'task_assigned',
    TASK_ASSIGNMENT_UPDATED: 'task_assignment_updated',
    TASK_STATUS_CHANGED: 'task_status_changed',
    TASK_COMPLETED: 'task_completed',

    // Cash Register
    CASH_REGISTER_PENDING: 'cash_register_pending',
    CASH_REGISTER_APPROVED: 'cash_register_approved',

    // Deliveries
    DELIVERY_CREATED: 'delivery_created',
    DELIVERY_APPROVED: 'delivery_approved',
    DELIVERY_REJECTED: 'delivery_rejected',

    // Licenses
    LICENSE_CREATED: 'license_created',
    LICENSE_UPDATED: 'license_updated',
    LICENSE_EXPIRING: 'license_expiring',
    LICENSE_EXPIRED: 'license_expired',

    // Forms
    FORM_PUBLISHED: 'form_published',
    FORM_RESPONSE_SUBMITTED: 'form_response_submitted',

    // Staff
    STAFF_CREATED: 'staff_created',
    STAFF_UPDATED: 'staff_updated',
    STAFF_DEACTIVATED: 'staff_deactivated',

    // Inventory
    LOW_STOCK_ALERT: 'low_stock_alert',

    // Generic system events
    FULL_NOTIFICATION: 'full_notification',
    BULK_NOTIFICATION: 'bulk_notification',
    INTERMEDIATE_NOTIFICATION: 'intermediate_notification',
};

const PRIORITY = {
    CRITICAL: 'critical',
    HIGH: 'high',
    MEDIUM: 'medium',
    LOW: 'low',
};

const NOTIFICATION_MODES = {
    FULL: 'full',
    BULK: 'bulk',
    INTERMEDIATE: 'intermediate',
};

const ADMIN_ROLES = ['admin', 'sub-admin', 'super-admin'];
const STAFF_ROLES = ['manager', 'staff'];
const ALL_NOTIFICATION_ROLES = [...ADMIN_ROLES, ...STAFF_ROLES];

const getPushNotificationSettings = async () => {
    try {
        const doc = await db.collection('appSettings').doc('notifications').get();
        return doc.exists ? doc.data() : {};
    } catch (error) {
        console.error('⚠️ Failed to read push notification settings:', error.message);
        return {}; // Fail-open: if settings can't be read, allow push
    }
};

/**
 * Check if push notifications are enabled for a given notification type.
 * Returns true (enabled) by default if the setting doesn't exist.
 */
const isPushEnabled = async (notificationType) => {
    const settings = await getPushNotificationSettings();
    // If the key doesn't exist in settings, default to enabled (true)
    return settings[notificationType] !== false;
};

/**
 * Create a notification document in Firestore.
 * 
 * @param {Object} data
 * @param {string} data.type           - One of NOTIFICATION_TYPES
 * @param {string} data.title          - Short title (e.g., "New Ticket #TKT-1234")
 * @param {string} data.message        - Description text
 * @param {string} data.icon           - Ionicons icon name
 * @param {string} data.priority       - One of PRIORITY values
 * @param {string} [data.recipientId]  - Specific user UID (null = broadcast by role)
 * @param {string[]} [data.recipientRole] - Target roles, e.g., ['admin', 'sub-admin']
 * @param {string} [data.branch]       - Branch scope (null = all branches)
 * @param {string} data.sourceType     - Entity type: 'ticket', 'task', 'delivery', etc.
 * @param {string} data.sourceId       - Firestore doc ID of the source entity
 * @param {string} [data.route]        - Deep-link route, e.g., '/ticket-chat?id=xxx'
 * @param {string} data.createdBy      - UID of the user who performed the action
 * @param {string} data.createdByName  - Display name of the action performer
 * @returns {Promise<string>} The created notification document ID
 */
const sendPushNotification = async (notificationData) => {
    try {
        // ─── CHECK IF PUSH IS ENABLED FOR THIS NOTIFICATION TYPE ─────────
        const notificationType = notificationData.type;
        if (notificationType) {
            const enabled = await isPushEnabled(notificationType);
            if (!enabled) {
                console.log(`🔕 Push skipped for [${notificationType}] (disabled by admin)`);
                return;
            }
        }

        let fcmTokens = [];

        // Determine targets
        if (notificationData.recipientId) {
            const userDoc = await db.collection('users').doc(notificationData.recipientId).get();
            if (userDoc.exists && userDoc.data().fcmToken) {
                fcmTokens.push(userDoc.data().fcmToken);
            }
        } else if (notificationData.recipientRole && notificationData.recipientRole.length > 0) {
            let query = db.collection('users').where('role', 'in', notificationData.recipientRole);
            const snapshot = await query.get();
            
            snapshot.forEach(doc => {
                const userData = doc.data();
                if (userData.fcmToken) {
                    // Filter by branch if branch is specified and user role is not admin/sub-admin/super-admin
                    const isSystemRole = ADMIN_ROLES.includes(userData.role);
                    let branchMatch = true;
                    if (!isSystemRole) {
                        if (notificationData.branches && Array.isArray(notificationData.branches)) {
                            if (notificationData.branches.includes('All Branches')) {
                                branchMatch = true;
                            } else {
                                branchMatch = notificationData.branches.includes(userData.branch);
                            }
                        } else if (notificationData.branch) {
                            if (notificationData.branch === 'All Branches') {
                                branchMatch = true;
                            } else {
                                branchMatch = userData.branch === notificationData.branch;
                            }
                        }
                    }
                    if (branchMatch) {
                        fcmTokens.push(userData.fcmToken);
                    }
                }
            });
        }

        if (fcmTokens.length > 0) {
            const chunkSize = 500;
            let successTotal = 0;
            let failureTotal = 0;

            for (let i = 0; i < fcmTokens.length; i += chunkSize) {
                const tokenChunk = fcmTokens.slice(i, i + chunkSize);
                const payload = {
                    notification: {
                        title: notificationData.title,
                        body: notificationData.message,
                    },
                    data: {
                        route: notificationData.route || '',
                        sourceId: notificationData.sourceId || '',
                        sourceType: notificationData.sourceType || ''
                    },
                    tokens: tokenChunk
                };

                const response = await admin.messaging().sendEachForMulticast(payload);
                successTotal += response.successCount;
                failureTotal += response.failureCount;
            }
            console.log(`📲 FCM Push Sent: ${successTotal} successful, ${failureTotal} failed.`);
        }
    } catch (error) {
        console.error('⚠️ Failed to send FCM push notification:', error.message);
    }
};

const createNotification = async (data) => {
    try {
        const notificationData = {
            type: data.type,
            title: data.title || 'Notification',
            message: data.message || '',
            icon: data.icon || 'notifications-outline',
            priority: data.priority || PRIORITY.MEDIUM,
            mode: data.mode || null,

            // Targeting
            recipientId: data.recipientId || null,
            recipientRole: data.recipientRole || [],
            branch: data.branch || null,
            branches: data.branches || null,

            // Source reference for deep-linking
            sourceType: data.sourceType || 'general',
            sourceId: data.sourceId || '',
            route: data.route || null,

            // Status
            readBy: [],

            // Metadata
            createdBy: data.createdBy || 'system',
            createdByName: data.createdByName || 'System',
            createdAt: admin.firestore.FieldValue.serverTimestamp(),
        };

        const docRef = await db.collection('notifications').add(notificationData);
        console.log(`🔔 Notification created: [${data.type}] ${data.title} → ${docRef.id}`);

        // Trigger external push notification
        sendPushNotification(notificationData);

        return docRef.id;
    } catch (error) {
        // Notifications should NEVER break the main operation
        console.error('⚠️ Failed to create notification:', error.message);
        return null;
    }
};

/**
 * Create notifications for multiple specific recipients.
 * Useful when a single action targets multiple people.
 * 
 * @param {Object} baseData - Same as createNotification data, without recipientId
 * @param {string[]} recipientIds - Array of user UIDs
 */
const createNotificationForMultiple = async (baseData, recipientIds) => {
    try {
        const uniqueRecipientIds = Array.from(new Set((recipientIds || []).filter(Boolean)));
        if (uniqueRecipientIds.length === 0) return;

        const collectionRef = db.collection('notifications');
        const chunkSize = 500;

        for (let i = 0; i < uniqueRecipientIds.length; i += chunkSize) {
            const batch = db.batch();
            const chunk = uniqueRecipientIds.slice(i, i + chunkSize);

            for (const recipientId of chunk) {
                const docRef = collectionRef.doc();
                batch.set(docRef, {
                    ...baseData,
                    mode: baseData.mode || NOTIFICATION_MODES.BULK,
                    recipientId,
                    recipientRole: baseData.recipientRole || [],
                    readBy: [],
                    createdAt: admin.firestore.FieldValue.serverTimestamp(),
                });
            }
            await batch.commit();
        }
        uniqueRecipientIds.forEach(recipientId => {
            sendPushNotification({
                ...baseData,
                recipientId,
                recipientRole: [],
            });
        });
        console.log(`🔔 Batch notifications created: [${baseData.type}] → ${uniqueRecipientIds.length} recipients`);
    } catch (error) {
        console.error('⚠️ Failed to create batch notifications:', error.message);
    }
};

/**
 * Full notification: broadcast to every app role unless specific roles are supplied.
 */
const createFullNotification = async (data) => createNotification({
    ...data,
    type: data.type || NOTIFICATION_TYPES.FULL_NOTIFICATION,
    mode: NOTIFICATION_MODES.FULL,
    recipientId: null,
    recipientRole: data.recipientRole && data.recipientRole.length > 0
        ? data.recipientRole
        : ALL_NOTIFICATION_ROLES,
});

/**
 * Bulk notification: target many specific users and/or roles.
 */
const createBulkNotification = async (data) => {
    const recipientIds = Array.from(new Set(data.recipientIds || []));
    const recipientRole = data.recipientRole || [];

    if (recipientIds.length > 0) {
        await createNotificationForMultiple({
            ...data,
            type: data.type || NOTIFICATION_TYPES.BULK_NOTIFICATION,
            mode: NOTIFICATION_MODES.BULK,
        }, recipientIds);
    }

    if (recipientRole.length > 0) {
        await createNotification({
            ...data,
            type: data.type || NOTIFICATION_TYPES.BULK_NOTIFICATION,
            mode: NOTIFICATION_MODES.BULK,
            recipientId: null,
            recipientRole,
        });
    }
};

/**
 * Intermediate notification: progress/update notification for an existing workflow.
 */
const createIntermediateNotification = async (data) => createNotification({
    ...data,
    type: data.type || NOTIFICATION_TYPES.INTERMEDIATE_NOTIFICATION,
    mode: NOTIFICATION_MODES.INTERMEDIATE,
});

/**
 * Auto-cleanup: Delete notifications older than 30 days.
 * Called lazily during notification fetches to avoid scheduled jobs.
 */
const cleanupOldNotifications = async () => {
    try {
        const thirtyDaysAgo = new Date();
        thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

        const snapshot = await db.collection('notifications')
            .where('createdAt', '<', thirtyDaysAgo)
            .limit(100) // Process in batches to avoid timeout
            .get();

        if (snapshot.empty) return 0;

        const batch = db.batch();
        snapshot.docs.forEach(doc => batch.delete(doc.ref));
        await batch.commit();

        console.log(`🧹 Cleaned up ${snapshot.size} old notifications`);
        return snapshot.size;
    } catch (error) {
        console.error('⚠️ Notification cleanup failed:', error.message);
        return 0;
    }
};

module.exports = {
    createNotification,
    createNotificationForMultiple,
    createFullNotification,
    createBulkNotification,
    createIntermediateNotification,
    cleanupOldNotifications,
    NOTIFICATION_TYPES,
    NOTIFICATION_MODES,
    PRIORITY,
    ADMIN_ROLES,
    STAFF_ROLES,
    ALL_NOTIFICATION_ROLES,
};
