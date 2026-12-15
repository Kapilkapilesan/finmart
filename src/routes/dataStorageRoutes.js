const express = require('express');
const router = express.Router();
const dataStorageController = require('../controllers/dataStorageController');
const verifyToken = require('../middleware/authMiddleware');
const roleCheck = require('../middleware/roleCheck');

// GET /api/data-storage
// Accessible by Admin, Sub-Admin, and Manager roles.
router.get('/', 
    verifyToken, 
    roleCheck(['Admin', 'Sub-Admin', 'Manager', 'Staff']), 
    dataStorageController.getFiles
);

module.exports = router;
