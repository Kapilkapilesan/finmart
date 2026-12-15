const express = require('express');
const router = express.Router();
const scratchCardController = require('../controllers/scratchCardController');
const authMiddleware = require('../middleware/authMiddleware');

router.use(authMiddleware);

router.get('/', scratchCardController.getAllProfiles);
router.post('/', scratchCardController.createProfile);
router.get('/:id', scratchCardController.getProfileById);
router.post('/:id/series', scratchCardController.addSeries);
router.post('/:id/sell', scratchCardController.sellCards);
router.get('/:id/sales', scratchCardController.getSalesHistory);
router.delete('/:id', scratchCardController.deleteProfile);
router.put('/:id', scratchCardController.updateProfile);
router.put('/:id/deactivate', scratchCardController.deactivateProfile);

module.exports = router;
