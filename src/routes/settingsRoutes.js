const express = require('express');
const router = express.Router();
const verifyToken = require('../middleware/authMiddleware');
const settingsController = require('../controllers/settingsController');

// Notification push settings
router.get('/notifications', verifyToken, settingsController.getNotificationSettings);
router.put('/notifications', verifyToken, settingsController.updateNotificationSettings);

// General application settings
router.get('/general', verifyToken, settingsController.getGeneralSettings);
router.put('/general', verifyToken, settingsController.updateGeneralSettings);

// Global Date & Time settings
router.get('/datetime', verifyToken, settingsController.getDatetimeSettings);
router.put('/datetime', verifyToken, settingsController.updateDatetimeSettings);

module.exports = router;
