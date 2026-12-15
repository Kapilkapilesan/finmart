const express = require('express');
const router = express.Router();
const ctrl = require('../controllers/cashRegisterController');
const authMiddleware = require('../middleware/authMiddleware');
const roleCheck = require('../middleware/roleCheck');

router.use(authMiddleware);

// List & detail — any authenticated user
router.get('/', ctrl.getCashRegisters);
router.get('/:id', ctrl.getCashRegisterById);

// Create — managers & admins
router.post('/', roleCheck(['manager', 'admin', 'sub-admin']), ctrl.createCashRegister);

// Update — managers & admins
router.put('/:id', roleCheck(['manager', 'admin', 'sub-admin']), ctrl.updateCashRegister);

// Approve — admins only
router.put('/:id/approve', roleCheck(['admin', 'sub-admin']), ctrl.approveCashRegister);

// Delete — admins only, pending entries
router.delete('/:id', roleCheck(['admin', 'sub-admin']), ctrl.deleteCashRegister);

module.exports = router;
