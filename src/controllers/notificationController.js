const db = require('../config/db');
const admin = require('../config/firebase');
const { cleanupOldNotifications } = require('../utils/notificationHelper');

/**
 * Notification Controller
 * 
 * Handles fetching, marking as read, and deleting notifications.
 * Notifications are role-filtered and branch-scoped server-side.
 */

// GET /api/notifications
// Returns notifications for the authenticated user based on role + branch
exports.getNotifications = async (req, res) => {
    try {
        const user = req.user;
        const { page = 1, limit = 50, unreadOnly } = req.query;
        const userRole = (user.role || '').toLowerCase();
        const userBranch = user.branch || user.branchName || '';

        // Lazy cleanup on every fetch (lightweight — only deletes if old docs exist)
        cleanupOldNotifications().catch(() => { });

        // Fetch all recent notifications (ordered by createdAt desc)
        const snapshot = await db.collection('notifications')
            .orderBy('createdAt', 'desc')
            .limit(1000) // Safety cap
            .get();

        let notifications = snapshot.docs.map(doc => {
            const data = doc.data();
            return {
                id: doc.id,
                ...data,
                createdAt: data.createdAt?.toDate?.() ? data.createdAt.toDate().toISOString() : data.createdAt,
                isRead: (data.readBy || []).includes(user.uid),
            };
        });

        // ─── ROLE-BASED FILTERING ────────────────────────────────────────
        notifications = notifications.filter(n => {
            // 1. Direct recipient match (specific user targeted)
            if (n.recipientId && n.recipientId === user.uid) return true;

            // 2. If notification has a specific recipientId but it's not us, skip
            if (n.recipientId && n.recipientId !== user.uid) return false;

            // 3. Role-based targeting
            const targetRoles = n.recipientRole || [];
            if (targetRoles.length > 0) {
                const roleMatch = targetRoles.some(r => r.toLowerCase() === userRole);
                if (!roleMatch) return false;
            }

            // 4. Branch scoping (managers and staff only see their branch notifications)
            const isStaffOrManager = ['manager', 'staff'].includes(userRole);
            if (isStaffOrManager) {
                // If notification is branch-scoped and doesn't match, skip
                if (n.branches && Array.isArray(n.branches)) {
                    if (!n.branches.includes(userBranch) && !n.branches.includes('All Branches')) return false;
                } else if (n.branch && n.branch !== userBranch && n.branch !== 'All Branches') {
                    return false;
                }
            }

            // 5. Don't show notifications created by the user themselves
            // if (n.createdBy === user.uid) return false;

            return true;
        });

        // Filter unread only if requested
        if (unreadOnly === 'true') {
            notifications = notifications.filter(n => !n.isRead);
        }

        // Pagination
        const pageNum = parseInt(page) || 1;
        const limitNum = parseInt(limit) || 50;
        const startIndex = (pageNum - 1) * limitNum;
        const paginatedNotifications = notifications.slice(startIndex, startIndex + limitNum);

        // Stats
        const unreadCount = notifications.filter(n => !n.isRead).length;

        res.status(200).json({
            notifications: paginatedNotifications,
            unreadCount,
            total: notifications.length,
            page: pageNum,
            totalPages: Math.ceil(notifications.length / limitNum),
        });
    } catch (error) {
        console.error('Error fetching notifications:', error);
        res.status(500).json({ message: 'Error fetching notifications', error: error.message });
    }
};

