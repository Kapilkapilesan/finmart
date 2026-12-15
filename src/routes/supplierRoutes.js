const express = require('express');
const router = express.Router();
const supplierController = require('../controllers/supplierController');
const authMiddleware = require('../middleware/authMiddleware');
const roleCheck = require('../middleware/roleCheck');

// Auth required
router.use(authMiddleware);

// GET all suppliers - Admin and Manager
router.get('/', supplierController.getAllSuppliers);
router.get('/:id', supplierController.getSupplierById);

// CRUD for suppliers - Admin and Manager
router.post('/', roleCheck(['admin', 'manager']), supplierController.createSupplier);
router.put('/:id', roleCheck(['admin', 'manager']), supplierController.updateSupplier);
router.delete('/:id', roleCheck(['admin', 'manager']), supplierController.deleteSupplier);

module.exports = router;
