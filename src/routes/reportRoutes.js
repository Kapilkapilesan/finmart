const express = require('express');
const router = express.Router();
const reportController = require('../controllers/reportController');
const verifyToken = require('../middleware/authMiddleware');
const roleCheck = require('../middleware/roleCheck');

const canViewReports = roleCheck(['admin', 'sub-admin', 'manager', 'staff']);

// GET /api/reports/summary
router.get('/summary', verifyToken, canViewReports, reportController.getSummary);

// GET /api/reports/details/:category
router.get('/details/:category', verifyToken, canViewReports, reportController.getDetails);

module.exports = router;
