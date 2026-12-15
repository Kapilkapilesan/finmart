const express = require('express');
const router = express.Router();
const productController = require('../controllers/productController');
const authMiddleware = require('../middleware/authMiddleware');
const roleCheck = require('../middleware/roleCheck');
const multipartMiddleware = require('../middleware/multipartMiddleware');

// All product routes require a logged-in user
router.use(authMiddleware);

// GET all products - Admin and Manager
router.get('/', productController.getAllProducts);

// GET single product details - Admin and Manager
router.get('/:id', productController.getProductById);

// CREATE new product - Admin and Manager
router.post('/', roleCheck(['admin', 'manager']), multipartMiddleware.single('image'), productController.createProduct);

// UPDATE product details - Admin and Manager
router.put('/:id', roleCheck(['admin', 'manager']), multipartMiddleware.single('image'), productController.updateProduct);

// DELETE product - Admin and Manager
router.delete('/:id', roleCheck(['admin', 'manager']), productController.deleteProduct);

module.exports = router;
