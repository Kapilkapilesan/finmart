// src/routes/attendanceRoutes.js
const express = require('express');
const router = express.Router();
const attendanceController = require('../controllers/attendanceController');

// All endpoints should technically be protected by auth middleware
const verifyToken = require('../middleware/authMiddleware');

router.use(verifyToken);

router.get('/:staffId', attendanceController.getAttendanceHistory);
router.post('/', attendanceController.markAttendance);
router.put('/:id', attendanceController.editAttendance);

module.exports = router;
