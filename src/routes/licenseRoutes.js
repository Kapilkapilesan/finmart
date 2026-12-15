const express = require('express');
const router = express.Router();
const licenseController = require('../controllers/licenseController');
const authMiddleware = require('../middleware/authMiddleware');
const upload = require('../middleware/multipartMiddleware');

router.use(authMiddleware);

router.get('/', licenseController.getAllLicenses);
router.post('/', upload.fields([
    { name: 'image', maxCount: 1 },
    { name: 'document', maxCount: 1 }
]), licenseController.createLicense);
router.put('/:id', upload.fields([
    { name: 'image', maxCount: 1 },
    { name: 'document', maxCount: 1 }
]), licenseController.updateLicense);
router.delete('/:id', licenseController.deleteLicense);

module.exports = router;
