const admin = require('../config/firebase');
const db = require('../config/db');
const {
    resolveBranchIdentity,
    getCollectionByBranchCompatibility
} = require('../utils/relationshipUtils');
const {
    TASK_KIND_TEMPLATE,
    ensureRecurringTaskInstances
} = require('../utils/taskScheduler');
const {
    createNotification,
    createBulkNotification,
    NOTIFICATION_TYPES,
    PRIORITY,
    ADMIN_ROLES
} = require('../utils/notificationHelper');

const ACTIVE_TASK_STATUSES = ['Pending', 'Processing', 'In Progress', 'Complete', 'Approved', 'Rejected'];
const PRIORITIES = ['High', 'Medium', 'Low'];
const RECURRING_TYPES = ['Daily', 'Weekly', 'Monthly'];

const isAdminRole = (role = '') => ['admin', 'sub-admin', 'super-admin'].includes(String(role).toLowerCase());
const isManagerRole = (role = '') => String(role).toLowerCase() === 'manager';
const isStaffRole = (role = '') => String(role).toLowerCase() === 'staff';
const isRecurringTask = (task = {}) => RECURRING_TYPES.includes(task.type);
const isActiveStatus = (value = '') => {
    const val = String(value || '').toLowerCase();
    return val !== 'inactive' && val !== 'offline';
};
const isActiveBranch = (branch = {}) => isActiveStatus(branch.status || branch.branchStatus) && branch.deleted !== true;
const isActiveStaff = (staff = {}) => isActiveStatus(staff.staffStatus || staff.status) && staff.deleted !== true;

const normalizeList = (value) => {
    if (Array.isArray(value)) return value.map(item => String(item).trim()).filter(Boolean);
    if (!value) return [];
    return String(value)
        .split(',')
        .map(item => item.replace(/^Day\s+/i, '').trim())
        .filter(Boolean);
};

const isValidDateKey = (value) => /^\d{4}-\d{2}-\d{2}$/.test(String(value || ''));

const todayUtcKey = () => new Date().toISOString().slice(0, 10);

const getTaskBranchName = (task = {}) => task.branchName || task.branch || '';

const validateTaskUpdatePayload = (currentTask, updateData) => {
    if (updateData.priority && !PRIORITIES.includes(updateData.priority)) {
        return 'priority must be High, Medium, or Low.';
    }

    const type = updateData.type || currentTask.type || 'One Time';
    if (type !== 'One Time' && !RECURRING_TYPES.includes(type)) {
        return 'type must be One Time, Daily, Weekly, or Monthly.';
    }

    if (Object.prototype.hasOwnProperty.call(updateData, 'date') && type === 'One Time') {
        if (!isValidDateKey(updateData.date)) {
            return 'date must be a valid YYYY-MM-DD future date.';
        }
        if (updateData.date <= todayUtcKey()) {
            return 'One-time task date must be a future date.';
        }
    }

    if (type === 'Weekly' && Object.prototype.hasOwnProperty.call(updateData, 'recurrenceDays')) {
        if (normalizeList(updateData.recurrenceDays).length === 0) {
            return 'Weekly recurring tasks require at least one day.';
        }
    }

    if (type === 'Monthly' && Object.prototype.hasOwnProperty.call(updateData, 'recurrenceMonthDays')) {
        const days = normalizeList(updateData.recurrenceMonthDays);
        if (days.length === 0 || days.some(day => Number(day) < 1 || Number(day) > 31)) {
            return 'Monthly recurring tasks require valid month days from 1 to 31.';
        }
    }

    return null;
};

const validateAssignmentsForBranch = async (transaction, assignments, branchIdentity) => {
    const targetBranchName = branchIdentity.branchName || branchIdentity.branch;
    const targetBranchId = branchIdentity.branchId;
    const uniqueStaffIds = Array.from(new Set(
        (assignments || []).map(assignment => String(assignment.staffId || '').trim()).filter(Boolean)
    ));

    if (targetBranchId) {
        const branchDoc = await transaction.get(db.collection('branches').doc(targetBranchId));
        if (branchDoc.exists && !isActiveBranch(branchDoc.data())) {
            throw new Error('Task can only be assigned to an active branch.');
        }
    }

    for (const staffId of uniqueStaffIds) {
        const staffDoc = await transaction.get(db.collection('users').doc(staffId));
        if (!staffDoc.exists) {
            throw new Error('Invalid staff assignment.');
        }

        const staff = staffDoc.data();
        if (!isActiveStaff(staff)) {
            throw new Error('Inactive staff cannot be assigned to a task.');
        }

        const sameBranchId = targetBranchId && staff.branchId && String(staff.branchId) === String(targetBranchId);
        const sameBranchName = targetBranchName && (staff.branchName === targetBranchName || staff.branch === targetBranchName);

        if (!sameBranchId && !sameBranchName) {
            throw new Error('Staff does not belong to the task branch.');
        }
    }
};

