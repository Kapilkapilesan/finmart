const express = require('express');
const router = express.Router();
const formController = require('../controllers/formController');
const verifyToken = require('../middleware/authMiddleware');

// Public or protected based on your needs, keeping it protected for now
router.use(verifyToken);

router.get('/', formController.getForms);
router.get('/pending-must-fill', formController.getPendingMustFillForms);
router.get('/:id', formController.getFormById);
router.post('/', formController.createForm);
router.put('/:id', formController.updateForm);
router.delete('/:id', formController.deleteForm);

// Form Submissions
router.post('/submit', formController.submitFormResponse);
router.get('/submissions/all', formController.getFormSubmissions);

module.exports = router;
