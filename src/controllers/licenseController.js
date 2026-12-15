const admin = require('../config/firebase');
const db = require('../config/db');
const storage = admin.storage().bucket();
const { v4: uuidv4 } = require('uuid');
const { uploadImageToStorage } = require('../utils/storageUtils');
const { resolveBranchIdentity } = require('../utils/relationshipUtils');
const { createNotification, createFullNotification, NOTIFICATION_TYPES, PRIORITY, ADMIN_ROLES } = require('../utils/notificationHelper');

/**
 * GET /api/licenses
 * Fetch all licenses
 */
exports.getAllLicenses = async (req, res) => {
    try {
        let query = db.collection('licenses');
        
        // Security Fix: Restrict managers to only their branch's licenses
        if (req.user && req.user.role === 'manager' && req.user.branch) {
            query = query.where('branch', '==', req.user.branch);
        }

        const snapshot = await query.get();
        const licenses = snapshot.docs.map(doc => ({
            id: doc.id,
            ...doc.data()
        }));
        res.json(licenses);
    } catch (error) {
        console.error('Error fetching licenses:', error);
        res.status(500).json({ message: 'Failed to fetch licenses.' });
    }
};

/**
 * POST /api/licenses
 * Create a new license
 */
exports.createLicense = async (req, res) => {
    const licenseData = req.body;
    const files = req.files;

    const requiredFields = [
        'title', 'licenceNumber', 'startDate',
        'issuedBy', 'branch'
    ];
    if (licenseData.renewalType !== 'None') {
        requiredFields.push('endDate');
    }

    for (const field of requiredFields) {
        if (!licenseData[field]) {
            return res.status(400).json({ message: `${field} is required.` });
        }
    }

    try {
        let imageUrl = null;
        let documentUrl = null;

        // Handle single file from field name 'image' or 'document'
        if (files) {
            if (files['image'] && files['image'][0]) {
                try {
                    const file = files['image'][0];
                    imageUrl = await uploadImageToStorage(file, 'licenses/images');
                } catch (imgError) {
                    console.error('Error uploading license image:', imgError);
                }
            }

            if (files['document'] && files['document'][0]) {
                try {
                    const file = files['document'][0];
                    documentUrl = await uploadImageToStorage(file, 'licenses/documents');
                } catch (docError) {
                    console.error('Error uploading license document:', docError);
                }
            }
        }

        const branchIdentity = await resolveBranchIdentity(db, {
            branchId: licenseData.branchId,
            branchName: licenseData.branchName || licenseData.branch
        });

        const incomingReminder = licenseData.reminderDays || licenseData.reminder;

        const finalLicenseData = {
            ...licenseData,
            reminderDays: incomingReminder ? parseInt(incomingReminder, 10) : 30,
            branch: branchIdentity.branch,
            branchId: branchIdentity.branchId,
            branchName: branchIdentity.branchName,
            imageUrl,
            documentUrl,
            status: 'Active',
            createdAt: admin.firestore.FieldValue.serverTimestamp(),
            updatedAt: admin.firestore.FieldValue.serverTimestamp(),
            ...(imageUrl && { imageUpdatedAt: admin.firestore.FieldValue.serverTimestamp() }),
            ...(documentUrl && { documentUpdatedAt: admin.firestore.FieldValue.serverTimestamp() })
        };

        const docRef = await db.collection('licenses').add(finalLicenseData);

        createFullNotification({
            type: NOTIFICATION_TYPES.LICENSE_CREATED,
            title: 'New License Created',
            message: `License "${finalLicenseData.title}" was added for ${finalLicenseData.branchName || finalLicenseData.branch}.`,
            icon: 'document-text-outline',
            priority: PRIORITY.MEDIUM,
            recipientRole: [...ADMIN_ROLES, 'manager'],
            branch: finalLicenseData.branch,
            sourceType: 'license',
            sourceId: docRef.id,
            route: '/admin/license-management',
            createdBy: req.user?.id || 'system',
            createdByName: req.user?.name || 'System',
        }).catch(() => { });

        res.status(201).json({
            message: 'License created successfully.',
            license: { id: docRef.id, ...finalLicenseData }
        });

    } catch (error) {
        console.error('Error creating license:', error);
        res.status(500).json({ message: 'Failed to create license.' });
    }
};