// GET /api/notifications/unread-count
// Lightweight endpoint for badge count only
exports.getUnreadCount = async (req, res) => {
    try {
        const user = req.user;
        const userRole = (user.role || '').toLowerCase();
        const userBranch = user.branch || user.branchName || '';

        const snapshot = await db.collection('notifications')
            .orderBy('createdAt', 'desc')
            .limit(1000)
            .get();

        let count = 0;

        snapshot.docs.forEach(doc => {
            const n = doc.data();
            const readBy = n.readBy || [];

            // Already read by this user
            if (readBy.includes(user.uid)) return;

            // Created by this user (don't count own notifications)
            // if (n.createdBy === user.uid) return;

            // Direct recipient
            if (n.recipientId && n.recipientId === user.uid) { count++; return; }
            if (n.recipientId && n.recipientId !== user.uid) return;

            // Role filter
            const targetRoles = n.recipientRole || [];
            if (targetRoles.length > 0) {
                if (!targetRoles.some(r => r.toLowerCase() === userRole)) return;
            }

            // Branch filter for managers and staff
            const isStaffOrManager = ['manager', 'staff'].includes(userRole);
            if (isStaffOrManager) {
                if (n.branches && Array.isArray(n.branches)) {
                    if (!n.branches.includes(userBranch) && !n.branches.includes('All Branches')) return;
                } else if (n.branch && n.branch !== userBranch && n.branch !== 'All Branches') {
                    return;
                }
            }

            count++;
        });

        res.status(200).json({ unreadCount: count });
    } catch (error) {
        console.error('Error fetching unread count:', error);
        res.status(500).json({ message: 'Error fetching unread count', error: error.message });
    }
};

// PUT /api/notifications/:id/read
// Mark a single notification as read
exports.markAsRead = async (req, res) => {
    try {
        const { id } = req.params;
        const user = req.user;

        const notifRef = db.collection('notifications').doc(id);
        const doc = await notifRef.get();

        if (!doc.exists) {
            return res.status(404).json({ message: 'Notification not found' });
        }

        const readBy = doc.data().readBy || [];
        if (!readBy.includes(user.uid)) {
            await notifRef.update({
                readBy: admin.firestore.FieldValue.arrayUnion(user.uid),
            });
        }

        res.status(200).json({ message: 'Notification marked as read' });
    } catch (error) {
        console.error('Error marking notification as read:', error);
        res.status(500).json({ message: 'Error marking notification as read', error: error.message });
    }
};

// PUT /api/notifications/read-all
// Mark all notifications as read for the current user
exports.markAllAsRead = async (req, res) => {
    try {
        const user = req.user;
        const userRole = (user.role || '').toLowerCase();
        const userBranch = user.branch || user.branchName || '';

        const snapshot = await db.collection('notifications')
            .orderBy('createdAt', 'desc')
            .limit(1000)
            .get();

        const batch = db.batch();
        let updateCount = 0;

        snapshot.docs.forEach(doc => {
            const n = doc.data();
            const readBy = n.readBy || [];

            // Skip if already read
            if (readBy.includes(user.uid)) return;

            // Skip own notifications
            // if (n.createdBy === user.uid) return;

            // Check if this notification is relevant to the user
            let isRelevant = false;

            if (n.recipientId === user.uid) {
                isRelevant = true;
            } else if (!n.recipientId) {
                const targetRoles = n.recipientRole || [];
                if (targetRoles.length === 0 || targetRoles.some(r => r.toLowerCase() === userRole)) {
                    const isStaffOrManager = ['manager', 'staff'].includes(userRole);
                    if (isStaffOrManager) {
                        if (n.branches && Array.isArray(n.branches)) {
                            isRelevant = n.branches.includes(userBranch);
                        } else {
                            isRelevant = !n.branch || n.branch === userBranch;
                        }
                    } else {
                        isRelevant = true;
                    }
                }
            }

            if (isRelevant) {
                batch.update(doc.ref, { readBy: admin.firestore.FieldValue.arrayUnion(user.uid) });
                updateCount++;
            }
        });

        if (updateCount > 0) {
            await batch.commit();
        }

        res.status(200).json({ message: `${updateCount} notifications marked as read` });
    } catch (error) {
        console.error('Error marking all as read:', error);
        res.status(500).json({ message: 'Error marking all as read', error: error.message });
    }
};

// DELETE /api/notifications/:id
exports.deleteNotification = async (req, res) => {
    try {
        const { id } = req.params;
        const notifRef = db.collection('notifications').doc(id);
        const doc = await notifRef.get();

        if (!doc.exists) {
            return res.status(404).json({ message: 'Notification not found' });
        }

        await notifRef.delete();
        res.status(200).json({ message: 'Notification deleted' });
    } catch (error) {
        console.error('Error deleting notification:', error);
        res.status(500).json({ message: 'Error deleting notification', error: error.message });
    }
};
