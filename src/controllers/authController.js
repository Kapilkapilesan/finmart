const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const admin = require('../config/firebase');
const axios = require('axios');
const crypto = require('crypto');
const db = admin.firestore();
const storage = admin.storage().bucket();
const { uploadImageToStorage } = require('../utils/storageUtils');
const { v4: uuidv4 } = require('uuid');
const { sendEmail } = require('../utils/mailService');

const normalizeProfileUser = (id, data = {}) => {
    const fullName = [data.firstName, data.lastName].filter(Boolean).join(' ').trim();
    return {
        uid: id,
        ...data,
        displayName: data.displayName || fullName || data.name || '',
        phone: data.phone || data.mobile || '',
        mobile: data.mobile || data.phone || '',
        address: data.address || '',
        imageUrl: data.imageUrl || data.image || ''
    };
};

const generateRandomPassword = (length = 8) => {
    const charset = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789@#$%';
    const bytes = crypto.randomBytes(length);

    return Array.from(bytes, (byte) => charset[byte % charset.length]).join('');
};

// GET /api/auth/me (Get current user profile from Firestore)
exports.getMe = async (req, res) => {
    try {
        // req.user.uid comes from the verified Firebase token in authMiddleware
        const userSnapshot = await db.collection('users').doc(req.user.uid).get();

        if (!userSnapshot.exists) {
            return res.status(404).json({ message: 'User mapping not found in database.' });
        }

        const user = normalizeProfileUser(userSnapshot.id, userSnapshot.data());
        res.json({ user });
    } catch (error) {
        console.error('Error in getMe:', error);
        res.status(500).json({ message: 'Internal server error.' });
    }
};

// POST /api/auth/login
exports.login = async (req, res) => {
    const { email, password } = req.body;

    try {
        const apiKey = process.env.APP_FIREBASE_API_KEY || process.env.FIREBASE_API_KEY;
        const authUrl = process.env.FIREBASE_AUTH_EMULATOR_HOST
            ? `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake-key`
            : `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${apiKey}`;

        if (!process.env.FIREBASE_AUTH_EMULATOR_HOST && !apiKey) {
            return res.status(500).json({ message: 'Server configuration error: FIREBASE_API_KEY is missing.' });
        }

        console.log(`🔐 Attempting login for: ${email}`);
        if (apiKey) {
            console.log(`🔑 Using API Key: ${apiKey.substring(0, 4)}...${apiKey.substring(apiKey.length - 4)}`);
        } else {
            console.error('❌ No API Key found in environment!');
        }

        // Connect to Google Identity Toolkit
        let authResponse;
        try {
            authResponse = await axios.post(authUrl, { email, password, returnSecureToken: true });
        } catch (apiError) {
            const errorMsg = apiError.response?.data?.error?.message;
            console.error('❌ Google Auth API Error:', errorMsg || apiError.message);
            if (apiError.response?.data) {
                console.error('📦 Full Error Data:', JSON.stringify(apiError.response.data, null, 2));
            }
            
            if (errorMsg && (errorMsg.includes('API key not valid') || errorMsg === 'API_KEY_INVALID')) {
                return res.status(401).json({ 
                    message: 'INTERNAL ERROR: The Firebase API Key is invalid or restricted. Please check your Cloud Console.' 
                });
            }
            return res.status(401).json({ message: errorMsg || 'Authentication failed' });
        }

        const { localId, idToken } = authResponse.data;
        console.log(`✅ Auth successful for UID: ${localId}`);

        // Fetch user profile from Firestore
        const userDoc = await db.collection('users').doc(localId).get();
        if (!userDoc.exists) {
            console.error(`❌ User profile NOT found in Firestore for UID: ${localId}`);
            return res.status(404).json({ message: 'User profile not found in Firestore.' });
        }

        const userData = userDoc.data();
        console.log(`👤 Profile loaded: ${userData.role} (${userData.displayName})`);

        // Check Maintenance Mode
        const generalSettingsDoc = await db.collection('appSettings').doc('general').get();
        const generalSettings = generalSettingsDoc.exists ? generalSettingsDoc.data() : { maintenanceMode: false };
        
        if (generalSettings.maintenanceMode) {
            const userRole = (userData.role || '').toLowerCase();
            if (userRole !== 'super-admin') {
                console.warn(`🛑 Login blocked during maintenance mode for: ${email} (role: ${userData.role})`);
                return res.status(503).json({ 
                    message: 'System is undergoing maintenance. Only Super Admin access is allowed at this time.' 
                });
            }
        }

        res.json({
            token: idToken,
            user: {
                uid: localId,
                displayName: userData.displayName,
                email: userData.email,
                role: userData.role,
                branch: userData.branch
            }
        });

    } catch (error) {
        console.error('❌ General Login Error:', error.message);
        res.status(500).json({ message: 'An internal server error occurred during login.' });
    }
};

// POST /api/auth/logout
exports.logout = (req, res) => {
    res.json({ message: 'Log out successful.' });
};