const validateTaskPayload = (taskData) => {
    const requiredFields = ['title', 'priority'];

    for (const field of requiredFields) {
        if (!taskData[field]) {
            return `${field} is required.`;
        }
    }

    const hasBranchTargets = taskData.allBranches === true ||
        (Array.isArray(taskData.branchIds) && taskData.branchIds.length > 0) ||
        taskData.branch;

    if (!hasBranchTargets) {
        return 'At least one branch is required.';
    }

    if (!PRIORITIES.includes(taskData.priority)) {
        return 'priority must be High, Medium, or Low.';
    }

    const type = taskData.type || 'One Time';
    if (type !== 'One Time' && !RECURRING_TYPES.includes(type)) {
        return 'type must be One Time, Daily, Weekly, or Monthly.';
    }

    if (type === 'One Time') {
        if (!isValidDateKey(taskData.date)) {
            return 'date must be a valid YYYY-MM-DD future date.';
        }
        if (taskData.date <= todayUtcKey()) {
            return 'One-time task date must be a future date.';
        }
    }

    if (type === 'Weekly' && normalizeList(taskData.recurrenceDays || taskData.intervalDetails).length === 0) {
        return 'Weekly recurring tasks require at least one day.';
    }

    if (type === 'Monthly') {
        const days = normalizeList(taskData.recurrenceMonthDays || taskData.intervalDetails);
        if (days.length === 0 || days.some(day => Number(day) < 1 || Number(day) > 31)) {
            return 'Monthly recurring tasks require valid month days from 1 to 31.';
        }
    }

    return null;
};

const getBranchDisplayName = (branchData = {}) => (
    branchData.name || branchData.branchName || branchData.branch || ''
);

const resolveTargetBranches = async (taskData) => {
    if (taskData.allBranches === true) {
        const snapshot = await db.collection('branches').get();
        
        return snapshot.docs
            .map(doc => ({
                branchId: doc.id,
                branchName: getBranchDisplayName(doc.data()),
                branch: getBranchDisplayName(doc.data()),
                branchStatus: doc.data().status || doc.data().branchStatus,
                deleted: doc.data().deleted === true,
                managerId: doc.data().managerId || ''
            }))
            .filter(branch => branch.branchName && isActiveBranch(branch) && branch.managerId);
    }

    if (Array.isArray(taskData.branchIds) && taskData.branchIds.length > 0) {
        const branches = [];
        const uniqueIds = Array.from(new Set(taskData.branchIds.map(id => String(id).trim()).filter(Boolean)));

        for (const branchId of uniqueIds) {
            const doc = await db.collection('branches').doc(branchId).get();
            if (!doc.exists) continue;
            const branchName = getBranchDisplayName(doc.data());
            branches.push({
                branchId: doc.id,
                branchName,
                branch: branchName,
                branchStatus: doc.data().status || doc.data().branchStatus,
                deleted: doc.data().deleted === true
            });
        }

        return branches;
    }

    const branchIdentity = await resolveBranchIdentity(db, {
        branchId: taskData.branchId,
        branchName: taskData.branchName || taskData.branch
    });

    if (branchIdentity.branchId) {
        const branchDoc = await db.collection('branches').doc(branchIdentity.branchId).get();
        if (branchDoc.exists) {
            branchIdentity.branchStatus = branchDoc.data().status || branchDoc.data().branchStatus;
            branchIdentity.deleted = branchDoc.data().deleted === true;
        }
    }

    return [branchIdentity];
};

/**
 * GET /api/tasks
 * Fetch tasks (Optional filter by branch or status)
 */
