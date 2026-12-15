const admin = require('../config/firebase');
const db = require('../config/db');
const { v4: uuidv4 } = require('uuid');
const storage = admin.storage().bucket();
const { uploadImageToStorage } = require('../utils/storageUtils');
const {
    createNotification,
    createIntermediateNotification,
    NOTIFICATION_TYPES,
    PRIORITY,
    ADMIN_ROLES
} = require('../utils/notificationHelper');

// Create Ticket
exports.createTicket = async (req, res) => {
    try {
        console.log('[Create Ticket] Body:', req.body);
        console.log('[Create Ticket] File:', req.file ? req.file.originalname : 'None');

        const { subject, priority, assignTo, assignedToId, description } = req.body;
        const user = req.user; 
        const files = req.files;

        if (!subject || !priority || !assignTo || !description) {
            console.warn('[Create Ticket] Validation failed. Missing fields:', { 
                subject: !!subject, 
                priority: !!priority, 
                assignTo: !!assignTo, 
                description: !!description 
            });
            return res.status(400).json({ message: 'Missing required fields' });
        }

        // Upload image to Firebase Storage if provided
        let imageUrl = null;
        let documentUrl = null;

        if (files) {
            if (files['image'] && files['image'][0]) {
                try {
                    imageUrl = await uploadImageToStorage(files['image'][0], 'tickets/images');
                } catch (imgError) {
                    console.error('Error uploading ticket image:', imgError);
                }
            }

            if (files['document'] && files['document'][0]) {
                try {
                    documentUrl = await uploadImageToStorage(files['document'][0], 'tickets/documents');
                } catch (docError) {
                    console.error('Error uploading ticket document:', docError);
                }
            }
        }

        // Generate a human-readable ID
        const shortId = Math.floor(1000 + Math.random() * 9000);
        const ticketId = `TKT-${shortId}`;

        // Determine the branch for the ticket
        let ticketBranch = user.branch || 'General';
        
        // If an admin/super-admin creates the ticket and assigns it to a specific user,
        // use the assignee's branch so the ticket shows up in the assignee's branch feed.
        const adminRoles = ['admin', 'super-admin', 'sub-admin'];
        if (adminRoles.includes((user.role || '').toLowerCase()) && assignedToId) {
            try {
                const assigneeDoc = await db.collection('users').doc(assignedToId).get();
                if (assigneeDoc.exists && assigneeDoc.data().branch) {
                    ticketBranch = assigneeDoc.data().branch;
                }
            } catch (err) {
                console.error('[Create Ticket] Error fetching assignee branch:', err);
            }
        }

        const ticketData = {
            ticketId,
            subject,
            priority,
            assignTo, // This will now store the Display Name (e.g., "John Doe - London")
            assignedToId: assignedToId || null,
            description,
            imageUrl,
            documentUrl,
            status: 'Open',
            createdBy: user.uid,
            createdByName: user.name || 'User',
            createdByRole: user.role || 'User',
            branch: ticketBranch,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            messages: [
                {
                    senderId: user.uid,
                    senderName: user.name || 'User',
                    senderRole: user.role || 'User',
                    text: `Ticket Created. Subject: ${subject}\nPriority: ${priority}`,
                    timestamp: new Date().toISOString()
                }
            ]
        };

        const docRef = await db.collection('tickets').add(ticketData);

        // 🔔 Notify: ticket assigned to specific person or admins
        createNotification({
            type: NOTIFICATION_TYPES.TICKET_CREATED,
            title: `New Ticket ${ticketId}`,
            message: `${user.name || 'User'} created a ${priority} priority ticket: "${subject}"`,
            icon: 'ticket-outline',
            priority: priority === 'High' ? PRIORITY.HIGH : PRIORITY.MEDIUM,
            recipientId: assignedToId || null,
            recipientRole: assignedToId ? [] : [...ADMIN_ROLES, 'manager'],
            branch: ticketData.branch,
            sourceType: 'ticket',
            sourceId: docRef.id,
            route: `/ticket-chat?id=${docRef.id}`,
            createdBy: user.uid,
            createdByName: user.name || 'User',
        }).catch(() => {});

        res.status(201).json({ id: docRef.id, ...ticketData });
    } catch (error) {
        console.error('Error creating ticket:', error);
        res.status(500).json({ message: 'Error creating ticket', error: error.message });
    }
};

