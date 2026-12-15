const admin = require('../config/firebase');
const db = require('../config/db');
const storage = admin.storage().bucket();
const { normalizePhone, getPhoneSearchVariations } = require('../utils/relationshipUtils');
const { v4: uuidv4 } = require('uuid');
const { uploadImageToStorage } = require('../utils/storageUtils');
const { resolveBranchIdentity } = require('../utils/relationshipUtils');
const { createNotification, NOTIFICATION_TYPES, PRIORITY, ADMIN_ROLES } = require('../utils/notificationHelper');

/**
 * GET /api/staff
 * Fetch staff members (Optional filter by role)
 */
exports.getAllStaff = async (req, res) => {
    try {
        const { role } = req.query;
        let { branch, page = 1, limit = 15 } = req.query;

        page = parseInt(page);
        limit = parseInt(limit);
        const offset = (page - 1) * limit;

        // Restrict non-admin users to their own branch
        const requesterRole = (req.user?.role || '').toLowerCase();
        const isAdmin = requesterRole === 'admin' || requesterRole === 'super-admin' || requesterRole === 'sub-admin';

        if (!isAdmin) {
            branch = req.user.branch || req.user.branchName;
            if (!branch) {
                return res.json({
                    data: [],
                    total: 0,
                    page,
                    limit,
                    hasMore: false
                });
            }
        }

        let query = db.collection('users');

        if (role) {
            // Support both uppercase and lowercase from the client
            const rolesToMatch = [role, role.toLowerCase(), role.charAt(0).toUpperCase() + role.slice(1).toLowerCase()];
            query = query.where('role', 'in', [...new Set(rolesToMatch)]);
        } else {
            // Exclude 'admin' and 'super-admin' from general staff listing
            const staffRoles = ['Sub-Admin', 'Manager', 'Staff', 'manager', 'staff', 'sub-admin'];
            query = query.where('role', 'in', staffRoles);
        }

        if (branch && branch !== 'All') {
            query = query.where('branch', '==', branch);
        }

        // Filter by staffStatus (Active/Inactive)
        const { staffStatus } = req.query;
        if (staffStatus && staffStatus !== 'All') {
            query = query.where('staffStatus', '==', staffStatus);
        }

        // Get total count for pagination metadata
        let totalCount = 0;
        try {
            const totalSnapshot = await query.count().get();
            totalCount = totalSnapshot.data().count;
        } catch (countErr) {
            console.warn('⚠️ count() failed, falling back to manual count:', countErr.message);
            const allDocs = await query.get();
            totalCount = allDocs.size;
        }

        // Fetch paginated data
        let snapshot;
        try {
            snapshot = await query.orderBy('createdAt', 'desc').offset(offset).limit(limit).get();
        } catch (sortErr) {
            console.warn('⚠️ orderBy failed (likely missing index), falling back to unsorted:', sortErr.message);
            snapshot = await query.offset(offset).limit(limit).get();
        }

        const staff = snapshot.docs.map(doc => ({
            id: doc.id,
            ...doc.data()
        }));

        res.json({
            data: staff,
            total: totalCount,
            page,
            limit,
            hasMore: offset + staff.length < totalCount
        });
    } catch (error) {
        console.error('Error fetching staff:', error);
        res.status(500).json({
            message: 'Failed to fetch staff directory: ' + error.message,
            error: error.toString(),
            stack: error.stack
        });
    }
};

/**
 * POST /api/staff
 * Create a new staff member
 */