exports.getAllTasks = async (req, res) => {
    try {
        const { branch, status, date, includeTemplates } = req.query;
        let tasks;
        if (branch) {
            const branchIdentity = await resolveBranchIdentity(db, { branchName: branch });
            tasks = await getCollectionByBranchCompatibility(db, 'tasks', branchIdentity);
        } else {
            const snapshot = await db.collection('tasks').get();
            tasks = snapshot.docs.map(doc => ({
                id: doc.id,
                ...doc.data()
            }));
        }

        // Filter out archived/deleted tasks by default
        tasks = tasks.filter(task => !task.deleted && task.status !== 'Archived');

        const userRole = (req.user?.role || '').toLowerCase();
        const isAdmin = userRole === 'admin' || userRole === 'super-admin' || userRole === 'sub-admin';
        if (!isAdmin) {
            const userBranch = req.user?.branch || req.user?.branchName;
            if (userBranch) {
                tasks = tasks.filter(task => task.branch === userBranch || task.branchName === userBranch);
            } else {
                tasks = []; // Explicitly return empty for unassigned managers/staff
            }
        }

        if (date) {
            tasks = tasks.filter(task => task.date === date || task.occurrenceDate === date);
        }

        if (includeTemplates !== 'true') {
            tasks = tasks.filter(task => task.taskKind !== TASK_KIND_TEMPLATE);
        }

        if (status) {
            tasks = tasks.filter(task => {
                const overallMatch = task.status === status;
                const assignmentMatch = Array.isArray(task.assignments) && 
                    task.assignments.some(a => a.status === status);
                return overallMatch || assignmentMatch;
            });
        }

        // Sort in-memory by createdAt descending
        // This avoids the 'Missing Index' error produced by Firestore when 
        // using where() and orderBy() on different fields simultaneously.
        tasks.sort((a, b) => {
            const timeA = a.createdAt?.seconds || 0;
            const timeB = b.createdAt?.seconds || 0;
            return timeB - timeA;
        });

        res.json(tasks);
    } catch (error) {
        console.error('Error fetching tasks:', error);
        res.status(500).json({ message: 'Failed to fetch tasks.' });
    }
};

/**
 * POST /api/tasks
 * Create a new task
 */
