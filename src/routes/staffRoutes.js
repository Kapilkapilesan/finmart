const express = require('express');
const router = express.Router();
const staffController = require('../controllers/staffController');
const authMiddleware = require('../middleware/authMiddleware');
const roleCheck = require('../middleware/roleCheck');
const upload = require('../middleware/multipartMiddleware');

router.use(authMiddleware);

// GET routes allowed for Admin and Managers
router.get('/', roleCheck(['admin', 'sub-admin', 'manager']), staffController.getAllStaff);
router.get('/:id', roleCheck(['admin', 'sub-admin', 'manager']), staffController.getStaffById);

// Creation and Updates restricted to Admins only
router.post('/', upload.single('image'), roleCheck(['admin', 'sub-admin']), staffController.createStaff);
router.put('/:id', upload.single('image'), roleCheck(['admin', 'sub-admin']), staffController.updateStaff);
router.delete('/:id', roleCheck(['admin', 'sub-admin']), staffController.deleteStaff);

module.exports = router;