exports.createStaff = async (req, res) => {
    const staffData = req.body;
    const file = req.file;

    // Basic validation
    const requiredFields = [
        'firstName', 'lastName', 'email', 'mobile',
        'employType', 'status', 'dob'
    ];

    for (const field of requiredFields) {
        if (!staffData[field]) {
            return res.status(400).json({ message: `${field} is required.` });
        }
    }

    // Role check: Sub-admins cannot create other sub-admins
    const requesterRole = (req.user.role || '').toLowerCase();
    const targetRole = (staffData.role || '').toLowerCase();
    if (requesterRole === 'sub-admin' && targetRole === 'sub-admin') {
        return res.status(403).json({ message: 'Unauthorized. Sub-Admins cannot create other Sub-Admins.' });
    }

    try {
        // 1. Check if user already exists (Email & ID Number)
        const emailExists = await db.collection('users').where('email', '==', staffData.email).get();
        if (!emailExists.empty) {
            return res.status(400).json({ message: 'A staff member with this email already exists.' });
        }

        if (staffData.idNumber) {
            const normalizedId = staffData.idNumber.toString().trim().toUpperCase();
            
            if (normalizedId.length < 6) {
                return res.status(400).json({ message: 'ID/Passport number must be greater than 5 characters.' });
            }

            const idExists = await db.collection('users')
                .where('idNumber', '==', normalizedId)
                .get();

            if (!idExists.empty) {
                return res.status(400).json({ message: `A staff member with the ID number "${normalizedId}" already exists.` });
            }

            // Also check nicNumber alias just in case of legacy data
            const nicExists = await db.collection('users')
                .where('nicNumber', '==', normalizedId)
                .get();
            if (!nicExists.empty) {
                return res.status(400).json({ message: `A staff member with the ID number "${normalizedId}" already exists (as nicNumber).` });
            }

            // Ensure we save the normalized version
            staffData.idNumber = normalizedId;
        }

        // 1.5. Check if phone number already exists
        const mobile = staffData.mobile || '';
        const phone = staffData.phone || '';
        if (mobile || phone) {
            const mobileCandidates = mobile ? getPhoneSearchVariations(mobile) : [];
            const phoneCandidates = phone ? getPhoneSearchVariations(phone) : [];
            const allCandidates = [...new Set([...mobileCandidates, ...phoneCandidates])];

            if (allCandidates.length > 0) {
                const [staffMobileExists, staffPhoneFieldExists] = await Promise.all([
                    db.collection('users').where('mobile', 'in', allCandidates).get(),
                    db.collection('users').where('phone', 'in', allCandidates).get()
                ]);

                if (!staffMobileExists.empty || !staffPhoneFieldExists.empty) {
                    return res.status(400).json({ message: 'This phone/mobile number is already in use by another staff member.' });
                }
            }
        }

        // 2. Upload image to Firebase Storage if provided
        let imageUrl = null;
        if (file) {
            try {
                imageUrl = await uploadImageToStorage(file, 'staff');
            } catch (err) {
                console.error('❌ Storage Error:', err.message);
            }
        }

        // 3. Create Firebase Auth User
        const password = staffData.password || staffData.idNumber || 'Staff@123';
        const authDetails = {
            email: staffData.email,
            password: password,
            displayName: `${staffData.firstName} ${staffData.lastName}`
        };

        if (imageUrl) {
            authDetails.photoURL = imageUrl;
        }

        const authUser = await admin.auth().createUser(authDetails);

        // 4. Resolve Branch
        const branchIdentity = await resolveBranchIdentity(db, {
            branchId: staffData.branchId,
            branchName: staffData.branchName || staffData.branch
        });

        const finalStaffData = {
            uid: authUser.uid,
            ...staffData,
            age: staffData.age || null,
            mobile: normalizePhone(staffData.mobile) || staffData.mobile || '',
            phone: normalizePhone(staffData.phone) || staffData.phone || '',
            staffStatus: staffData.staffStatus || 'Active',
            imageUrl: imageUrl,
            branch: branchIdentity.branch,
            branchId: branchIdentity.branchId,
            branchName: branchIdentity.branchName,
            role: staffData.role,
            createdAt: admin.firestore.FieldValue.serverTimestamp(),
            updatedAt: admin.firestore.FieldValue.serverTimestamp(),
            ...(imageUrl && { imageUpdatedAt: admin.firestore.FieldValue.serverTimestamp() })
        };

        delete finalStaffData.password;

        Object.keys(finalStaffData).forEach(key => {
            if (finalStaffData[key] === undefined) {
                delete finalStaffData[key];
            }
        });

        try {
            const role = staffData.role || 'Staff';
            const userRole = role.toLowerCase();

            await Promise.all([
                admin.auth().setCustomUserClaims(authUser.uid, { role: userRole }),
                db.collection('users').doc(authUser.uid).set(finalStaffData)
            ]);

            // Sync with branch if this is a manager
            if (userRole === 'manager' && branchIdentity.branchId) {
                const branchRef = db.collection('branches').doc(branchIdentity.branchId);
                const bDoc = await branchRef.get();
                if (bDoc.exists) {
                    const oldManagerId = bDoc.data().managerId;
                    const batch = db.batch();
                    batch.update(branchRef, {
                        managerId: authUser.uid,
                        manager: `${staffData.firstName} ${staffData.lastName}`,
                        updatedAt: admin.firestore.FieldValue.serverTimestamp()
                    });
                    if (oldManagerId && oldManagerId !== authUser.uid) {
                        batch.update(db.collection('users').doc(oldManagerId), {
                            branch: null,
                            branchId: null,
                            branchName: null,
                            updatedAt: admin.firestore.FieldValue.serverTimestamp()
                        });
                    }
                    await batch.commit();
                }
            }

            // 🔔 Notify: New Staff Member Added
            createNotification({
                type: NOTIFICATION_TYPES.STAFF_CREATED,
                title: 'New Staff Registered',
                message: `${finalStaffData.firstName} ${finalStaffData.lastName} has been registered as ${finalStaffData.role} for ${finalStaffData.branchName || 'All Branches'}.`,
                icon: 'person-add-outline',
                priority: PRIORITY.LOW,
                recipientRole: ADMIN_ROLES,
                sourceType: 'staff',
                sourceId: authUser.uid,
                route: '/admin/staff-directory',
                createdBy: req.user?.uid || 'admin',
                createdByName: req.user?.name || 'Admin',
            }).catch(() => {});

            res.status(201).json({
                message: 'Staff member created successfully.',
                staff: { id: authUser.uid, ...finalStaffData }
            });
        } catch (dbErr) {
            console.error('❌ Firestore Error:', dbErr.message);
            await admin.auth().deleteUser(authUser.uid);
            throw dbErr;
        }

    } catch (error) {
        console.error('🔥 Error in createStaff:', error);
        res.status(500).json({ message: 'Server error: ' + error.message });
    }
};

