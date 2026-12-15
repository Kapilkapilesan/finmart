const express = require('express');
const router = express.Router();
const ticketController = require('../controllers/ticketController');
const authMiddleware = require('../middleware/authMiddleware');
const roleCheck = require('../middleware/roleCheck');
const upload = require('../middleware/multipartMiddleware');

router.use(authMiddleware);

// All authenticated users (Admin, Manager) can list and view tickets
router.get('/', ticketController.getTickets);
router.get('/:id', ticketController.getTicketById);

// Creation - specifically for managers based on the request, but admins might need it too
router.post('/', 
    (req, res, next) => { console.log('[TicketRoute] POST /tickets Hit'); next(); },
    roleCheck(['manager', 'admin', 'sub-admin']), 
    upload.fields([
        { name: 'image', maxCount: 1 },
        { name: 'document', maxCount: 1 }
    ]), 
    ticketController.createTicket
);

// Chat messaging
router.post('/:id/messages', ticketController.addMessage);

// Status updates (Admins usually resolve, but managers might close)
router.put('/:id/status', roleCheck(['admin', 'sub-admin', 'manager', 'staff']), ticketController.updateStatus);

// Delete Ticket (Admin and Sub-Admin only)
router.delete('/:id', roleCheck(['admin', 'sub-admin']), ticketController.deleteTicket);

module.exports = router;
