const express = require('express');
const router = express.Router();
const deliveryController = require('../controllers/deliveryController');
const authMiddleware = require('../middleware/authMiddleware');
const roleCheck = require('../middleware/roleCheck');
const upload = require('../middleware/multipartMiddleware');

// Auth required for all routes
router.use(authMiddleware);

// Routes
router.get('/', deliveryController.getAllDeliveries);
router.post('/', roleCheck(['admin', 'manager']), upload.fields([{ name: 'image', maxCount: 1 }, { name: 'pdf', maxCount: 1 }]), deliveryController.createDelivery);
router.get('/:id', deliveryController.getDeliveryById);
router.put('/:id', roleCheck(['admin', 'manager']), upload.fields([{ name: 'image', maxCount: 1 }, { name: 'pdf', maxCount: 1 }]), deliveryController.updateDelivery);
router.put('/:id/approve', roleCheck(['admin', 'manager']), deliveryController.approveDelivery);
router.put('/:id/reject', roleCheck(['admin', 'manager']), deliveryController.rejectDelivery);
router.delete('/:id', roleCheck(['admin']), deliveryController.deleteDelivery);

module.exports = router;
