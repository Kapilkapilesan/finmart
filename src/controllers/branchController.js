const admin = require('../config/firebase');
const db = require('../config/db');
const { v4: uuidv4 } = require('uuid');
const { uploadImageToStorage } = require('../utils/storageUtils');
const { getCollectionByBranchCompatibility, normalizePhone, getPhoneSearchVariations } = require('../utils/relationshipUtils');

const getStaffDisplayName = (staffData = {}) => {
    const firstLast = `${staffData.firstName || ''} ${staffData.lastName || ''}`.trim();
    return firstLast || staffData.displayName || staffData.name || null;
};


const syncBranchManagerAssignment = async ({
    batch,
    branchId,
    branchName,
    oldManagerId,
    newManagerId,
    managerName,
    syncNotes = []
}) => {
    // 1. Unassign old manager from this branch in users collection
    if (oldManagerId && oldManagerId !== newManagerId) {
        batch.update(db.collection('users').doc(oldManagerId), {
            branch: null,
            branchId: null,
            branchName: null,
            updatedAt: admin.firestore.FieldValue.serverTimestamp()
        });
        syncNotes.push("Old manager unassigned");
    }

    // 2. Clean up any "phantom" managers for this branch in users collection
    // This ensures only the new manager is assigned, even if previous bugs caused multiple managers
    const otherManagersSnapshot = await db.collection('users')
        .where('branchId', '==', branchId)
        .where('role', '==', 'manager')
        .get();

    otherManagersSnapshot.docs.forEach(doc => {
        if (doc.id !== newManagerId && doc.id !== oldManagerId) {
            batch.update(doc.ref, {
                branch: null,
                branchId: null,
                branchName: null,
                updatedAt: admin.firestore.FieldValue.serverTimestamp()
            });
            syncNotes.push(`Phantom manager ${doc.id} unassigned`);
        }
    });

    if (!newManagerId) return syncNotes;

    // 3. Remove new manager from any other branches they managed previously
    const previousBranches = await db.collection('branches')
        .where('managerId', '==', newManagerId)
        .get();

    previousBranches.docs.forEach((doc) => {
        if (doc.id !== branchId) {
            batch.update(doc.ref, {
                managerId: null,
                manager: null,
                managerName: null, // Unified field
                updatedAt: admin.firestore.FieldValue.serverTimestamp()
            });
            syncNotes.push(`Manager removed from ${doc.data().name}`);
        }
    });

    // 4. Assign new manager to this branch in users collection
    batch.update(db.collection('users').doc(newManagerId), {
        branch: branchName,
        branchId,
        branchName,
        updatedAt: admin.firestore.FieldValue.serverTimestamp()
    });
    syncNotes.push(`Manager ${managerName} assigned`);

    return syncNotes;
};

/**
 * GET /api/branches
 * Fetch all branches
 */
exports.getAllBranches = async (req, res) => {
    try {
        let { page = 1, limit = 15 } = req.query;

        page = parseInt(page);
        limit = parseInt(limit);
        const offset = (page - 1) * limit;

        const branchesRef = db.collection('branches');

        // Get total count
        let totalCount = 0;
        try {
            const totalSnapshot = await branchesRef.count().get();
            totalCount = totalSnapshot.data().count;
        } catch (countErr) {
            console.warn('⚠️ count() failed for branches:', countErr.message);
            const allDocs = await branchesRef.get();
            totalCount = allDocs.size;
        }

        // Fetch paginated data
        let snapshot;
        try {
            snapshot = await branchesRef.orderBy('createdAt', 'desc').offset(offset).limit(limit).get();
        } catch (sortErr) {
            console.warn('⚠️ orderBy failed for branches:', sortErr.message);
            snapshot = await branchesRef.offset(offset).limit(limit).get();
        }

        const branches = snapshot.docs.map(doc => ({
            id: doc.id,
            ...doc.data()
        }));

        res.json({
            data: branches,
            total: totalCount,
            page,
            limit,
            hasMore: offset + branches.length < totalCount
        });
    } catch (error) {
        console.error('Error fetching branches:', error);
        res.status(500).json({
            message: 'Failed to fetch branches: ' + error.message,
            error: error.toString(),
            stack: error.stack
        });
    }
};

/**
 * POST /api/branches
 * Create a new branch
 */
