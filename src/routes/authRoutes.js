const express = require('express');
const router = express.Router();
const authController = require('../controllers/authController');
const authMiddleware = require('../middleware/authMiddleware');
const upload = require('../middleware/multipartMiddleware');

// Login logic
router.post('/login', authController.login);

// Logout logic
router.post('/logout', authController.logout);

// Protected profile route
router.get('/me', authMiddleware, authController.getMe);

// Update profile details
router.put('/profile', authMiddleware, upload.single('image'), authController.updateProfile);

// Update password / email
router.put('/password', authMiddleware, authController.updatePassword);

// Forgot password (Public)
router.post('/forgot-password', authController.forgotPassword);

// Update FCM Token
router.put('/update-fcm-token', authMiddleware, authController.updateFcmToken);

module.exports = router;
