const express = require('express');
const router = express.Router();
const categoryController = require('../controllers/categoryController');
const authMiddleware = require('../middleware/authMiddleware');
const roleCheck = require('../middleware/roleCheck');
const multipartMiddleware = require('../middleware/multipartMiddleware');

// Auth required
router.use(authMiddleware);

// GET all categories
router.get('/', categoryController.getAllCategories);

// GET single category
router.get('/:id', categoryController.getCategoryById);

// Admin and Manager routes
router.post('/', roleCheck(['admin', 'manager']), multipartMiddleware.single('image'), categoryController.createCategory);
router.put('/:id', roleCheck(['admin', 'manager']), multipartMiddleware.single('image'), categoryController.updateCategory);
router.delete('/:id', roleCheck(['admin', 'manager']), categoryController.deleteCategory);

module.exports = router;
