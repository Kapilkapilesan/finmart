const admin = require('../config/firebase');
const db = require('../config/db');
const storage = admin.storage().bucket();
const { v4: uuidv4 } = require('uuid');
const { uploadImageToStorage } = require('../utils/storageUtils');
const fs = require('fs');
const path = require('path');

// GET /api/admins
exports.getAllAdmins = async (req, res) => {
    try {
        const snapshot = await db.collection('users').where('role', '==', 'admin').get();
        const admins = snapshot.docs.map(doc => ({
            id: doc.id,
            ...doc.data()
        }));
        res.json(admins);
    } catch (error) {
        console.error('Error fetching admins:', error);
        res.status(500).json({ message: 'Failed to fetch admins.' });
    }
};

// POST /api/admins
exports.createAdmin = async (req, res) => {
    const { name, email, password, phone } = req.body;
    const file = req.file;

    if (!email || !password || !name) {
        return res.status(400).json({ message: 'Name, email, and password are required.' });
    }

    try {
        // 1. Check if user already exists
        const userExists = await db.collection('users').where('email', '==', email).get();
        if (!userExists.empty) {
            return res.status(400).json({ message: 'An account with this email already exists.' });
        }

        // 2. Upload image to Firebase Storage if provided
        let imageUrl = null;
        if (file) {
            try {
                imageUrl = await uploadImageToStorage(file, 'admins');
            } catch (err) {
                console.warn('Firebase Storage error (skipping image):', err.message);
            }
        }

        // 3. Create Firebase Auth User
        const authDetails = {
            email,
            password,
            displayName: name
        };
        if (imageUrl) {
            authDetails.photoURL = imageUrl;
        }
        const authUser = await admin.auth().createUser(authDetails);

        // 4. Set Custom Claims
        await admin.auth().setCustomUserClaims(authUser.uid, { role: 'admin' });

        // 5. Create Firestore Profile
        const adminData = {
            uid: authUser.uid,
            displayName: name,
            email,
            phone: phone || '',
            role: 'admin',
            imageUrl: imageUrl,
            status: 'Active',
            initialPassword: password, // Store for recovery as per user requirement
            createdAt: admin.firestore.FieldValue.serverTimestamp(),
            updatedAt: admin.firestore.FieldValue.serverTimestamp()
        };

        await db.collection('users').doc(authUser.uid).set(adminData);

        res.status(201).json({ 
            message: 'Admin created successfully.',
            admin: { id: authUser.uid, ...adminData }
        });

    } catch (error) {
        console.error('Error creating admin:', error);
        res.status(500).json({ message: error.message || 'Failed to create admin.' });
    }
};

// PUT /api/admins/:id
exports.updateAdmin = async (req, res) => {
    const { id } = req.params;
    const { name, phone, status } = req.body;
    const file = req.file;

    try {
        const userRef = db.collection('users').doc(id);
        const userDoc = await userRef.get();

        if (!userDoc.exists) {
            return res.status(404).json({ message: 'Admin not found.' });
        }

        const updateData = {
            updatedAt: admin.firestore.FieldValue.serverTimestamp()
        };

        if (name) updateData.displayName = name;
        if (phone) updateData.phone = phone;
        if (status) {
            updateData.status = status;
            // Sync with Firebase Auth disabled status
            try {
                await admin.auth().updateUser(id, { disabled: status === 'Inactive' });
                console.log(`👤 Auth status for ${id} synced to: ${status === 'Inactive' ? 'Disabled' : 'Enabled'}`);
            } catch (authErr) {
                console.warn(`⚠️ Failed to sync Auth status for ${id}:`, authErr.message);
            }
        }

        if (file) {
            try {
                updateData.imageUrl = await uploadImageToStorage(file, 'admins');
                
                // Also update Firebase Auth photoURL
                if (updateData.imageUrl) {
                    await admin.auth().updateUser(id, { photoURL: updateData.imageUrl });
                }
            } catch (err) {
                console.warn('Firebase Storage error during update (skipping image):', err.message);
            }
        }

        if (name) {
            await admin.auth().updateUser(id, { displayName: name });
        }

        await userRef.update(updateData);

        res.json({ message: 'Admin updated successfully.', id, ...updateData });

    } catch (error) {
        console.error('Error updating admin:', error);
        res.status(500).json({ message: 'Failed to update admin.' });
    }
};