exports.createBranch = async (req, res) => {
    const branchData = req.body;
    const file = req.file;

    const requiredFields = [
        'branchName', 'address', 'phone', 'status', 'openingHours'
    ];

    for (const field of requiredFields) {
        if (!branchData[field]) {
            return res.status(400).json({ message: `${field} is required.` });
        }
    }

    try {
        const trimmedName = branchData.branchName.trim();
        const lowerName = trimmedName.toLowerCase();

        // 1. Check if branch name already exists (Case-Insensitive)
        const allBranches = await db.collection('branches').get();
        const isDuplicate = allBranches.docs.some(doc =>
            doc.data().name?.toLowerCase() === lowerName
        );

        if (isDuplicate) {
            return res.status(400).json({ message: `A branch with the name "${branchData.branchName}" already exists.` });
        }

        // 1.5. Check if phone number already exists in branches or staff
        const normalizedPhone = branchData.phone ? normalizePhone(branchData.phone) : null;
        if (normalizedPhone) {
            const searchCandidates = getPhoneSearchVariations(branchData.phone);
            const [branchPhoneExists, staffMobileExists, staffPhoneFieldExists] = await Promise.all([
                db.collection('branches').where('phone', 'in', searchCandidates).get(),
                db.collection('users').where('mobile', 'in', searchCandidates).get(),
                db.collection('users').where('phone', 'in', searchCandidates).get()
            ]);

            if (!branchPhoneExists.empty) {
                return res.status(400).json({ message: 'Another branch is already using this phone number.' });
            }
            if (!staffMobileExists.empty || !staffPhoneFieldExists.empty) {
                return res.status(400).json({ message: 'This phone number is already in use by a staff member/manager.' });
            }
        }

        // 1.6. Verify assigned manager is active
        if (branchData.managerId) {
            const managerDoc = await db.collection('users').doc(branchData.managerId).get();
            if (!managerDoc.exists) {
                return res.status(400).json({ message: 'The selected manager does not exist.' });
            }
            const managerStatus = (managerDoc.data().staffStatus || managerDoc.data().status || '').toLowerCase();
            if (managerStatus === 'inactive') {
                return res.status(400).json({ message: 'Inactive staff/manager cannot be assigned to a branch.' });
            }
        }

        // 2. Upload image to Firebase Storage if provided
        let imageUrl = null;
        if (file) {
            try {
                imageUrl = await uploadImageToStorage(file, 'branches');
            } catch (err) {
                console.warn('Firebase Storage error (skipping image):', err.message);
            }
        }

        // 3. Fetch Manager Name for display purposes
        let managerName = null;
        if (branchData.managerId) {
            const managerDoc = await db.collection('users').doc(branchData.managerId).get();
            if (managerDoc.exists) {
                managerName = getStaffDisplayName(managerDoc.data());
            }
        }

        // 4. Check if this is the first branch (main branch)
        const existingBranches = await db.collection('branches').limit(1).get();
        const isMainBranch = existingBranches.empty;

        // 5. Create Firestore Branch Record
        const finalBranchData = {
            ...branchData,
            name: trimmedName,
            phone: normalizedPhone,
            manager: managerName,
            managerName: managerName, // Added for dashboard compatibility
            imageUrl: imageUrl,
            isMainBranch: isMainBranch,
            createdAt: admin.firestore.FieldValue.serverTimestamp(),
            updatedAt: admin.firestore.FieldValue.serverTimestamp(),
            ...(imageUrl && { imageUpdatedAt: admin.firestore.FieldValue.serverTimestamp() })
        };

        const docRef = await db.collection('branches').add(finalBranchData);

        // 6. Sync manager reference
        if (branchData.managerId) {
            const batch = db.batch();
            await syncBranchManagerAssignment({
                batch,
                branchId: docRef.id,
                branchName: finalBranchData.name,
                oldManagerId: null,
                newManagerId: branchData.managerId,
                managerName
            });
            await batch.commit();
        }

        res.status(201).json({
            message: 'Branch created successfully.',
            branch: { id: docRef.id, ...finalBranchData }
        });

    } catch (error) {
        console.error('Error creating branch:', error);
        res.status(500).json({ message: 'Failed to create branch.' });
    }
};

/**
 * GET /api/branches/:id
 */