/**
 * GET /api/staff/:id
 */
exports.getStaffById = async (req, res) => {
    try {
        const staffDoc = await db.collection('users').doc(req.params.id).get();
        if (!staffDoc.exists) {
            return res.status(404).json({ message: 'Staff member not found.' });
        }
        res.json({ id: staffDoc.id, ...staffDoc.data() });
    } catch (error) {
        res.status(500).json({ message: 'Failed to fetch staff member.' });
    }
};

/**
 * PUT /api/staff/:id
 */
exports.updateStaff = async (req, res) => {
    const { id } = req.params;
    const updateData = req.body;
    const file = req.file;

    try {
        const staffRef = db.collection('users').doc(id);
        const staffDoc = await staffRef.get();
        if (!staffDoc.exists) {
            return res.status(404).json({ message: 'Staff member not found.' });
        }

        // Uniqueness Checks
        if (updateData.email && updateData.email !== staffDoc.data().email) {
            const emailExists = await db.collection('users').where('email', '==', updateData.email).get();
            if (!emailExists.empty) {
                return res.status(400).json({ message: 'Another staff member is already using this email.' });
            }
        }

        // Phone uniqueness check
        const newMobile = updateData.mobile;
        const newPhoneField = updateData.phone;
        const oldMobile = staffDoc.data().mobile;
        const oldPhoneField = staffDoc.data().phone;

        if ((newMobile && newMobile !== oldMobile) || (newPhoneField && newPhoneField !== oldPhoneField)) {
            const mobileCandidates = newMobile ? getPhoneSearchVariations(newMobile) : [];
            const phoneCandidates = newPhoneField ? getPhoneSearchVariations(newPhoneField) : [];
            const allCandidates = [...new Set([...mobileCandidates, ...phoneCandidates])];

            if (allCandidates.length > 0) {
                const [staffMobileExists, staffPhoneFieldExists] = await Promise.all([
                    db.collection('users').where('mobile', 'in', allCandidates).get(),
                    db.collection('users').where('phone', 'in', allCandidates).get()
                ]);

                // Exclude current user from results
                const isMobileDuplicate = staffMobileExists.docs.some(d => d.id !== id);
                const isPhoneDuplicate = staffPhoneFieldExists.docs.some(d => d.id !== id);

                if (isMobileDuplicate || isPhoneDuplicate) {
                    return res.status(400).json({ message: 'This phone/mobile number is already in use by another staff member.' });
                }
            }
        }
        if (updateData.idNumber && updateData.idNumber !== staffDoc.data().idNumber) {
            const normalizedId = updateData.idNumber.toString().trim().toUpperCase();
            
            if (normalizedId.length < 6) {
                return res.status(400).json({ message: 'ID/Passport number must be greater than 5 characters.' });
            }

            const idExists = await db.collection('users')
                .where('idNumber', '==', normalizedId)
                .get();

            if (!idExists.empty && idExists.docs[0].id !== id) {
                return res.status(400).json({ message: `Another staff member is already using the ID number "${normalizedId}".` });
            }

            const nicExists = await db.collection('users')
                .where('nicNumber', '==', normalizedId)
                .get();
            if (!nicExists.empty && nicExists.docs[0].id !== id) {
                return res.status(400).json({ message: `Another staff member is already using the ID number "${normalizedId}" (as nicNumber).` });
            }

            updateData.idNumber = normalizedId;
        }

        let imageUrl = staffDoc.data().imageUrl || staffDoc.data().image;
        let imageUploadedNewly = false;
        if (file) {
            try {
                imageUrl = await uploadImageToStorage(file, 'staff');
                imageUploadedNewly = true;
            } catch (err) {
                console.warn('Firebase Storage error:', err.message);
            }
        }

        const finalUpdateData = {
            ...updateData,
            imageUrl: imageUrl,
            updatedAt: admin.firestore.FieldValue.serverTimestamp(),
            ...(imageUploadedNewly && { imageUpdatedAt: admin.firestore.FieldValue.serverTimestamp() })
        };

        // Sync branch
        if (updateData.branch !== undefined && updateData.branch !== staffDoc.data().branch) {
            if (updateData.branch) {
                const branchIdentity = await resolveBranchIdentity(db, {
                    branchId: updateData.branchId,
                    branchName: updateData.branchName || updateData.branch
                });
                finalUpdateData.branch = branchIdentity.branch;
                finalUpdateData.branchId = branchIdentity.branchId;
                finalUpdateData.branchName = branchIdentity.branchName;
            } else {
                finalUpdateData.branch = null;
                finalUpdateData.branchId = null;
                finalUpdateData.branchName = null;
            }
        }

        // Auth Updates
        if (updateData.email && updateData.email !== staffDoc.data().email) {
            await admin.auth().updateUser(id, { email: updateData.email });
        }

        if (updateData.role && updateData.role !== staffDoc.data().role) {
            const userRole = updateData.role.toLowerCase();
            await admin.auth().setCustomUserClaims(id, { role: userRole });

            // If promoted to a Manager or Sub-Admin, explicitly set their password to their NIC/Passport
            if (userRole === 'manager' || userRole === 'sub-admin') {
                const nicPassword = updateData.idNumber || staffDoc.data().idNumber;
                if (nicPassword) await admin.auth().updateUser(id, { password: nicPassword });
            }
        } else if (updateData.idNumber && updateData.idNumber !== staffDoc.data().idNumber) {
            // If ID changed and user is already a Manager/Sub-Admin, sync their password
            const currentRole = (staffDoc.data().role || '').toLowerCase();
            if (currentRole === 'manager' || currentRole === 'sub-admin') {
                await admin.auth().updateUser(id, { password: updateData.idNumber });
            }
        }

        if (updateData.staffStatus && updateData.staffStatus !== (staffDoc.data().staffStatus || 'Active')) {
            await admin.auth().updateUser(id, { disabled: updateData.staffStatus === 'Inactive' });
        }

        delete finalUpdateData.id;
        Object.keys(finalUpdateData).forEach(key => {
            if (finalUpdateData[key] === undefined) delete finalUpdateData[key];
        });

        // Guard: prevent assigning an inactive manager to a branch
        // Note: staffStatus tracks active/inactive; form.status is marital status (Single/Married)
        const staffActiveStatus = (updateData.staffStatus || staffDoc.data().staffStatus || staffDoc.data().status || '').toString().toLowerCase();
        const effectiveRole = (updateData.role || staffDoc.data().role || 'Staff').toLowerCase();
        const isAssigningBranch = updateData.branch && updateData.branch !== 'None' && updateData.branch !== '';

        if (effectiveRole === 'manager' && isAssigningBranch && staffActiveStatus === 'inactive') {
            return res.status(400).json({ message: 'Inactive staff/manager cannot be assigned to a branch.' });
        }

        await staffRef.update(finalUpdateData);

        // Sync Manager/Branch Relationship
        const oldBranchId = staffDoc.data().branchId;
        const oldRole = (staffDoc.data().role || 'Staff').toLowerCase();
        const currentRole = (updateData.role || staffDoc.data().role || 'Staff').toLowerCase();
        const roleChanged = updateData.role !== undefined && currentRole !== oldRole;
        const branchChanged = updateData.branch !== undefined && updateData.branch !== staffDoc.data().branch;

        const batch = db.batch();
        const syncNotes = [];
        let hasBatchUpdates = false;

        if (currentRole === 'manager') {
            const effectiveBranchId = finalUpdateData.branchId || oldBranchId;
            if (effectiveBranchId) {
                const branchRef = db.collection('branches').doc(effectiveBranchId);
                const bDoc = await branchRef.get();
                
                if (bDoc.exists) {
                    const existingManagerId = bDoc.data().managerId;
                    const bData = bDoc.data();

                    // If branch changed, handle old branch cleanup
                    if (branchChanged && oldBranchId) {
                        const oldBranchRef = db.collection('branches').doc(oldBranchId);
                        const oldBDoc = await oldBranchRef.get();
                        if (oldBDoc.exists && oldBDoc.data().managerId === id) {
                            batch.update(oldBranchRef, { 
                                managerId: null, 
                                manager: null, 
                                managerName: null, // Unified field
                                updatedAt: admin.firestore.FieldValue.serverTimestamp() 
                            });
                            syncNotes.push(`Manager removed from ${oldBDoc.data().name}`);
                            hasBatchUpdates = true;
                        }
                    }

                    // Assign to current/new branch and unassign anyone else
                    if (existingManagerId !== id) {
                        const newManagerName = `${finalUpdateData.firstName || staffDoc.data().firstName} ${finalUpdateData.lastName || staffDoc.data().lastName}`.trim();
                        
                        batch.update(branchRef, {
                            managerId: id,
                            manager: newManagerName,
                            managerName: newManagerName, // Added for dashboard compatibility
                            updatedAt: admin.firestore.FieldValue.serverTimestamp()
                        });
                        
                        // Clean up any "phantom" managers for this branch in users collection
                        const otherManagersSnapshot = await db.collection('users')
                            .where('branchId', '==', effectiveBranchId)
                            .where('role', '==', 'manager')
                            .get();

                        otherManagersSnapshot.docs.forEach(doc => {
                            if (doc.id !== id && doc.id !== existingManagerId) {
                                batch.update(doc.ref, {
                                    branch: null,
                                    branchId: null,
                                    branchName: null,
                                    updatedAt: admin.firestore.FieldValue.serverTimestamp()
                                });
                                syncNotes.push(`Phantom manager ${doc.id} unassigned`);
                            }
                        });

                        if (existingManagerId) {
                            batch.update(db.collection('users').doc(existingManagerId), { 
                                branch: null, 
                                branchId: null, 
                                branchName: null, 
                                updatedAt: admin.firestore.FieldValue.serverTimestamp() 
                            });
                            syncNotes.push("Old manager unassigned");
                        }
                        
                        syncNotes.push(`Assigned to ${bData.name}`);
                        hasBatchUpdates = true;
                    } else if (updateData.firstName || updateData.lastName) {
                        // Just update the name in the branch record
                        const updatedName = `${finalUpdateData.firstName || staffDoc.data().firstName} ${finalUpdateData.lastName || staffDoc.data().lastName}`.trim();
                        batch.update(branchRef, {
                            manager: updatedName,
                            managerName: updatedName, // Added for dashboard compatibility
                            updatedAt: admin.firestore.FieldValue.serverTimestamp()
                        });
                        hasBatchUpdates = true;
                    }
                }
            }
        } else if (oldRole === 'manager' && roleChanged && oldBranchId) {
            const branchRef = db.collection('branches').doc(oldBranchId);
            const bDoc = await branchRef.get();
            if (bDoc.exists && bDoc.data().managerId === id) {
                batch.update(branchRef, { managerId: null, manager: null, updatedAt: admin.firestore.FieldValue.serverTimestamp() });
                syncNotes.push(`Branch ${bDoc.data().name} now unmanaged`);
                hasBatchUpdates = true;
            }
        }

        if (hasBatchUpdates) await batch.commit();

        // 🔔 Notify: Staff/Manager about changes
        if (branchChanged || roleChanged) {
            createNotification({
                type: NOTIFICATION_TYPES.STAFF_UPDATED,
                title: 'Role/Branch Updated',
                message: `Your account has been updated. New Role: ${currentRole.toUpperCase()}, Branch: ${finalUpdateData.branchName || 'None'}`,
                icon: 'person-outline',
                priority: PRIORITY.MEDIUM,
                recipientId: id,
                sourceType: 'staff',
                sourceId: id,
                route: '/(tabs)?tab=profile',
                createdBy: req.user.uid,
                createdByName: req.user.name || 'Admin',
            }).catch(() => {});
        }

        if (updateData.staffStatus === 'Inactive') {
            createNotification({
                type: NOTIFICATION_TYPES.STAFF_DEACTIVATED,
                title: 'Staff Deactivated',
                message: `Account for ${staffDoc.data().firstName} ${staffDoc.data().lastName} has been deactivated.`,
                icon: 'person-remove-outline',
                priority: PRIORITY.HIGH,
                recipientRole: ADMIN_ROLES,
                sourceType: 'staff',
                sourceId: id,
                route: '/admin/staff-directory',
                createdBy: req.user.uid,
                createdByName: req.user.name || 'Admin',
            }).catch(() => {});
        }

        const finalMsg = syncNotes.length > 0 
            ? `Staff member updated. (${syncNotes.join(', ')})` 
            : 'Staff member updated successfully.';

        res.json({ message: finalMsg, staff: { id, ...updateData, imageUrl } });
    } catch (error) {
        console.error('Error updating staff:', error);
        res.status(500).json({ message: 'Server error: ' + error.message });
    }
};