// PUT /api/auth/profile
exports.updateProfile = async (req, res) => {
    const { name, phone, mobile, address } = req.body;
    const file = req.file;

    try {
        const userId = req.user.uid;
        const userRef = db.collection('users').doc(userId);
        const userDoc = await userRef.get();

        if (!userDoc.exists) {
            return res.status(404).json({ message: 'User profile not found.' });
        }

        const currentUser = userDoc.data();
        const contactNumber = phone !== undefined ? phone : mobile;
        const updateData = {
            updatedAt: admin.firestore.FieldValue.serverTimestamp()
        };
        
        if (name !== undefined) {
            const trimmedName = name.trim();
            updateData.displayName = trimmedName;

            const [firstName, ...lastNameParts] = trimmedName.split(/\s+/).filter(Boolean);
            updateData.firstName = firstName || '';
            updateData.lastName = lastNameParts.join(' ');
        }

        if (contactNumber !== undefined) {
            updateData.phone = contactNumber;
            updateData.mobile = contactNumber;
        }

        if (address !== undefined) updateData.address = address;

        // Image upload handling
        let imageUrl = null;
        if (file) {
            try {
                imageUrl = await uploadImageToStorage(file, 'users');
                updateData.imageUrl = imageUrl;
                updateData.image = imageUrl; // set both for compatibility
            } catch (err) {
                console.warn('Firebase Storage error during profile update (skipping image):', err.message);
            }
        }

        // Sync with branches collection if this user is a branch manager and name changed
        if (name !== undefined) {
            const branchesSnapshot = await db.collection('branches').where('managerId', '==', userId).get();
            if (!branchesSnapshot.empty) {
                const batch = db.batch();
                branchesSnapshot.docs.forEach(doc => {
                    batch.update(doc.ref, {
                        manager: name.trim(),
                        managerName: name.trim(),
                        updatedAt: admin.firestore.FieldValue.serverTimestamp()
                    });
                });
                await batch.commit();
            }
        }

        // Update Auth
        const authUpdates = {};
        if (name) authUpdates.displayName = name;
        if (imageUrl) authUpdates.photoURL = imageUrl;

        // Update Firestore
        await userRef.update(updateData);

        if (Object.keys(authUpdates).length > 0) {
            await admin.auth().updateUser(userId, authUpdates);
        }
        
        const updatedDoc = await userRef.get();
        res.json({
            message: 'Profile updated successfully',
            user: normalizeProfileUser(updatedDoc.id, updatedDoc.data())
        });
    } catch (error) {
        console.error('Error updating profile:', error);
        res.status(500).json({ message: 'Failed to update profile' });
    }
};

