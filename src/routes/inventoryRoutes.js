const express = require('express');
const router = express.Router();
const inventoryController = require('../controllers/inventoryController');
const authMiddleware = require('../middleware/authMiddleware');
const roleCheck = require('../middleware/roleCheck');

// Full access for Admin, restricted access for Manager
router.use(authMiddleware);

// Both Admin and Manager can see and update stock
router.get('/', inventoryController.getInventory);
router.put('/:id', inventoryController.updateStock);

module.exports = router;