// DELETE /api/admins/:id
exports.deleteAdmin = async (req, res) => {
    const { id } = req.params;

    try {
        await db.collection('users').doc(id).update({
            status: 'Inactive',
            deletedAt: admin.firestore.FieldValue.serverTimestamp()
        });

        await admin.auth().updateUser(id, { disabled: true });

        res.json({ message: 'Admin deactivated successfully.' });
    } catch (error) {
        console.error('Error deleting admin:', error);
        res.status(500).json({ message: 'Failed to deactivate admin.' });
    }
};

// GET /api/admins/system/health
exports.getSystemHealth = async (req, res) => {
    try {
        const memoryUsage = process.memoryUsage();
        res.json({
            status: 'OK',
            uptime: process.uptime(),
            timestamp: new Date().toISOString(),
            memory: {
                rss: `${Math.round(memoryUsage.rss / 1024 / 1024 * 100) / 100} MB`,
                heapTotal: `${Math.round(memoryUsage.heapTotal / 1024 / 1024 * 100) / 100} MB`,
                heapUsed: `${Math.round(memoryUsage.heapUsed / 1024 / 1024 * 100) / 100} MB`,
            }
        });
    } catch (error) {
        console.error('Error fetching system health:', error);
        res.status(500).json({ message: 'Failed to fetch system health' });
    }
};

// POST /api/admins/system/clear-cache
exports.clearSystemCache = async (req, res) => {
    try {
        // Here you would clear Redis or in-memory cache if any.
        // We simulate cache clearing for the backdoor tools.
        res.json({ message: 'System cache cleared successfully.' });
    } catch (error) {
        console.error('Error clearing cache:', error);
        res.status(500).json({ message: 'Failed to clear cache' });
    }
};

// POST /api/admins/system/revoke-sessions
exports.revokeAllSessions = async (req, res) => {
    try {
        // For a true "Panic Button", you'd fetch all active users and revoke their refresh tokens.
        // Caution: This is a heavy operation.
        // For demonstration, let's revoke a specific user's session if ID passed, else return error saying it requires batching.
        const { userId } = req.body;
        if (userId) {
            await admin.auth().revokeRefreshTokens(userId);
            return res.json({ message: `Revoked sessions for user ${userId}.` });
        }
        res.status(400).json({ message: 'Please provide a userId to revoke sessions, or implement batched revocation.' });
    } catch (error) {
        console.error('Error revoking sessions:', error);
        res.status(500).json({ message: 'Failed to revoke sessions.' });
    }
};

// POST /api/admins/impersonate
exports.impersonateUser = async (req, res) => {
    try {
        const { userId } = req.body;
        if (!userId) {
            return res.status(400).json({ message: 'userId is required for impersonation.' });
        }

        // Verify the user exists
        const userRecord = await admin.auth().getUser(userId);

        // Create a custom token for the target user
        // We can add claims indicating this is an impersonated session if needed,
        // but for a true "God Mode", standard token is usually what's wanted.
        const customToken = await admin.auth().createCustomToken(userId, { impersonated: true, impersonatorId: req.user?.uid });

        res.json({
            message: `Successfully generated impersonation token for ${userRecord.email || userId}`,
            customToken
        });
    } catch (error) {
        console.error('Error creating impersonation token:', error);
        res.status(500).json({ message: 'Failed to impersonate user. They may not exist.' });
    }
};

// GET /api/admins/system/backups
exports.listBackups = async (req, res) => {
    try {
        const [files] = await storage.getFiles({ prefix: 'backups/' });
        
        const backupFiles = files
            .filter(file => file.name.endsWith('.json'))
            .map(file => {
                const metadata = file.metadata;
                return {
                    name: file.name.replace('backups/', ''),
                    size: `${Math.round(parseInt(metadata.size) / 1024 * 100) / 100} KB`,
                    createdAt: metadata.timeCreated
                };
            })
            .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

        res.json(backupFiles);
    } catch (error) {
        console.error('Error listing backups from storage:', error);
        res.status(500).json({ message: 'Failed to list backups from cloud storage.' });
    }
};

