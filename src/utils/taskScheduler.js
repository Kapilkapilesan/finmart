const admin = require('../config/firebase');
const db = require('../config/db');

const TASK_KIND_TEMPLATE = 'recurring-template';
const TASK_KIND_GENERATED = 'generated';

const getUtcDateKey = (date = new Date()) => date.toISOString().slice(0, 10);

const getUtcWeekdayShort = (date = new Date()) => (
    ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][date.getUTCDay()]
);

const normalizeList = (value) => {
    if (Array.isArray(value)) return value.map(item => String(item).trim()).filter(Boolean);
    if (!value) return [];
    return String(value)
        .split(',')
        .map(item => item.replace(/^Day\s+/i, '').trim())
        .filter(Boolean);
};

const getTemplateRecurrence = (task) => {
    const type = String(task.type || task.recurrence || '').toLowerCase();
    if (type === 'daily') return 'daily';
    if (type === 'weekly') return 'weekly';
    if (type === 'monthly') return 'monthly';
    return null;
};

const templateMatchesDate = (template, date = new Date()) => {
    const recurrence = getTemplateRecurrence(template);
    if (recurrence === 'daily') return true;

    if (recurrence === 'weekly') {
        const selectedDays = normalizeList(template.recurrenceDays || template.intervalDetails);
        return selectedDays.includes(getUtcWeekdayShort(date));
    }

    if (recurrence === 'monthly') {
        const selectedDays = normalizeList(template.recurrenceMonthDays || template.intervalDetails);
        return selectedDays.includes(String(date.getUTCDate()));
    }

    return false;
};

const buildGeneratedTask = (template, templateId, occurrenceDate) => ({
    title: template.title,
    description: template.description || '',
    branch: template.branch,
    branchId: template.branchId || null,
    branchName: template.branchName || template.branch || null,
    priority: template.priority,
    type: 'One Time',
    sourceType: template.type,
    taskKind: TASK_KIND_GENERATED,
    templateId,
    occurrenceDate,
    date: occurrenceDate,
    status: 'Pending',
    assignments: (template.assignments || []).map(assignment => {
        const { dailyStatus, ...rest } = assignment;
        return {
            ...rest,
            status: 'Pending'
        };
    }),
    createdBy: template.createdBy || null,
    generatedAt: admin.firestore.FieldValue.serverTimestamp(),
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
    updatedAt: admin.firestore.FieldValue.serverTimestamp()
});

const mergeGeneratedAssignments = (templateAssignments = [], existingAssignments = []) => {
    const existingByStaffId = new Map(
        existingAssignments.map(assignment => [String(assignment.staffId), assignment])
    );

    return templateAssignments.map(assignment => {
        const { dailyStatus, ...templateAssignment } = assignment;
        const existing = existingByStaffId.get(String(assignment.staffId));
        return {
            ...templateAssignment,
            status: existing?.status || 'Pending'
        };
    });
};

const getRolledUpStatus = (assignments = [], fallback = 'Pending') => {
    if (assignments.length === 0) return fallback;
    if (assignments.every(assignment => assignment.status === 'Approved')) return 'Approved';
    if (assignments.every(assignment => assignment.status === 'Complete' || assignment.status === 'Approved')) return 'Complete';
    if (assignments.some(assignment => assignment.status === 'Processing' || assignment.status === 'Complete')) return 'In Progress';
    return 'Pending';
};

const ensureRecurringTaskInstances = async (date = new Date()) => {
    const occurrenceDate = getUtcDateKey(date);
    const snapshot = await db.collection('tasks').get();

    let created = 0;
    let synced = 0;
    let skipped = 0;

    for (const doc of snapshot.docs) {
        const template = doc.data();
        const assignments = template.assignments || [];
        const isTemplate = template.taskKind === TASK_KIND_TEMPLATE ||
            (!template.taskKind && ['Daily', 'Weekly', 'Monthly'].includes(template.type));

        if (!isTemplate || template.status === 'Archived' || assignments.length === 0 || !templateMatchesDate(template, date)) {
            skipped += 1;
            continue;
        }

        const instanceKey = `${doc.id}_${occurrenceDate}`;
        const instanceRef = db.collection('tasks').doc(instanceKey);
        const existing = await instanceRef.get();

        if (existing.exists) {
            const existingTask = existing.data();
            if (!['Complete', 'Approved', 'Archived'].includes(existingTask.status)) {
                const syncedAssignments = mergeGeneratedAssignments(assignments, existingTask.assignments || []);
                await instanceRef.update({
                    title: template.title,
                    description: template.description || '',
                    branch: template.branch,
                    branchId: template.branchId || null,
                    branchName: template.branchName || template.branch || null,
                    priority: template.priority,
                    assignments: syncedAssignments,
                    status: getRolledUpStatus(syncedAssignments, existingTask.status),
                    updatedAt: admin.firestore.FieldValue.serverTimestamp()
                });
                synced += 1;
            }
            skipped += 1;
            continue;
        }

        await instanceRef.set({
            ...buildGeneratedTask(template, doc.id, occurrenceDate),
            instanceKey
        });
        created += 1;
    }

    return { occurrenceDate, created, synced, skipped };
};

module.exports = {
    TASK_KIND_TEMPLATE,
    TASK_KIND_GENERATED,
    getUtcDateKey,
    ensureRecurringTaskInstances
};
