const cron = require('node-cron');
const db = require('../config/db');
const { createFullNotification, NOTIFICATION_TYPES, PRIORITY, ADMIN_ROLES } = require('./notificationHelper');
const { backupDB } = require('../../scripts/backup_db');
const { ensureRecurringTaskInstances } = require('./taskScheduler');

const MS_PER_DAY = 1000 * 60 * 60 * 24;
const DEFAULT_LICENSE_REMINDER_DAYS = 30;
const LICENSE_REMINDER_CRON = process.env.LICENSE_REMINDER_CRON || '0 8 * * *';
const LICENSE_REMINDER_TIMEZONE = process.env.LICENSE_REMINDER_TIMEZONE || 'Asia/Colombo';

const toDateOnlyUtc = (value) => {
    const date = value?.toDate?.() ? value.toDate() : new Date(value);
    if (Number.isNaN(date.getTime())) return null;
    return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
};

const getReminderDays = (license) => {
    const parsed = parseInt(license.reminderDays, 10);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : DEFAULT_LICENSE_REMINDER_DAYS;
};

// License expiry reminders. Exported so a scheduled serverless function can run it too.
const runLicenseExpiryCheck = async () => {
    console.log('⏳ Running daily license expiration check...');
    const licensesSnapshot = await db.collection('licenses').where('status', '==', 'Active').get();

    if (licensesSnapshot.empty) {
        console.log('No active licenses found.');
        return 0;
    }

    const now = new Date();
    const today = toDateOnlyUtc(now);
    const todayStr = today.toISOString().split('T')[0];
    let notificationsSent = 0;
    const pending = [];

    licensesSnapshot.forEach(doc => {
        const license = doc.data();
        if (!license.endDate) return;

        const endDate = toDateOnlyUtc(license.endDate);
        if (!endDate) return;

        const diffDays = Math.ceil((endDate - today) / MS_PER_DAY);
        const reminderDays = getReminderDays(license);

        // Notify every day from reminderDays before expiry until the license is renewed/deactivated.
        if (diffDays <= reminderDays) {

            // Prevent duplicate notifications on the same day
            if (license.lastNotifiedDate === todayStr) {
                return; // Skip if already notified today
            }

            const isExpired = diffDays < 0;
            const isExpiringToday = diffDays === 0;
            
            const notificationPromises = [];

            notificationPromises.push(createFullNotification({
                type: isExpired ? NOTIFICATION_TYPES.LICENSE_EXPIRED : NOTIFICATION_TYPES.LICENSE_EXPIRING,
                title: isExpired ? 'License Expired' : (isExpiringToday ? 'License Expires Today' : 'License Expiring Soon'),
                message: `License "${license.title}" for ${license.branchName || license.branch || 'selected branch'} ${isExpired ? 'expired on' : 'expires on'} ${license.endDate}`,
                icon: 'key-outline',
                priority: isExpired ? PRIORITY.CRITICAL : PRIORITY.HIGH,
                recipientRole: [...ADMIN_ROLES, 'manager'],
                branch: license.branch,
                sourceType: 'license',
                sourceId: doc.id,
                route: '/admin/license-management',
                createdBy: 'system',
                createdByName: 'System',
            }).catch(() => { }));

            // If expired, update status to prevent endless daily spam
            const updateData = { lastNotifiedDate: todayStr };
            if (isExpired) {
                updateData.status = 'Expired';
            }

            // Mark as notified today and potentially expired
            notificationPromises.push(doc.ref.update(updateData).catch(() => { }));
            
            pending.push(...notificationPromises);

            notificationsSent++;
        }
    });

    await Promise.all(pending);
    console.log(`✅ Daily check complete. Sent ${notificationsSent} license notifications.`);
    return notificationsSent;
};

// Daily recurring task instances. Exported for the same reason.
const runRecurringTaskGeneration = async () => {
    console.log('⏳ Generating daily recurring task instances...');
    const result = await ensureRecurringTaskInstances(new Date());
    console.log('✅ Recurring task generation result:', result);
    return result;
};

// Run daily cron jobs (long-running server only; serverless hosts schedule the functions above)
const startCronJobs = () => {
    // 1. License Expiry Check (Daily morning check)
    cron.schedule(LICENSE_REMINDER_CRON, async () => {
        try {
            await runLicenseExpiryCheck();
        } catch (error) {
            console.error('❌ Error during daily license check:', error);
        }
    }, { timezone: LICENSE_REMINDER_TIMEZONE });

    // 2. Database Backup: Run every night at midnight (Asia/Colombo timezone).
    // Backups are written to Firebase Storage, which a Spark (free) project does not have,
    // so they are skipped when uploads go to Cloudinary instead.
    if (process.env.STORAGE_PROVIDER !== 'cloudinary') {
        cron.schedule('0 0 * * *', async () => {
            console.log('⏳ Running automated nightly database backup...');
            try {
                await backupDB();
                console.log('✅ Automated nightly backup complete.');
            } catch (error) {
                console.error('❌ Automated nightly backup failed:', error.message);
            }
        }, { timezone: LICENSE_REMINDER_TIMEZONE });
    }

    // 3. Recurring task instances: same schedule as the generateDailyTaskInstances Cloud Function,
    // for hosts that run the plain Express server (e.g. Render) instead of Cloud Functions.
    cron.schedule('5 0 * * *', async () => {
        try {
            await runRecurringTaskGeneration();
        } catch (error) {
            console.error('❌ Recurring task generation failed:', error.message);
        }
    }, { timezone: 'UTC' });

    console.log('🕒 Cron jobs initialized.');
};

module.exports = { startCronJobs, runLicenseExpiryCheck, runRecurringTaskGeneration };