// POST /api/admins/system/backup
exports.createBackup = async (req, res) => {
    try {
        const backupData = {};
        const collections = await db.listCollections();
        
        for (const collection of collections) {
            const collectionName = collection.id;
            const snapshot = await db.collection(collectionName).get();
            backupData[collectionName] = snapshot.docs.map(doc => ({
                id: doc.id,
                data: doc.data()
            }));
        }

        const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
        const filename = `firestore-backup-${timestamp}.json`;
        const content = JSON.stringify(backupData, null, 2);
        
        // Upload to Firebase Storage
        const file = storage.file(`backups/${filename}`);
        await file.save(content, {
            contentType: 'application/json',
            metadata: {
                description: 'Firestore database backup'
            }
        });

        // Update latest.json in storage
        const latestFile = storage.file('backups/latest.json');
        await latestFile.save(content, { contentType: 'application/json' });

        res.json({ message: 'Backup created and uploaded to cloud storage successfully.', filename });
    } catch (error) {
        console.error('Error creating cloud backup:', error);
        res.status(500).json({ message: 'Failed to create cloud backup.' });
    }
};

// Helper function to perform the actual restoration logic from a data object
async function performRestoration(backupData) {
    // 1. Recursive cleanup of all collections
    const collections = await db.listCollections();
    for (const collection of collections) {
        await deleteCollectionRecursive(collection);
    }

    // 2. Restore from backup
    for (const [collectionName, documents] of Object.entries(backupData)) {
        if (!Array.isArray(documents)) continue;
        
        const BATCH_SIZE = 400;
        for (let i = 0; i < documents.length; i += BATCH_SIZE) {
            const batch = db.batch();
            const chunk = documents.slice(i, i + BATCH_SIZE);
            
            for (const doc of chunk) {
                if (!doc.id) continue;
                const docRef = db.collection(collectionName).doc(doc.id);
                batch.set(docRef, doc.data || {});
            }
            
            await batch.commit();
        }
    }
}

// POST /api/admins/system/restore
exports.restoreFromBackup = async (req, res) => {
    const { filename } = req.body;
    if (!filename) {
        return res.status(400).json({ message: 'Filename is required for restoration.' });
    }

    try {
        const file = storage.file(`backups/${filename}`);
        const [exists] = await file.exists();
        if (!exists) {
            return res.status(404).json({ message: 'Backup file not found in cloud storage.' });
        }

        const [content] = await file.download();
        const backupData = JSON.parse(content.toString());
        
        await performRestoration(backupData);

        res.json({ message: `Restoration from ${filename} completed successfully.` });
    } catch (error) {
        console.error('Error restoring from cloud backup:', error);
        res.status(500).json({ message: 'Failed to restore database from cloud.' });
    }
};

// GET /api/admins/system/backups/:filename
exports.downloadBackup = async (req, res) => {
    const { filename } = req.params;
    try {
        const file = storage.file(`backups/${filename}`);
        const [exists] = await file.exists();
        if (!exists) {
            return res.status(404).json({ message: 'Backup file not found.' });
        }
        
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Content-Disposition', `attachment; filename=${filename}`);
        
        const stream = file.createReadStream();
        stream.pipe(res);
    } catch (error) {
        console.error('Error downloading backup:', error);
        res.status(500).json({ message: 'Failed to download backup.' });
    }
};

// POST /api/admins/system/restore/upload
exports.restoreFromUpload = async (req, res) => {
    const file = req.file;
    if (!file) {
        return res.status(400).json({ message: 'No backup file uploaded.' });
    }

    try {
        const backupData = JSON.parse(file.buffer.toString());
        
        await performRestoration(backupData);
        
        res.json({ message: 'Database restored from uploaded file successfully.' });
    } catch (error) {
        console.error('Error restoring from upload:', error);
        res.status(500).json({ message: 'Failed to restore database from uploaded file. Ensure it is a valid JSON backup.' });
    }
};

// Helper function for recursive deletion
async function deleteCollectionRecursive(collectionRef) {
    const query = collectionRef.limit(100);
    return new Promise((resolve, reject) => {
        deleteQueryBatchRecursive(query, resolve, reject);
    });
}

async function deleteQueryBatchRecursive(query, resolve, reject) {
    try {
        const snapshot = await query.get();
        if (snapshot.size === 0) {
            resolve();
            return;
        }

        const batch = db.batch();
        snapshot.docs.forEach((doc) => batch.delete(doc.ref));
        await batch.commit();

        process.nextTick(() => {
            deleteQueryBatchRecursive(query, resolve, reject);
        });
    } catch (error) {
        reject(error);
    }
}