exports.getBranchById = async (req, res) => {
    try {
        const doc = await db.collection('branches').doc(req.params.id).get();
        if (!doc.exists) {
            return res.status(404).json({ message: 'Branch not found.' });
        }
        res.json({ id: doc.id, ...doc.data() });
    } catch (error) {
        res.status(500).json({ message: 'Failed to fetch branch details.' });
    }
};

/**
 * PUT /api/branches/:id
 */
exports.updateBranch = async (req, res) => {
    const { id } = req.params;
    const updateData = req.body;
    const file = req.file;

    try {
        const branchRef = db.collection('branches').doc(id);
        const branchDoc = await branchRef.get();

        if (!branchDoc.exists) {
            return res.status(404).json({ message: 'Branch not found.' });
        }

        // 1. Check for duplicate name if name is changing
        const newBranchName = (updateData.branchName || branchDoc.data().name).trim();
        const lowerNewName = newBranchName.toLowerCase();

        if (updateData.branchName && updateData.branchName.trim() !== branchDoc.data().name) {
            const allBranches = await db.collection('branches').get();
            const isDuplicate = allBranches.docs.some(doc =>
                doc.id !== id && doc.data().name?.toLowerCase() === lowerNewName
            );

            if (isDuplicate) {
                return res.status(400).json({ message: `Another branch with the name "${updateData.branchName}" already exists.` });
            }
        }

        // 1.5. Check for duplicate phone if phone is changing
        const normalizedPhone = updateData.phone ? normalizePhone(updateData.phone) : null;
        if (normalizedPhone && normalizedPhone !== branchDoc.data().phone) {
            const searchCandidates = getPhoneSearchVariations(updateData.phone);
            const [branchPhoneExists, staffMobileExists, staffPhoneFieldExists] = await Promise.all([
                db.collection('branches').where('phone', 'in', searchCandidates).get(),
                db.collection('users').where('mobile', 'in', searchCandidates).get(),
                db.collection('users').where('phone', 'in', searchCandidates).get()
            ]);

            // Exclude current branch from branch phone check
            const isBranchDuplicate = branchPhoneExists.docs.some(d => d.id !== id);

            if (isBranchDuplicate) {
                return res.status(400).json({ message: 'Another branch is already using this phone number.' });
            }
            if (!staffMobileExists.empty || !staffPhoneFieldExists.empty) {
                return res.status(400).json({ message: 'This phone number is already in use by a staff member/manager.' });
            }
        }

        // 1.6. Verify assigned manager is active (if changing manager)
        if (updateData.managerId && updateData.managerId !== branchDoc.data().managerId) {
            const managerDoc = await db.collection('users').doc(updateData.managerId).get();
            if (!managerDoc.exists) {
                return res.status(400).json({ message: 'The selected manager does not exist.' });
            }
            const managerStatus = (managerDoc.data().staffStatus || managerDoc.data().status || '').toLowerCase();
            if (managerStatus === 'inactive') {
                return res.status(400).json({ message: 'Inactive staff/manager cannot be assigned to a branch.' });
            }
        }

        // 2. Image Update
        let imageUrl = branchDoc.data().imageUrl || branchDoc.data().image || null;
        let imageUploadedNewly = false;
        if (file) {
            try {
                imageUrl = await uploadImageToStorage(file, 'branches');
                imageUploadedNewly = true;
            } catch (err) {
                console.warn('Firebase Storage error in update (skipping):', err.message);
            }
        }

        // Sanitize update data (remove undefined)
        Object.keys(updateData).forEach(key => {
            if (updateData[key] === undefined) {
                delete updateData[key];
            }
        });

        // 3. Manager Name update if managerId changed
        const oldManagerId = branchDoc.data().managerId;
        let managerName = branchDoc.data().manager;
        const managerChanged = updateData.managerId !== undefined && updateData.managerId !== oldManagerId;

        if (managerChanged) {
            if (updateData.managerId) {
                const managerDoc = await db.collection('users').doc(updateData.managerId).get();
                if (managerDoc.exists) {
                    managerName = getStaffDisplayName(managerDoc.data());
                }
            } else {
                managerName = null;
            }
        }

        const finalUpdate = {
            ...updateData,
            name: newBranchName,
            phone: normalizedPhone || branchDoc.data().phone,
            manager: managerName,
            managerName: managerName, // Added for dashboard compatibility
            imageUrl: imageUrl,
            updatedAt: admin.firestore.FieldValue.serverTimestamp(),
            ...(imageUploadedNewly && { imageUpdatedAt: admin.firestore.FieldValue.serverTimestamp() })
        };

        await branchRef.update(finalUpdate);

        // Sync manager references
        if (managerChanged) {
            const batch = db.batch();
            const syncNotes = [];

            await syncBranchManagerAssignment({
                batch,
                branchId: id,
                branchName: newBranchName,
                oldManagerId,
                newManagerId: updateData.managerId || null,
                managerName,
                syncNotes
            });

            await batch.commit();

            const finalMsg = syncNotes.length > 0
                ? `Branch updated. (${syncNotes.join(', ')})`
                : 'Branch updated successfully.';

            return res.json({ message: finalMsg, id });
        }

        res.json({ message: 'Branch updated successfully.', id });

    } catch (error) {
        console.error('Error updating branch:', error);
        res.status(500).json({
            message: 'Failed to update branch.',
            error: error.message
        });
    }
};