// Get All Tickets (filtered by branch/role)
exports.getTickets = async (req, res) => {
    try {
        const user = req.user;
        const snapshot = await db.collection('tickets').get();
        let tickets = [];
        
        snapshot.forEach(doc => {
            tickets.push({ id: doc.id, ...doc.data() });
        });

        // Filter logic (Case-insensitive)
        const userRole = user.role?.toLowerCase();
        if (userRole === 'manager' || userRole === 'staff') {
            tickets = tickets.filter(t => 
                t.branch === user.branch || 
                t.createdBy === user.uid || 
                t.assignedToId === user.uid
            );
        }
        
        // Sort by createdAt descending
        tickets.sort((a, b) => {
            return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
        });

        res.status(200).json(tickets);
    } catch (error) {
        console.error('Error fetching tickets:', error);
        res.status(500).json({ message: 'Error fetching tickets', error: error.message });
    }
};

// Get Ticket By ID
exports.getTicketById = async (req, res) => {
    try {
        const doc = await db.collection('tickets').doc(req.params.id).get();
        if (!doc.exists) {
            return res.status(404).json({ message: 'Ticket not found' });
        }
        res.status(200).json({ id: doc.id, ...doc.data() });
    } catch (error) {
        console.error('Error fetching ticket detail:', error);
        res.status(500).json({ message: 'Error fetching ticket details', error: error.message });
    }
};

// Add Message (Chat)
exports.addMessage = async (req, res) => {
    try {
        const { text } = req.body;
        const { id } = req.params;
        const user = req.user;

        if (!text) {
            return res.status(400).json({ message: 'Message text is required' });
        }

        const ticketRef = db.collection('tickets').doc(id);
        const doc = await ticketRef.get();

        if (!doc.exists) {
            return res.status(404).json({ message: 'Ticket not found' });
        }

        if (doc.data().status === 'Closed' || doc.data().status === 'Resolved') {
            return res.status(403).json({ message: 'Cannot send messages to a closed conversation' });
        }

        const newMessage = {
            senderId: user.uid,
            senderName: user.name || 'User',
            senderRole: user.role || 'User',
            text,
            timestamp: new Date().toISOString()
        };

        let updates = {
            messages: [...doc.data().messages, newMessage],
            updatedAt: new Date().toISOString()
        };

        // Automatically update status to 'In Progress' if it was 'Open'
        // and the message is from someone other than the creator (presumably the assignee or admin)
        if (doc.data().status === 'Open' && user.uid !== doc.data().createdBy) {
            updates.status = 'In Progress';
            console.log(`[Add Message] Auto-updating ticket ${id} status to In Progress`);
        }

        await ticketRef.update(updates);

        // 🔔 Notify: new message on ticket
        const ticketData = doc.data();
        const recipientUid = user.uid === ticketData.createdBy
            ? ticketData.assignedToId
            : ticketData.createdBy;
        createIntermediateNotification({
            type: NOTIFICATION_TYPES.TICKET_MESSAGE,
            title: `New reply on ${ticketData.ticketId || 'Ticket'}`,
            message: `${user.name || 'User'}: ${text.substring(0, 80)}${text.length > 80 ? '...' : ''}`,
            icon: 'chatbubble-outline',
            priority: PRIORITY.MEDIUM,
            recipientId: recipientUid || null,
            recipientRole: recipientUid ? [] : [...ADMIN_ROLES, 'manager'],
            branch: ticketData.branch || null,
            sourceType: 'ticket',
            sourceId: id,
            route: `/ticket-chat?id=${id}`,
            createdBy: user.uid,
            createdByName: user.name || 'User',
        }).catch(() => {});

        res.status(200).json(newMessage);
    } catch (error) {
        console.error('Error adding message:', error);
        res.status(500).json({ message: 'Error adding message', error: error.message });
    }
};