exports.createTask = async (req, res) => {
    try {
        const taskData = req.body;
        const validationError = validateTaskPayload(taskData);

        if (validationError) {
            return res.status(400).json({ message: validationError });
        }

        const targetBranches = (await resolveTargetBranches(taskData)).filter(isActiveBranch);

        if (targetBranches.length === 0) {
            return res.status(400).json({ message: 'No active branches were found for this task.' });
        }

        const taskType = taskData.type || 'One Time';
        const recurring = isRecurringTask({ type: taskType });
        const weeklyDays = taskType === 'Weekly'
            ? normalizeList(taskData.recurrenceDays || taskData.intervalDetails)
            : [];
        const monthlyDays = taskType === 'Monthly'
            ? normalizeList(taskData.recurrenceMonthDays || taskData.intervalDetails)
            : [];

        // Prevent Duplicate Tasks
        const duplicatePromises = targetBranches.map(async (branchIdentity) => {
            const duplicateQuery = db.collection('tasks')
                .where('title', '==', String(taskData.title).trim())
                .where('branchName', '==', branchIdentity.branchName)
                .where('type', '==', taskType);
                
            const duplicateSnapshot = await duplicateQuery.get();
            let isDuplicate = false;
            duplicateSnapshot.forEach(doc => {
                const existingTask = doc.data();
                if (existingTask.deleted || existingTask.status === 'Archived') return;
                
                if (taskType === 'One Time') {
                    if (existingTask.date === taskData.date) isDuplicate = true;
                } else if (taskType === 'Weekly') {
                     const existingDays = normalizeList(existingTask.intervalDetails || existingTask.recurrenceDays).sort().join(',');
                     const newDays = weeklyDays.slice().sort().join(',');
                     if (existingDays === newDays) isDuplicate = true;
                } else if (taskType === 'Monthly') {
                     const existingDays = normalizeList(existingTask.intervalDetails || existingTask.recurrenceMonthDays).sort().join(',');
                     const newDays = monthlyDays.slice().sort().join(',');
                     if (existingDays === newDays) isDuplicate = true;
                } else if (taskType === 'Daily') {
                     isDuplicate = true;
                }
            });
            
            return isDuplicate ? branchIdentity.branchName : null;
        });

        const duplicatesFound = (await Promise.all(duplicatePromises)).filter(Boolean);
        if (duplicatesFound.length > 0) {
            return res.status(409).json({ 
                message: `Duplicate task detected! A ${taskType} task named "${String(taskData.title).trim()}" already exists for: ${duplicatesFound.join(', ')}.` 
            });
        }

        const batch = db.batch();
        const createdTasks = targetBranches.map((branchIdentity) => {
            const docRef = db.collection('tasks').doc();
            const { branchIds, allBranches, ...taskFields } = taskData;
            const newTask = {
                ...taskFields,
                title: String(taskData.title).trim(),
                branch: branchIdentity.branch,
                branchId: branchIdentity.branchId,
                branchName: branchIdentity.branchName,
                type: taskType,
                taskKind: recurring ? TASK_KIND_TEMPLATE : (taskData.taskKind || 'task'),
                isRecurring: recurring,
                recurrence: recurring ? taskType.toLowerCase() : null,
                recurrenceDays: weeklyDays,
                recurrenceMonthDays: monthlyDays,
                status: taskData.status || 'Pending',
                createdBy: req.user.uid,
                createdAt: admin.firestore.FieldValue.serverTimestamp(),
                updatedAt: admin.firestore.FieldValue.serverTimestamp()
            };

            batch.set(docRef, newTask);
            return { id: docRef.id, ...newTask };
        });

        await batch.commit();

        // 🔔 Notify: New Task Created for branches
        createdTasks.forEach(task => {
            if (task.taskKind !== TASK_KIND_TEMPLATE) {
                createNotification({
                    type: NOTIFICATION_TYPES.TASK_ASSIGNED,
                    title: 'New Task Assigned',
                    message: `New task: "${task.title}" has been assigned to ${task.branchName}`,
                    icon: 'clipboard-outline',
                    priority: task.priority === 'High' ? PRIORITY.HIGH : PRIORITY.MEDIUM,
                    recipientRole: [...ADMIN_ROLES, 'manager'],
                    branch: task.branch,
                    sourceType: 'task',
                    sourceId: task.id,
                    route: `/(tabs)?tab=index`, // Dashboard task list
                    createdBy: req.user.uid,
                    createdByName: req.user.name || 'Admin',
                }).catch(() => {});
            }
        });

        res.status(201).json({
            message: createdTasks.length === 1
                ? 'Task created successfully.'
                : `Task created successfully for ${createdTasks.length} branches.`,
            task: createdTasks[0],
            tasks: createdTasks
        });
    } catch (error) {
        console.error('Error creating task:', error);
        res.status(500).json({ message: 'Failed to create task.' });
    }
};