/**
 * DELETE /api/branches/:id
 * Deletes a branch and reassigns all its staff & tasks to the main (oldest) branch.
 * The main branch itself cannot be deleted.
 */
exports.deleteBranch = async (req, res) => {
    try {
        const branchId = req.params.id;
        const branchRef = db.collection('branches').doc(branchId);
        const branchDoc = await branchRef.get();

        if (!branchDoc.exists) {
            return res.status(404).json({ message: 'Branch not found.' });
        }

        const deletedBranch = branchDoc.data();

        // 1. Determine the main branch (isMainBranch flag or oldest by createdAt)
        let mainBranchSnapshot = await db.collection('branches')
            .where('isMainBranch', '==', true)
            .limit(1)
            .get();

        // Fallback: if no branch is flagged, use the oldest one
        if (mainBranchSnapshot.empty) {
            mainBranchSnapshot = await db.collection('branches')
                .orderBy('createdAt', 'asc')
                .limit(1)
                .get();
        }

        if (mainBranchSnapshot.empty) {
            return res.status(400).json({ message: 'Cannot delete the only branch in the system.' });
        }

        const mainBranchDoc = mainBranchSnapshot.docs[0];

        // 2. Prevent deletion of the main branch
        if (mainBranchDoc.id === branchId) {
            return res.status(403).json({
                message: 'Cannot delete the main branch. This is the default fallback branch for all staff.'
            });
        }

        const mainBranchData = mainBranchDoc.data();
        const mainBranchName = mainBranchData.name;
        const mainBranchId = mainBranchDoc.id;

        // 3. Find staff/tasks assigned to this branch by canonical ID and legacy name.
        const deletedBranchName = deletedBranch.name || deletedBranch.branchName;
        const staff = await getCollectionByBranchCompatibility(db, 'users', {
            branchId,
            branchName: deletedBranchName
        });
        const tasks = await getCollectionByBranchCompatibility(db, 'tasks', {
            branchId,
            branchName: deletedBranchName
        });

        // 4. Batch reassign staff + tasks, then delete the branch
        const batch = db.batch();

        staff.forEach(staffDoc => {
            batch.update(db.collection('users').doc(staffDoc.id), {
                branch: mainBranchName,
                branchId: mainBranchId,
                branchName: mainBranchName,
                updatedAt: admin.firestore.FieldValue.serverTimestamp()
            });
        });

        tasks.forEach(task => {
            batch.update(db.collection('tasks').doc(task.id), {
                branch: mainBranchName,
                branchId: mainBranchId,
                branchName: mainBranchName,
                updatedAt: admin.firestore.FieldValue.serverTimestamp()
            });
        });

        batch.delete(branchRef);

        await batch.commit();

        console.log(`🏢 Branch "${deletedBranchName}" deleted. ${staff.length} staff and ${tasks.length} tasks reassigned to "${mainBranchName}".`);

        res.json({
            message: 'Branch deleted successfully.',
            reassigned: {
                staff: staff.length,
                tasks: tasks.length,
                toMainBranch: mainBranchName
            }
        });
    } catch (error) {
        console.error('Error deleting branch:', error);
        res.status(500).json({ message: 'Failed to delete branch.' });
    }
};