// Update Ticket Status
exports.updateStatus = async (req, res) => {
    try {
        const { status } = req.body;
        const { id } = req.params;
        const user = req.user;

        if (!['Open', 'In Progress', 'Finished', 'Closed', 'Resolved'].includes(status)) {
            return res.status(400).json({ message: 'Invalid status' });
        }

        const ticketRef = db.collection('tickets').doc(id);
        const doc = await ticketRef.get();

        if (!doc.exists) {
            return res.status(404).json({ message: 'Ticket not found' });
        }

        const updates = {
            status,
            updatedAt: new Date().toISOString()
        };

        // Add a system message for status changes
        if (status === 'Closed' || status === 'Resolved' || status === 'Finished') {
            const systemMessage = {
                senderId: 'system',
                senderName: 'System',
                senderRole: 'System',
                text: `Conversation finished. Status updated to ${status} by ${user.name || 'User'}.`,
                timestamp: new Date().toISOString()
            };
            updates.messages = [...doc.data().messages, systemMessage];
        }

        await ticketRef.update(updates);

        // 🔔 Notify: ticket status changed
        const ticketData = doc.data();
        const recipientUid = user.uid === ticketData.createdBy
            ? ticketData.assignedToId
            : ticketData.createdBy;
        createIntermediateNotification({
            type: NOTIFICATION_TYPES.TICKET_STATUS_CHANGED,
            title: `Ticket ${ticketData.ticketId || ''} ${status}`,
            message: `${user.name || 'User'} changed status to ${status}`,
            icon: status === 'Resolved' || status === 'Finished' ? 'checkmark-circle-outline' : 'ticket-outline',
            priority: PRIORITY.MEDIUM,
            recipientId: recipientUid || null,
            recipientRole: recipientUid ? [] : [...ADMIN_ROLES, 'manager'],
            branch: ticketData.branch || null,
            sourceType: 'ticket',
            sourceId: id,
            route: `/ticket-chat?id=${id}`,
            createdBy: user.uid,
            createdByName: user.name || 'User',
        }).catch(() => {});

        res.status(200).json({ message: `Ticket status updated to ${status}` });
    } catch (error) {
        console.error('Error updating status:', error);
        res.status(500).json({ message: 'Error updating ticket status', error: error.message });
    }
};
// Delete Ticket
exports.deleteTicket = async (req, res) => {
    try {
        const { id } = req.params;
        const ticketRef = db.collection('tickets').doc(id);
        const doc = await ticketRef.get();

        if (!doc.exists) {
            return res.status(404).json({ message: 'Ticket not found' });
        }

        const ticketData = doc.data();
        const { status, createdAt } = ticketData;

        // Condition 1: Status must be Finished or Closed
        if (status !== 'Finished' && status !== 'Closed') {
            return res.status(400).json({ 
                message: 'Only tickets with "Finished" or "Closed" status can be deleted.' 
            });
        }

        // Condition 2: Date must be before the current month
        const ticketDate = new Date(createdAt);
        const now = new Date();
        const startOfCurrentMonth = new Date(now.getFullYear(), now.getMonth(), 1);

        if (ticketDate >= startOfCurrentMonth) {
            return res.status(400).json({ 
                message: 'Only tickets from previous months can be deleted.' 
            });
        }

        // Proceed with deletion
        await ticketRef.delete();

        res.status(200).json({ message: 'Ticket deleted successfully' });
    } catch (error) {
        console.error('Error deleting ticket:', error);
        res.status(500).json({ message: 'Error deleting ticket', error: error.message });
    }
};