exports.updateTask = async (req, res) => {
    try {
        const { id } = req.params;
        const updateData = req.body;
        const userRole = req.user?.role || '';

        const taskRef = db.collection('tasks').doc(id);

        let finalUpdatedTask = null;
        let shouldGenerateToday = false;

        await db.runTransaction(async (t) => {
            const doc = await t.get(taskRef);

            if (!doc.exists) {
                throw new Error('Task not found.');
            }

            const currentTask = doc.data();
            const adminUser = isAdminRole(userRole);
            const managerUser = isManagerRole(userRole);
            const staffUser = isStaffRole(userRole);
            const requestedFields = Object.keys(updateData);

            if (currentTask.deleted || currentTask.status === 'Archived') {
                throw new Error('Task archived.');
            }

            if (adminUser) {
                const validationError = validateTaskUpdatePayload(currentTask, updateData);
                if (validationError) {
                    throw new Error(validationError);
                }

                const isTemplate = currentTask.taskKind === TASK_KIND_TEMPLATE;
                const lockedFields = [
                    'title',
                    'description',
                    'branch',
                    'branchId',
                    'branchName',
                    'type',
                    'date',
                    'priority',
                    'recurrenceDays',
                    'recurrenceMonthDays',
                    'intervalDetails',
                    'assignments'
                ];
                const changesLockedFields = requestedFields.some(field => lockedFields.includes(field));

                if (!isTemplate && ['Complete', 'Approved'].includes(currentTask.status) && changesLockedFields) {
                    throw new Error('Completed tasks cannot be edited.');
                }
            }

            if (!adminUser) {
                const taskBranch = getTaskBranchName(currentTask);

                if (managerUser) {
                    if (!req.user?.branch || taskBranch !== req.user.branch) {
                        throw new Error('Access denied.');
                    }
                    const managerStaffProgressUpdate = updateData.staffId && updateData.staffStatus;
                    const allowedManagerFields = managerStaffProgressUpdate ? ['staffId', 'staffStatus'] : ['status'];
                    const hasDisallowedField = requestedFields.some(field => !allowedManagerFields.includes(field));
                    if (hasDisallowedField) {
                        throw new Error('Access denied.');
                    }
                    if (managerStaffProgressUpdate && !['Pending', 'Processing', 'Complete'].includes(updateData.staffStatus)) {
                        throw new Error('Access denied.');
                    }
                    if (!managerStaffProgressUpdate && !['Processing', 'In Progress', 'Complete'].includes(updateData.status)) {
                        throw new Error('Access denied.');
                    }
                } else if (staffUser) {
                    if (String(updateData.staffId) !== String(req.user.id || req.user.uid)) {
                        throw new Error('Access denied.');
                    }
                    const allowedStaffFields = ['staffId', 'staffStatus'];
                    const hasDisallowedField = requestedFields.some(field => !allowedStaffFields.includes(field));
                    if (hasDisallowedField || !['Pending', 'Processing', 'Complete'].includes(updateData.staffStatus)) {
                        throw new Error('Access denied.');
                    }
                } else {
                    throw new Error('Access denied.');
                }
            }

            if (updateData.status && !ACTIVE_TASK_STATUSES.includes(updateData.status)) {
                throw new Error('Invalid task status.');
            }

            let finalUpdateData = {
                updatedAt: admin.firestore.FieldValue.serverTimestamp()
            };

            let assignmentsChanged = false;
            let staffProgressChanged = false;
            let staffProgressTarget = null;
            let currentAssignments = currentTask.assignments || [];
            let targetBranchIdentity = {
                branch: currentTask.branch,
                branchId: currentTask.branchId,
                branchName: currentTask.branchName || currentTask.branch
            };

            // Case 1: Individual staff status update (efficient & race-condition free)
            if (updateData.staffId && updateData.staffStatus) {
                const isAssignedStaff = currentAssignments.some(a => String(a.staffId) === String(updateData.staffId));
                if (!isAssignedStaff) {
                    throw new Error('Access denied.');
                }

                staffProgressChanged = true;
                staffProgressTarget = String(updateData.staffId);
                currentAssignments = currentAssignments.map(a =>
                    String(a.staffId) === String(updateData.staffId)
                        ? { ...a, status: updateData.staffStatus }
                        : a
                );
                assignmentsChanged = true;

                delete updateData.staffId;
                delete updateData.staffStatus;
            }

            // Case 2: Array of assignments provided (e.g. from Admin Assign Task)
            if (updateData.assignments) {
                currentAssignments = updateData.assignments;
                assignmentsChanged = true;
                delete updateData.assignments;
            }

            // Copy the rest of updateData
            Object.assign(finalUpdateData, updateData);

            if (updateData.branch || updateData.branchName || updateData.branchId) {
                const branchIdentity = await resolveBranchIdentity(db, {
                    branchId: updateData.branchId || currentTask.branchId,
                    branchName: updateData.branchName || updateData.branch || currentTask.branchName || currentTask.branch
                });
                if (branchIdentity.branchId) {
                    const branchDoc = await t.get(db.collection('branches').doc(branchIdentity.branchId));
                    if (branchDoc.exists && !isActiveBranch(branchDoc.data())) {
                        throw new Error('Task can only be assigned to an active branch.');
                    }
                }
                finalUpdateData.branch = branchIdentity.branch;
                finalUpdateData.branchId = branchIdentity.branchId;
                finalUpdateData.branchName = branchIdentity.branchName;
                targetBranchIdentity = branchIdentity;
            }

            if (staffProgressChanged && staffProgressTarget) {
                await validateAssignmentsForBranch(t, [{ staffId: staffProgressTarget }], targetBranchIdentity);
            } else if (assignmentsChanged || updateData.branch || updateData.branchName || updateData.branchId) {
                await validateAssignmentsForBranch(t, currentAssignments, targetBranchIdentity);
            }

            // Re-evaluate overall status if assignments changed
            if (assignmentsChanged) {
                finalUpdateData.assignments = currentAssignments;
                shouldGenerateToday = currentTask.taskKind === TASK_KIND_TEMPLATE ||
                    (!currentTask.taskKind && isRecurringTask(currentTask));

                // Only automatically change overall status if it isn't being explicitly overridden by Admin
                if (!updateData.status) {
                    const allComplete = currentAssignments.length > 0 && currentAssignments.every(a => a.status === 'Complete');
                    const anyProcessing = currentAssignments.some(a => ['Processing', 'In Progress'].includes(a.status));
                    const anyComplete = currentAssignments.some(a => a.status === 'Complete');

                    if (allComplete) {
                        finalUpdateData.status = 'Complete';
                    } else if (anyProcessing || anyComplete) {
                        finalUpdateData.status = 'In Progress';
                    } else {
                        finalUpdateData.status = currentTask.status; // Fallback
                    }
                }
            }

            // Case 3: Admin Rejects task
            if (updateData.status === 'Rejected') {
                // When rejected, reopen completed assignments to 'Processing'
                finalUpdateData.assignments = currentAssignments.map(a =>
                    a.status === 'Complete' || a.status === 'Approved' ? { ...a, status: 'Processing' } : a
                );
                finalUpdateData.status = 'In Progress'; // Move overall task back to In Progress
            }

            // Case 4: Admin Approves task
            if (updateData.status === 'Approved') {
                finalUpdateData.assignments = currentAssignments.map(a =>
                    a.status === 'Complete' ? { ...a, status: 'Approved' } : a
                );
            }

            // Track changes in actionLog
            const actionEntry = {
                action: 'UPDATE',
                userId: req.user.uid,
                userName: req.user.name || req.user.email,
                timestamp: new Date().toISOString(),
                changes: Object.keys(updateData)
            };

            finalUpdateData.actionLog = admin.firestore.FieldValue.arrayUnion(actionEntry);

            t.update(taskRef, finalUpdateData);
            finalUpdatedTask = { id, ...currentTask, ...finalUpdateData };

            // 🔔 Notify on updates (inside transaction listener but after t.update is scheduled)
            // Note: We use the resolved finalUpdatedTask for notification data
            if (finalUpdatedTask) {
                const isTemplate = finalUpdatedTask.taskKind === TASK_KIND_TEMPLATE;
                
                // 1. Notify Staff if assignments changed or individual status updated
                if (assignmentsChanged && !isTemplate) {
                    const staffIds = (finalUpdatedTask.assignments || []).map(a => a.staffId).filter(Boolean);
                    if (staffIds.length > 0) {
                        createBulkNotification({
                            type: NOTIFICATION_TYPES.TASK_ASSIGNMENT_UPDATED,
                            title: 'Task Assignment Updated',
                            message: `You have been assigned to task: "${finalUpdatedTask.title}"`,
                            icon: 'clipboard-outline',
                            priority: finalUpdatedTask.priority === 'High' ? PRIORITY.HIGH : PRIORITY.MEDIUM,
                            sourceType: 'task',
                            sourceId: id,
                            route: `/(tabs)?tab=index`,
                            createdBy: req.user.uid,
                            createdByName: req.user.name || 'User',
                            recipientIds: staffIds,
                        }).catch(() => {});
                    }
                }

                // 2. Notify Admins if task is Complete (awaiting approval)
                if (finalUpdatedTask.status === 'Complete' && currentTask.status !== 'Complete' && !isTemplate) {
                    createNotification({
                        type: NOTIFICATION_TYPES.TASK_COMPLETED,
                        title: 'Task Completed',
                        message: `Task "${finalUpdatedTask.title}" from ${finalUpdatedTask.branchName} is marked as complete.`,
                        icon: 'checkmark-circle-outline',
                        priority: PRIORITY.MEDIUM,
                        recipientRole: [...ADMIN_ROLES, 'manager'],
                        sourceType: 'task',
                        sourceId: id,
                        route: `/(tabs)?tab=index`,
                        createdBy: req.user.uid,
                        createdByName: req.user.name || 'User',
                        branch: finalUpdatedTask.branch || finalUpdatedTask.branchName || null,
                        branchId: finalUpdatedTask.branchId || null,
                    }).catch(() => {});
                }

                // 3. Notify Staff/Manager if task is Approved or Rejected
                if ((finalUpdatedTask.status === 'Approved' || updateData.status === 'Rejected') && !isTemplate) {
                    const staffIds = (finalUpdatedTask.assignments || []).map(a => a.staffId).filter(Boolean);
                    createBulkNotification({
                        type: NOTIFICATION_TYPES.TASK_STATUS_CHANGED,
                        title: `Task ${finalUpdatedTask.status}`,
                        message: `Task "${finalUpdatedTask.title}" has been ${finalUpdatedTask.status.toLowerCase()}`,
                        icon: finalUpdatedTask.status === 'Approved' ? 'checkmark-circle-outline' : 'close-circle-outline',
                        priority: finalUpdatedTask.status === 'Approved' ? PRIORITY.MEDIUM : PRIORITY.HIGH,
                        sourceType: 'task',
                        sourceId: id,
                        route: `/(tabs)?tab=index`,
                        createdBy: req.user.uid,
                        createdByName: req.user.name || 'User',
                        recipientIds: staffIds,
                        branch: finalUpdatedTask.branch || finalUpdatedTask.branchName || null,
                        branchId: finalUpdatedTask.branchId || null,
                    }).catch(() => {});
                }
            }
        });

        if (shouldGenerateToday) {
            try {
                await ensureRecurringTaskInstances(new Date());
            } catch (generationError) {
                console.warn('Recurring task instance generation after assignment failed:', generationError);
            }
        }

        res.json({
            message: 'Task updated successfully.',
            task: finalUpdatedTask
        });
    } catch (error) {
        if (error.message === 'Task not found.') {
            return res.status(404).json({ message: 'Task not found.' });
        }
        if (error.message === 'Access denied.') {
            return res.status(403).json({ message: 'Access denied.' });
        }
        if (error.message === 'Invalid task status.') {
            return res.status(400).json({ message: 'Invalid task status.' });
        }
        if ([
            'Task archived.',
            'Completed tasks cannot be edited.',
            'Invalid staff assignment.',
            'Staff does not belong to the task branch.',
            'Inactive staff cannot be assigned to a task.',
            'Task can only be assigned to an active branch.'
        ].includes(error.message) || error.message.includes('must be') || error.message.includes('require')) {
            return res.status(400).json({ message: error.message });
        }
        console.error('Error updating task:', error);
        res.status(500).json({ message: 'Failed to update task.' });
    }
};

