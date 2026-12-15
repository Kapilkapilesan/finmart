const express = require('express');
const router = express.Router();
const branchController = require('../controllers/branchController');
const authMiddleware = require('../middleware/authMiddleware');
const upload = require('../middleware/multipartMiddleware');
const roleCheck = require('../middleware/roleCheck');
const activeUserCheck = require('../middleware/activeUserCheck');

router.use(authMiddleware);

router.get('/', branchController.getAllBranches);
router.get('/:id', branchController.getBranchById);
router.post('/', activeUserCheck, roleCheck(['admin', 'sub-admin']), upload.single('image'), branchController.createBranch);
router.put('/:id', activeUserCheck, roleCheck(['admin', 'sub-admin']), upload.single('image'), branchController.updateBranch);
router.delete('/:id', activeUserCheck, roleCheck(['admin', 'sub-admin']), branchController.deleteBranch);

module.exports = router;
