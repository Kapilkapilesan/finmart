const express = require('express');
const router = express.Router();
const orderController = require('../controllers/orderController');
const authMiddleware = require('../middleware/authMiddleware');
const roleCheck = require('../middleware/roleCheck');

// Auth required for all
router.use(authMiddleware);

// Both Admin and Manager can create and update orders
router.get('/', orderController.getAllOrders);
router.get('/:id', orderController.getOrderById);
router.post('/', roleCheck(['admin', 'manager']), orderController.createOrder);
router.put('/:id/status', roleCheck(['admin', 'manager']), orderController.updateOrderStatus);

module.exports = router;
