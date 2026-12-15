const db = require('../config/db');
const { resolveBranchIdentity } = require('../utils/relationshipUtils');
const { createNotification, NOTIFICATION_TYPES, PRIORITY, ADMIN_ROLES } = require('../utils/notificationHelper');

const resolveMultipleBranches = async (db, branchesInput) => {
    let branches = branchesInput;
    if (!Array.isArray(branches)) {
        if (typeof branches === 'string' && branches) {
            branches = branches.split(',').map(s => s.trim());
        } else {
            branches = ['All Branches'];
        }
    }
    const branchIds = [];
    const resolvedBranches = [];
    for (const bName of branches) {
        if (bName === 'All Branches') {
            branchIds.push('All Branches');
            resolvedBranches.push('All Branches');
        } else {
            const identity = await resolveBranchIdentity(db, { branchName: bName });
            if (identity.branchId) {
                branchIds.push(identity.branchId);
                resolvedBranches.push(identity.branchName);
            } else {
                branchIds.push(bName);
                resolvedBranches.push(bName);
            }
        }
    }
    return {
        branches: resolvedBranches,
        branchIds,
        branch: resolvedBranches.join(', '),
        branchId: branchIds[0] || 'All Branches',
        branchName: resolvedBranches[0] || 'All Branches'
    };
};

// Get All Forms
exports.getForms = async (req, res) => {
    try {
        const { role, branch, branchId, branchName } = req.user;
        const normalizedRole = role ? role.toLowerCase() : '';
        let query = db.collection('forms');

        // If not admin, filter by branch
        // Assuming roles like 'manager' or 'staff' should only see their branch's forms
        if (normalizedRole !== 'admin' && normalizedRole !== 'sub-admin' && normalizedRole !== 'super-admin') {
            const snapshot = await query.get();
            const forms = [];
            const resolvedBranchName = branchName || branch;

            snapshot.forEach(doc => {
                const data = doc.data();
                const formBranches = Array.isArray(data.branches) ? data.branches : (data.branch ? [data.branch] : []);
                const formBranchIds = Array.isArray(data.branchIds) ? data.branchIds : (data.branchId ? [data.branchId] : []);

                const isAllBranches = formBranches.includes('All Branches');
                const isUserBranch = (resolvedBranchName && formBranches.includes(resolvedBranchName)) ||
                                     (branchId && formBranchIds.includes(branchId)) ||
                                     formBranches.length === 0;

                if (isAllBranches || isUserBranch) {
                    forms.push({ id: doc.id, ...data });
                }
            });
            return res.status(200).json(forms);
        }

        const snapshot = await query.get();
        const forms = [];
        snapshot.forEach(doc => {
            forms.push({ id: doc.id, ...doc.data() });
        });
        res.status(200).json(forms);
    } catch (error) {
        console.error('Error fetching forms:', error);
        res.status(500).json({ message: 'Error fetching forms', error: error.message });
    }
};

// Get Form By ID
exports.getFormById = async (req, res) => {
    try {
        const doc = await db.collection('forms').doc(req.params.id).get();
        if (!doc.exists) {
            return res.status(404).json({ message: 'Form not found' });
        }
        res.status(200).json({ id: doc.id, ...doc.data() });
    } catch (error) {
        console.error('Error fetching form details:', error);
        res.status(500).json({ message: 'Error fetching form details', error: error.message });
    }
};