/**
 * DELETE /api/licenses/:id
 */
exports.deleteLicense = async (req, res) => {
    try {
        await db.collection('licenses').doc(req.params.id).delete();
        res.json({ message: 'License deleted successfully.' });
    } catch (error) {
        res.status(500).json({ message: 'Failed to delete license.' });
    }
};

/**
 * PUT /api/licenses/:id
 */
exports.updateLicense = async (req, res) => {
    const { id } = req.params;
    const updateData = req.body;
    const files = req.files;

    try {
        const licenseRef = db.collection('licenses').doc(id);
        const licenseDoc = await licenseRef.get();
        if (!licenseDoc.exists) {
            return res.status(404).json({ message: 'License not found.' });
        }

        let imageUrl = licenseDoc.data().imageUrl;
        let documentUrl = licenseDoc.data().documentUrl;
        let imageUploadedNewly = false;
        let documentUploadedNewly = false;

        if (files) {
            if (files['image'] && files['image'][0]) {
                try {
                    const file = files['image'][0];
                    imageUrl = await uploadImageToStorage(file, 'licenses/images');
                    imageUploadedNewly = true;
                } catch (imgError) {
                    console.error('Error uploading license image (update):', imgError);
                }
            }

            if (files['document'] && files['document'][0]) {
                try {
                    const file = files['document'][0];
                    documentUrl = await uploadImageToStorage(file, 'licenses/documents');
                    documentUploadedNewly = true;
                } catch (docError) {
                    console.error('Error uploading license document (update):', docError);
                }
            }
        }

        const hasNewBranchInfo = (updateData.branchId || updateData.branchName || updateData.branch);
        const branchIdentity = await resolveBranchIdentity(db, {
            branchId: hasNewBranchInfo ? updateData.branchId : licenseDoc.data().branchId,
            branchName: hasNewBranchInfo ? (updateData.branchName || updateData.branch) : (licenseDoc.data().branchName || licenseDoc.data().branch)
        });

        const finalUpdate = {
            ...updateData,
            branch: branchIdentity.branch,
            branchId: branchIdentity.branchId,
            branchName: branchIdentity.branchName,
            imageUrl,
            documentUrl,
            status: 'Active', // Reset status so it can be re-evaluated by cron
            updatedAt: admin.firestore.FieldValue.serverTimestamp(),
            ...(imageUploadedNewly && { imageUpdatedAt: admin.firestore.FieldValue.serverTimestamp() }),
            ...(documentUploadedNewly && { documentUpdatedAt: admin.firestore.FieldValue.serverTimestamp() })
        };

        const incomingUpdateReminder = updateData.reminderDays || updateData.reminder;
        if (incomingUpdateReminder) {
            finalUpdate.reminderDays = parseInt(incomingUpdateReminder, 10);
        }

        await licenseRef.update(finalUpdate);
        
        createFullNotification({
            type: NOTIFICATION_TYPES.LICENSE_UPDATED,
            title: 'License Updated',
            message: `License "${finalUpdate.title || licenseDoc.data().title}" was updated for ${finalUpdate.branchName || finalUpdate.branch || licenseDoc.data().branch}.`,
            icon: 'document-text-outline',
            priority: PRIORITY.MEDIUM,
            recipientRole: [...ADMIN_ROLES, 'manager'],
            branch: finalUpdate.branch || licenseDoc.data().branch,
            sourceType: 'license',
            sourceId: id,
            route: '/admin/license-management',
            createdBy: req.user?.id || 'system',
            createdByName: req.user?.name || 'System',
        }).catch(() => { });

        res.json({ message: 'License updated successfully.', id });

    } catch (error) {
        console.error('Error updating license:', error);
        res.status(500).json({ message: 'Failed to update license.' });
    }
};
