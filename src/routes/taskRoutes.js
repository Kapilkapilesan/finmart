const express = require('express');
const router = express.Router();
const taskController = require('../controllers/taskController');
const authMiddleware = require('../middleware/authMiddleware');
const roleCheck = require('../middleware/roleCheck');

// All task routes require authentication
router.use(authMiddleware);

router.get('/', roleCheck(['admin', 'sub-admin', 'manager', 'staff']), taskController.getAllTasks);
router.post('/', roleCheck(['admin', 'sub-admin']), taskController.createTask);
router.put('/:id', roleCheck(['admin', 'sub-admin', 'manager', 'staff']), taskController.updateTask);
router.delete('/:id', roleCheck(['admin', 'sub-admin']), taskController.deleteTask);

module.exports = router;