// Create Form
exports.createForm = async (req, res) => {
    try {
        const branchResolution = await resolveMultipleBranches(db, req.body.branches || req.body.branch);
        const formData = {
            ...req.body,
            ...branchResolution,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
        };
        const docRef = await db.collection('forms').add(formData);

        // 🔔 Notify: New Form Published
        createNotification({
            type: NOTIFICATION_TYPES.FORM_PUBLISHED,
            title: 'New Form Available',
            message: `A new ${formData.mustFill ? 'mandatory ' : ''}form "${formData.name}" has been published.`,
            icon: 'document-text-outline',
            priority: formData.mustFill ? PRIORITY.HIGH : PRIORITY.MEDIUM,
            recipientRole: [...ADMIN_ROLES, 'manager'],
            branch: formData.branches.includes('All Branches') ? null : formData.branch,
            branches: formData.branches,
            branchId: formData.branchId || null,
            sourceType: 'form',
            sourceId: docRef.id,
            route: `/(tabs)?tab=forms`, // Forms list tab
            createdBy: req.user?.uid || 'admin',
            createdByName: req.user?.name || 'Admin',
        }).catch(() => {});

        res.status(201).json({ id: docRef.id, ...formData });
    } catch (error) {
        console.error('Error creating form:', error);
        res.status(500).json({ message: 'Error creating form', error: error.message });
    }
};

// Delete Form
exports.deleteForm = async (req, res) => {
    try {
        await db.collection('forms').doc(req.params.id).delete();
        res.status(200).json({ message: 'Form deleted successfully' });
    } catch (error) {
        console.error('Error deleting form:', error);
        res.status(500).json({ message: 'Error deleting form', error: error.message });
    }
};

// Update Form
exports.updateForm = async (req, res) => {
    try {
        const branchResolution = await resolveMultipleBranches(db, req.body.branches || req.body.branch);
        const formData = {
            ...req.body,
            ...branchResolution,
            updatedAt: new Date().toISOString()
        };
        // Remove id from body to avoid storing it twice if it's there
        delete formData.id;

        await db.collection('forms').doc(req.params.id).update(formData);
        res.status(200).json({ id: req.params.id, ...formData });
    } catch (error) {
        console.error('Error updating form:', error);
        res.status(500).json({ message: 'Error updating form', error: error.message });
    }
};