/**
 * DELETE /api/tasks/:id
 * Delete a task
 */
exports.deleteTask = async (req, res) => {
    try {
        const { id } = req.params;
        const userRole = req.user?.role || '';

        // 1. Role Restriction: Only Admin/Sub-Admin can delete
        if (!isAdminRole(userRole)) {
            return res.status(403).json({ message: 'Access Denied: Only administrators can delete tasks.' });
        }

        const taskRef = db.collection('tasks').doc(id);
        const taskDoc = await taskRef.get();

        if (!taskDoc.exists) {
            return res.status(404).json({ message: 'Task not found.' });
        }

        const task = taskDoc.data();

        // 2. State Restriction Removed: Admins can delete any task, including templates and active tasks.
        const isTemplate = task.taskKind === TASK_KIND_TEMPLATE;

        // 3. Soft delete completed history while preserving audit records.
        const archiveData = {
            deleted: true,
            status: 'Archived',
            archivedBy: req.user.uid,
            archivedAt: admin.firestore.FieldValue.serverTimestamp(),
            actionLog: admin.firestore.FieldValue.arrayUnion({
                action: 'DELETE_ARCHIVE',
                userId: req.user.uid,
                userName: req.user.name || req.user.email,
                timestamp: new Date().toISOString()
            })
        };

        await taskRef.update(archiveData);

        res.json({
            message: 'Task deleted successfully.',
            id
        });
    } catch (error) {
        console.error('Error deleting/archiving task:', error);
        res.status(500).json({ message: 'Failed to delete task.' });
    }
};