/**
 * DELETE /api/staff/:id
 */
exports.deleteStaff = async (req, res) => {
    const { id } = req.params;
    try {
        const staffRef = db.collection('users').doc(id);
        const staffDoc = await staffRef.get();
        if (!staffDoc.exists) return res.status(404).json({ message: 'Staff member not found.' });

        const staffData = staffDoc.data();
        const isInactive = staffData.staffStatus === 'Inactive' || staffData.status === 'Inactive';
        if (!isInactive) return res.status(400).json({ message: 'Only deactivated staff accounts can be deleted.' });

        const batch = db.batch();
        const syncNotes = [];

        if (staffData.role && staffData.role.toLowerCase() === 'manager') {
            const branchSnap = await db.collection('branches').where('managerId', '==', id).get();
            if (!branchSnap.empty) {
                branchSnap.docs.forEach(doc => {
                    batch.update(doc.ref, { managerId: null, manager: null, updatedAt: admin.firestore.FieldValue.serverTimestamp() });
                    syncNotes.push(`Branch ${doc.data().name} now unmanaged`);
                });
            }
        }

        batch.delete(staffRef);
        await batch.commit();

        try {
            await admin.auth().deleteUser(id);
        } catch (authErr) {
            if (authErr.code !== 'auth/user-not-found') throw authErr;
        }

        const finalMsg = syncNotes.length > 0 
            ? `Staff member deleted. (${syncNotes.join(', ')})` 
            : 'Staff member account deleted successfully.';

        res.json({ message: finalMsg });
    } catch (error) {
        res.status(500).json({ message: 'Failed to delete staff member: ' + error.message });
    }
};