// Submit Form Response
exports.submitFormResponse = async (req, res) => {
    try {
        const { formId, data, formName, timeSlot } = req.body;
        const { id: userId, name: userName, branch } = req.user;
        const branchIdentity = await resolveBranchIdentity(db, {
            branchId: req.user.branchId,
            branchName: req.user.branchName || branch
        });

        if (!formId) {
            return res.status(400).json({ message: 'Validation Failed: Missing formId.' });
        }

        // 1. Fetch Form Schema for Server-Side Validation
        const formDoc = await db.collection('forms').doc(formId).get();
        if (!formDoc.exists) {
            return res.status(404).json({ message: 'Validation Failed: Form schema not found.' });
        }

        const formSchema = formDoc.data();

        // 1b. One-time fill duplicate check
        if (formSchema.mustFill && formSchema.mustFillOptions?.type === 'onetime') {
            const existingSnapshot = await db.collection('form_submissions')
                .where('formId', '==', formId)
                .where('submittedBy', '==', userId || req.user.uid)
                .get();
            if (!existingSnapshot.empty) {
                return res.status(400).json({ message: 'You have already submitted this one-time form.' });
            }
            // Deadline check
            if (formSchema.mustFillOptions.deadline) {
                const now = new Date();
                const deadline = new Date(formSchema.mustFillOptions.deadline);
                if (now > deadline) {
                    return res.status(400).json({ message: 'The deadline for this form has passed.' });
                }
            }
        }

        // 2. Strict Server-Side Data Validation
        for (const field of formSchema.fields) {
            if (field.type === 'label' || field.type === 'button') continue;

            const value = data[field.id];

            // Required Check
            if (field.required) {
                // Checkbox with options (multi-select array)
                if (field.type === 'checkbox' && field.options && field.options.length > 0) {
                    if (!Array.isArray(value) || value.length === 0) {
                        return res.status(400).json({ message: `Validation Failed: Select at least one option for ${field.label}` });
                    }
                }
                // Simple boolean checkbox
                else if (field.type === 'checkbox' && value !== true) {
                    return res.status(400).json({ message: `Validation Failed: You must agree to ${field.label}` });
                }
                // Range always has a default
                else if (field.type === 'range') {
                    // Range defaults to 50, always valid
                }
                else if (value === undefined || value === null || value === '') {
                    return res.status(400).json({ message: `Validation Failed: Missing required field - ${field.label}` });
                }
            }

            // Skip format checks if empty and not required
            if (!value) continue;

            // Email Validation
            if (field.type === 'email') {
                const emailRegex = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*$/;
                if (!emailRegex.test(String(value))) {
                    return res.status(400).json({ message: `Validation Failed: Invalid email format in ${field.label}` });
                }
            }

            // UK Phone Validation
            if (field.type === 'tel' || field.type === 'phone') {
                const cleanPhone = String(value).replace(/[\s\-\(\)]/g, '');
                const isValidUKPhone = /^(?:(?:\+44)|(?:0))\d{9,10}$/.test(cleanPhone) || /^\+?\d{10,15}$/.test(cleanPhone);
                if (!isValidUKPhone) {
                    return res.status(400).json({ message: `Validation Failed: Invalid UK phone number in ${field.label}` });
                }
            }

            // Number Validation
            if (field.type === 'number') {
                if (isNaN(Number(value)) || String(value).trim() === '') {
                    return res.status(400).json({ message: `Validation Failed: ${field.label} must be a number` });
                }
            }

            // URL Validation
            if (field.type === 'url') {
                const urlRegex = /^(https?:\/\/)?([\w-]+\.)+[\w-]+(\/[\w-./?%&=]*)?$/;
                if (!urlRegex.test(String(value))) {
                    return res.status(400).json({ message: `Validation Failed: Invalid URL in ${field.label}` });
                }
            }

            // Color Validation (hex format)
            if (field.type === 'color') {
                const hexRegex = /^#([0-9A-Fa-f]{6}|[0-9A-Fa-f]{3})$/;
                if (!hexRegex.test(String(value))) {
                    return res.status(400).json({ message: `Validation Failed: Invalid color in ${field.label}` });
                }
            }

            // Range Validation (0-100)
            if (field.type === 'range') {
                const num = Number(value);
                if (isNaN(num) || num < 0 || num > 100) {
                    return res.status(400).json({ message: `Validation Failed: Range must be 0-100 in ${field.label}` });
                }
            }

            // Select Validation (must be a valid option)
            if (field.type === 'select' && field.options && field.options.length > 0) {
                if (!field.options.includes(value)) {
                    return res.status(400).json({ message: `Validation Failed: Invalid selection in ${field.label}` });
                }
            }

            // Date Validation (YYYY-MM-DD)
            if (field.type === 'date') {
                const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
                if (!dateRegex.test(String(value))) {
                    return res.status(400).json({ message: `Validation Failed: Invalid date format in ${field.label}` });
                }
            }

            // Time Validation (HH:MM AM/PM)
            if (field.type === 'time') {
                const timeRegex = /^(0[1-9]|1[0-2]):[0-5][0-9] (AM|PM)$/;
                if (!timeRegex.test(String(value))) {
                    return res.status(400).json({ message: `Validation Failed: Invalid time format in ${field.label}` });
                }
            }

            // DateTime Validation (YYYY-MM-DD | HH:MM AM/PM)
            if (field.type === 'datetime') {
                const dateTimeRegex = /^\d{4}-\d{2}-\d{2} \| (0[1-9]|1[0-2]):[0-5][0-9] (AM|PM)$/;
                if (!dateTimeRegex.test(String(value))) {
                    return res.status(400).json({ message: `Validation Failed: Invalid date & time format in ${field.label}` });
                }
            }
        }

        // 3. Sanitize data payload for Firestore
        const cleanData = {};
        if (data && typeof data === 'object') {
            Object.keys(data).forEach(key => {
                if (data[key] !== undefined) {
                    cleanData[key] = data[key];
                }
            });
        }

        const submissionData = {
            formId: formId || 'unknown-form',
            formName: formName || formSchema.name || 'Unknown Form',
            data: cleanData,
            submittedBy: userId || req.user.uid || 'unknown-user',
            submittedByName: userName || req.user.email || 'Unknown User',
            branch: branchIdentity.branch || branch || 'N/A',
            branchId: branchIdentity.branchId,
            branchName: branchIdentity.branchName,
            timeSlot: timeSlot || null,
            createdAt: new Date().toISOString()
        };

        const docRef = await db.collection('form_submissions').add(submissionData);

        // 🔔 Notify: Form Response Submitted
        createNotification({
            type: NOTIFICATION_TYPES.FORM_RESPONSE_SUBMITTED,
            title: 'New Form Submission',
            message: `${userName || 'Staff'} submitted response for "${submissionData.formName}" from ${submissionData.branchName}`,
            icon: 'document-text-outline',
            priority: PRIORITY.LOW,
            recipientRole: [...ADMIN_ROLES, 'manager'],
            branch: submissionData.branch,
            branchId: submissionData.branchId || null,
            sourceType: 'form_submission',
            sourceId: docRef.id,
            route: '/admin/forms-submissions',
            createdBy: userId || req.user.uid,
            createdByName: userName || 'Staff',
        }).catch(() => {});

        res.status(201).json({ id: docRef.id, ...submissionData });
    } catch (error) {
        console.error('CRITICAL ERROR SUBMITTING FORM:', error);
        res.status(500).json({
            message: 'Error submitting form response',
            error: error.message,
            details: error.stack
        });
    }
};

