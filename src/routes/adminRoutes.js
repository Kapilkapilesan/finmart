const express = require('express');
const router = express.Router();
const adminController = require('../controllers/adminController');
const authMiddleware = require('../middleware/authMiddleware');
const roleCheck = require('../middleware/roleCheck');
const upload = require('../middleware/multipartMiddleware');

/**
 * All routes in this file require Super Admin privileges.
 * roleCheck(['super-admin']) will only allow Super Admins if we modify roleCheck 
 * to be more restrictive, or we can just pass 'super-admin'.
 */

router.use(authMiddleware);
router.use(roleCheck(['super-admin']));

// GET /api/admins - List all admins
router.get('/', adminController.getAllAdmins);

// POST /api/admins - Create new admin
router.post('/', upload.single('image'), adminController.createAdmin);

// PUT /api/admins/:id - Update admin
router.put('/:id', upload.single('image'), adminController.updateAdmin);

// DELETE /api/admins/:id - Delete admin
router.delete('/:id', adminController.deleteAdmin);

// GET /api/admins/system/health - Get system health metrics
router.get('/system/health', adminController.getSystemHealth);

// POST /api/admins/system/clear-cache - Clear system cache
router.post('/system/clear-cache', adminController.clearSystemCache);

// POST /api/admins/system/revoke-sessions - Revoke user sessions
router.post('/system/revoke-sessions', adminController.revokeAllSessions);

// POST /api/admins/impersonate - Impersonate a user
router.post('/impersonate', adminController.impersonateUser);

// Database Backup & Restore
router.get('/system/backups', adminController.listBackups);
router.get('/system/backups/:filename', adminController.downloadBackup);
router.post('/system/backup', adminController.createBackup);
router.post('/system/restore', adminController.restoreFromBackup);
router.post('/system/restore/upload', upload.single('backup'), adminController.restoreFromUpload);

module.exports = router;