// PUT /api/auth/password
exports.updatePassword = async (req, res) => {
    const { currentPassword, newPassword, email } = req.body;
    try {
        const userId = req.user.uid;
        const userRecord = await admin.auth().getUser(userId);

        console.log(`🔐 Password/Email update request for UID: ${userId}`);

        // Re-authenticate by verifying current password if provided
        if (currentPassword) {
            const apiKey = process.env.APP_FIREBASE_API_KEY || process.env.FIREBASE_API_KEY;
            const authUrl = process.env.FIREBASE_AUTH_EMULATOR_HOST
                ? `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake-key`
                : `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${apiKey}`;

            try {
                await axios.post(authUrl, { email: userRecord.email, password: currentPassword, returnSecureToken: true });
            } catch (err) {
                console.warn(`❌ Incorrect current password for user: ${userRecord.email}`);
                return res.status(401).json({ message: 'The current password you entered is incorrect.' });
            }
        } else if (newPassword) {
            // If they are trying to change password, we SHOULD require current password
            // for security, but I'll follow the current logic where it might be optional 
            // if not strictly enforced yet. However, the user request says "verify current password".
            // So let's make it mandatory if newPassword is provided.
            return res.status(400).json({ message: 'Current password is required to set a new password.' });
        }

        const authUpdateData = {};
        if (newPassword) {
            if (newPassword.length < 6) {
                return res.status(400).json({ message: 'New password must be at least 6 characters long.' });
            }
            authUpdateData.password = newPassword;
        }

        if (email && email !== userRecord.email) {
            authUpdateData.email = email;
        }

        // Perform Firebase Auth update first
        if (Object.keys(authUpdateData).length > 0) {
            try {
                await admin.auth().updateUser(userId, authUpdateData);
                console.log(`✅ Firebase Auth updated for UID: ${userId}`);
            } catch (authError) {
                console.error('❌ Firebase Auth update error:', authError);
                if (authError.code === 'auth/email-already-exists') {
                    return res.status(400).json({ message: 'The new email address is already in use by another account.' });
                }
                if (authError.code === 'auth/invalid-email') {
                    return res.status(400).json({ message: 'The new email address is invalid.' });
                }
                throw authError;
            }
        }

        // Now update Firestore if email changed
        if (email && email !== userRecord.email) {
            await db.collection('users').doc(userId).update({ 
                email: email,
                updatedAt: admin.firestore.FieldValue.serverTimestamp()
            });
            console.log(`✅ Firestore email updated for UID: ${userId}`);
        }

        res.json({ message: 'Credentials updated successfully. You will be logged out.' });
    } catch (error) {
        console.error('❌ Error updating credentials:', error);
        res.status(500).json({ message: error.message || 'An unexpected error occurred while updating your credentials.' });
    }
};
// POST /api/auth/forgot-password
exports.forgotPassword = async (req, res) => {
    const { email } = req.body;

    if (!email) {
        return res.status(400).json({ message: 'Email address is required.' });
    }

    try {
        console.log(`🔍 Forgot password requested for: ${email}`);

        // 1. Find user in Firestore
        const userSnapshot = await db.collection('users').where('email', '==', email).get();

        if (userSnapshot.empty) {
            console.warn(`⚠️ No user found with email: ${email}`);
            // Return success even if not found to prevent email enumeration, 
            // but the user requirement implies they want to know if it sent.
            // I'll return success with a generic message.
            return res.json({ message: 'If an account exists with this email, we have sent the credentials.' });
        }

        const userDoc = userSnapshot.docs[0];
        const userData = userDoc.data();
        const userId = userDoc.id;
        const passwordToSend = generateRandomPassword(8);

        console.log(`🔐 Resetting Auth password for: ${email}`);

        // 2. Update Firebase Auth with a brand-new temporary password
        await admin.auth().updateUser(userId, {
            password: passwordToSend
        });

        // 3. Persist metadata for audit/support visibility
        await db.collection('users').doc(userId).update({
            lastPasswordResetAt: admin.firestore.FieldValue.serverTimestamp(),
            lastPasswordResetMethod: 'forgot_password_email',
            updatedAt: admin.firestore.FieldValue.serverTimestamp()
        });

        // 4. Send Email
        const subject = 'BranchPulse Login Credentials';
        const username = userData.email || email;
        const text = `Welcome to BranchPulse.\n\nYour login credentials are:\nUsername: ${username}\nPassword: ${passwordToSend}\n\nThis is a temporary password generated from a forgot password request. Please update your password after logging in for security.`;
        const html = `
            <div style="font-family: Arial, sans-serif; padding: 20px; color: #333; max-width: 600px; margin: auto; border: 1px solid #eee; border-radius: 10px;">
                <h2 style="color: #2D6A4F; border-bottom: 2px solid #2D6A4F; padding-bottom: 10px;">BranchPulse Credentials Recovery</h2>
                <p>Hello <strong>${userData.displayName || 'User'}</strong>,</p>
                <p>As requested, here are your updated login credentials for the BranchPulse app:</p>
                <div style="background-color: #f9f9f9; padding: 20px; border-radius: 8px; border-left: 5px solid #2D6A4F; margin: 20px 0;">
                    <p style="margin: 5px 0;"><strong>Username / Email:</strong> ${username}</p>
                    <p style="margin: 5px 0;"><strong>Password:</strong> <span style="color: #2D6A4F; font-weight: bold;">${passwordToSend}</span></p>
                </div>
                <p style="color: #666; font-size: 14px;">This password was generated from a forgot password request. For security reasons, please change it immediately after logging in.</p>
                <hr style="border: 0; border-top: 1px solid #eee; margin: 20px 0;">
                <p style="font-size: 12px; color: #999;">Regards,<br>BranchPulse Administration Team</p>
            </div>
        `;

        // Send email and track result
        let emailSent = false;
        try {
            await sendEmail(email, subject, text, html);
            emailSent = true;
            console.log(`✅ Email successfully sent to: ${email}`);
        } catch (emailError) {
            console.error('❌ SMTP send failed:', emailError.message);
        }

        // Save to Firestore mail collection for audit/history
        await db.collection('mail').add({
            to: email,
            message: { subject, text, html },
            sent: emailSent,
            createdAt: admin.firestore.FieldValue.serverTimestamp()
        });

        if (!emailSent) {
            console.error(`❌ Email delivery failed for: ${email}`);
            return res.status(500).json({ 
                message: 'We found your account but failed to send the email. Please try again or contact support.',
                emailSent: false 
            });
        }

        console.log(`✅ Credentials processed for: ${email}`);
        res.json({ message: 'Success! Your credentials have been sent to your email.', emailSent: true });

    } catch (error) {
        console.error('❌ Forgot Password Error:', error);
        res.status(500).json({ message: 'An error occurred while processing your request.' });
    }
};

// PUT /api/auth/update-fcm-token
exports.updateFcmToken = async (req, res) => {
    const { fcmToken } = req.body;
    try {
        const userId = req.user.uid;
        if (!fcmToken) {
            return res.status(400).json({ message: 'fcmToken is required.' });
        }

        const userRef = db.collection('users').doc(userId);
        const userDoc = await userRef.get();

        if (!userDoc.exists) {
            return res.status(404).json({ message: 'User not found.' });
        }

        await userRef.update({
            fcmToken,
            updatedAt: admin.firestore.FieldValue.serverTimestamp()
        });

        console.log(`✅ FCM Token updated for user UID: ${userId}`);
        res.json({ message: 'FCM token updated successfully.' });
    } catch (error) {
        console.error('❌ Error updating FCM token:', error);
        res.status(500).json({ message: 'Failed to update FCM token.' });
    }
};