// Get Pending Must-Fill Forms for current user
exports.getPendingMustFillForms = async (req, res) => {
    try {
        const uid = req.user.id || req.user.uid;
        const userBranch = req.user.branch;
        const role = req.user.role ? req.user.role.toLowerCase() : '';

        // Admin/Sub-Admin/Super-Admin are exempt from all must-fill forms
        if (role === 'admin' || role === 'sub-admin' || role === 'super-admin') {
            return res.status(200).json([]);
        }

        // 1. Fetch all must-fill forms
        const formsSnapshot = await db.collection('forms').where('mustFill', '==', true).get();
        if (formsSnapshot.empty) {
            return res.status(200).json([]);
        }

        // 2. Filter by branch (same logic as getForms)
        let mustFillForms = [];
        formsSnapshot.forEach(doc => {
            const form = { id: doc.id, ...doc.data() };
            if (role === 'admin' || role === 'sub-admin' || role === 'super-admin') {
                mustFillForms.push(form);
            } else {
                const formBranches = Array.isArray(form.branches) ? form.branches : (form.branch ? [form.branch] : []);
                const formBranchIds = Array.isArray(form.branchIds) ? form.branchIds : (form.branchId ? [form.branchId] : []);

                const isAllBranches = formBranches.includes('All Branches');
                const isUserBranch = (userBranch && formBranches.includes(userBranch)) ||
                                     (req.user.branchId && formBranchIds.includes(req.user.branchId)) ||
                                     formBranches.length === 0;

                if (isAllBranches || isUserBranch) {
                    mustFillForms.push(form);
                }
            }
        });

        if (mustFillForms.length === 0) {
            return res.status(200).json([]);
        }

        // 3. Fetch user's submissions
        const submissionsSnapshot = await db.collection('form_submissions')
            .where('submittedBy', '==', uid)
            .get();

        const submissions = [];
        submissionsSnapshot.forEach(doc => submissions.push(doc.data()));

        // 4. Get today's date in UK timezone
        const ukDate = new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/London' }); // YYYY-MM-DD

        // 5. Determine pending forms
        const pendingForms = [];

        for (const form of mustFillForms) {
            const opts = form.mustFillOptions || {};

            if (opts.type === 'timer') {
                // Timer: check which time slots haven't been filled today
                const timeSlots = opts.timeSlots || [];
                const todaySubmissions = submissions.filter(s =>
                    s.formId === form.id && s.createdAt && s.createdAt.startsWith(ukDate)
                );
                const filledSlots = todaySubmissions.map(s => s.timeSlot).filter(Boolean);
                const unfilledSlots = timeSlots.filter(slot => !filledSlots.includes(slot));

                if (unfilledSlots.length > 0) {
                    pendingForms.push({ ...form, pendingTimeSlots: unfilledSlots });
                }
            } else if (opts.type === 'login') {
                // Login: check if filled today
                const filledToday = submissions.some(s =>
                    s.formId === form.id && s.createdAt && s.createdAt.startsWith(ukDate)
                );
                if (!filledToday) {
                    pendingForms.push(form);
                }
            } else if (opts.type === 'onetime') {
                // One-time: check if ever filled + deadline
                const everFilled = submissions.some(s => s.formId === form.id);
                if (!everFilled) {
                    // Check if deadline hasn't passed
                    if (opts.deadline) {
                        const deadline = new Date(opts.deadline);
                        if (new Date() <= deadline) {
                            pendingForms.push(form);
                        }
                    } else {
                        pendingForms.push(form);
                    }
                }
            }
        }

        res.status(200).json(pendingForms);
    } catch (error) {
        console.error('Error fetching pending must-fill forms:', error);
        res.status(500).json({ message: 'Error fetching pending forms', error: error.message });
    }
};

// Get Form Submissions
exports.getFormSubmissions = async (req, res) => {
    try {
        const { role, branch: userBranch } = req.user;
        const normalizedRole = role ? role.toLowerCase() : '';
        const { formId, branch: queryBranch, startDate, endDate } = req.query;

        // Security: Only admins and managers can view submissions
        const isAdmin = normalizedRole === 'admin' || normalizedRole === 'sub-admin' || normalizedRole === 'super-admin';
        const isManager = normalizedRole === 'manager';

        if (!isAdmin && !isManager) {
            return res.status(403).json({
                message: 'Access Denied: Insufficient permissions to view submissions.',
                userRole: role // Include for debugging 403s
            });
        }

        let query = db.collection('form_submissions');

        // Filter by formId if provided
        if (formId) {
            query = query.where('formId', '==', formId);
        }

        // Role-based branch filtering
        if (isManager) {
            // Managers MUST only see their branch
            if (!userBranch) {
                return res.status(400).json({ message: 'Manager has no assigned branch.' });
            }
            if (req.user.branchId) {
                query = query.where('branchId', '==', req.user.branchId);
            } else {
                query = query.where('branch', '==', userBranch);
            }
        } else if (isAdmin && queryBranch && queryBranch !== 'All Branches') {
            // Admins CAN filter by branch if they want to
            const branchIdentity = await resolveBranchIdentity(db, { branchName: queryBranch });
            if (branchIdentity.branchId) {
                query = query.where('branchId', '==', branchIdentity.branchId);
            } else {
                query = query.where('branch', '==', queryBranch);
            }
        }

        // We avoid .orderBy('createdAt', 'desc') to prevent "Missing Index" errors in Firestore
        // which often cause 500 errors if composite indices aren't pre-configured.
        const snapshot = await query.get();
        const submissions = [];
        snapshot.forEach(doc => {
            submissions.push({ id: doc.id, ...doc.data() });
        });

        // Sort in-memory instead
        let filteredSubmissions = submissions;

        if (startDate) {
            const start = new Date(startDate).getTime();
            filteredSubmissions = filteredSubmissions.filter(s => new Date(s.createdAt).getTime() >= start);
        }

        if (endDate) {
            const end = new Date(endDate).getTime();
            filteredSubmissions = filteredSubmissions.filter(s => new Date(s.createdAt).getTime() <= end);
        }

        filteredSubmissions.sort((a, b) => {
            const dateA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
            const dateB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
            return dateB - dateA;
        });

        res.status(200).json(filteredSubmissions);
    } catch (error) {
        console.error('Error fetching submissions:', error);
        res.status(500).json({ message: 'Error fetching submissions', error: error.message });
    }
};
