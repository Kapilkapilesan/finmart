const db = require('../config/db');
const {
    resolveBranchIdentity,
    getCollectionByBranchCompatibility
} = require('../utils/relationshipUtils');
const { createNotification, NOTIFICATION_TYPES, PRIORITY, ADMIN_ROLES } = require('../utils/notificationHelper');

/**
 * Cash Register Controller
 * 
 * Handles daily cash register entries for branch managers.
 * Each entry contains: date, opening balance, transactions (cash in/out),
 * computed current balance, branch, and status (pending → approved).
 * 
 * Firestore Collection: "cashRegisters"
 */

// ─── CREATE ──────────────────────────────────────────────────────────────────
// POST /api/cash-registers
// Managers create a daily cash register entry with transactions
exports.createCashRegister = async (req, res) => {
    try {
        const user = req.user;
        const { date, opening_balance, current_balance, transactions, branch, branchId, branchName } = req.body;
        const branchIdentity = await resolveBranchIdentity(db, {
            branchId: branchId || user.branchId,
            branchName: branchName || branch || user.branchName || user.branch
        });

        // Server-side balance verification & Validation
        const openBal = parseFloat(opening_balance) || 0;
        if (openBal < 0) {
            return res.status(400).json({ message: 'Opening balance cannot be negative' });
        }

        // Validate each transaction
        for (let i = 0; i < transactions.length; i++) {
            const t = transactions[i];
            if (!t.type || !['in', 'out'].includes(t.type)) {
                return res.status(400).json({ message: `Transaction ${i + 1}: type must be 'in' or 'out'` });
            }
            if (!t.reason || t.reason.trim() === '') {
                return res.status(400).json({ message: `Transaction ${i + 1}: reason/description is required` });
            }
            if (!t.amount || isNaN(parseFloat(t.amount)) || parseFloat(t.amount) <= 0) {
                return res.status(400).json({ message: `Transaction ${i + 1}: amount must be a positive number greater than zero` });
            }
        }

        const totalIn = transactions
            .filter(t => t.type === 'in')
            .reduce((sum, t) => sum + (parseFloat(t.amount) || 0), 0);
        const totalOut = transactions
            .filter(t => t.type === 'out')
            .reduce((sum, t) => sum + (parseFloat(t.amount) || 0), 0);
        
        const computedBalance = openBal + totalIn - totalOut;

        // Ensure stored value is never negative
        if (computedBalance < 0) {
            return res.status(400).json({ 
                message: `Invalid Balance: Total cash out (£${totalOut.toFixed(2)}) exceeds available funds (£${(openBal + totalIn).toFixed(2)}). Final balance cannot be negative.` 
            });
        }


        // Sanitize transaction data for storage
        const cleanTransactions = transactions.map(t => ({
            id: t.id || Math.random().toString(36).substr(2, 9),
            type: t.type,
            reason: t.reason.trim(),
            amount: parseFloat(t.amount).toFixed(2)
        }));

        const registerData = {
            date,
            opening_balance: openBal,
            current_balance: parseFloat(computedBalance.toFixed(2)),
            total_cash_in: parseFloat(totalIn.toFixed(2)),
            total_cash_out: parseFloat(totalOut.toFixed(2)),
            transaction_count: cleanTransactions.length,
            transactions: cleanTransactions,
            branch: branchIdentity.branch,
            branchId: branchIdentity.branchId,
            branchName: branchIdentity.branchName,
            status: 'pending',
            createdBy: user.uid,
            createdByName: user.name || 'Manager',
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
        };

        const docRef = await db.collection('cashRegisters').add(registerData);
        console.log(`✅ Cash register entry created: ${docRef.id} by ${user.name} for ${branchIdentity.branch}`);

        // 🔔 Notify admins: new cash register pending approval
        createNotification({
            type: NOTIFICATION_TYPES.CASH_REGISTER_PENDING,
            title: 'Cash Register Pending Approval',
            message: `${user.name || 'Manager'} submitted a cash register entry for ${branchIdentity.branch} (£${computedBalance.toFixed(2)})`,
            icon: 'cash-outline',
            priority: PRIORITY.HIGH,
            recipientRole: [...ADMIN_ROLES, 'manager'],
            branch: branchIdentity.branch,
            branchId: branchIdentity.branchId || null,
            sourceType: 'cash_register',
            sourceId: docRef.id,
            route: '/manager/cash-register-list',
            createdBy: user.uid,
            createdByName: user.name || 'Manager',
        }).catch(() => {});

        res.status(201).json({ id: docRef.id, ...registerData });
    } catch (error) {
        console.error('Error creating cash register entry:', error);
        res.status(500).json({ message: 'Error creating cash register entry', error: error.message });
    }
};

// ─── GET ALL ─────────────────────────────────────────────────────────────────
// GET /api/cash-registers
// Returns all cash register entries, filtered by branch for managers
exports.getCashRegisters = async (req, res) => {
    try {
        const user = req.user;
        const { branch: queryBranch } = req.query;

        let registers = [];

        // Role-based filtering
        const userRole = (user.role || '').toLowerCase();
        if (userRole === 'manager') {
            const branchId = user.branchId;
            const branchName = user.branchName || user.branch;
            if (branchId || branchName) {
                registers = await getCollectionByBranchCompatibility(db, 'cashRegisters', {
                    branchId,
                    branchName
                });
            } else {
                registers = []; // Explicitly return empty for unassigned manager
            }
        } else if (userRole === 'admin' || userRole === 'sub-admin') {
            const snapshot = await db.collection('cashRegisters').get();
            registers = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
            // Admins can filter by branch via query param
            if (queryBranch) {
                const branchIdentity = await resolveBranchIdentity(db, { branchName: queryBranch });
                registers = registers.filter(r =>
                    (branchIdentity.branchId && r.branchId === branchIdentity.branchId) ||
                    r.branch === branchIdentity.branch ||
                    r.branchName === branchIdentity.branchName
                );
            }
        } else {
            const snapshot = await db.collection('cashRegisters').get();
            registers = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
        }

        registers.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());

        res.status(200).json(registers);
    } catch (error) {
        console.error('Error fetching cash registers:', error);
        res.status(500).json({ message: 'Error fetching cash registers', error: error.message });
    }
};

// ─── GET BY ID ───────────────────────────────────────────────────────────────
// GET /api/cash-registers/:id
exports.getCashRegisterById = async (req, res) => {
    try {
        const doc = await db.collection('cashRegisters').doc(req.params.id).get();
        if (!doc.exists) {
            return res.status(404).json({ message: 'Cash register entry not found' });
        }

        const data = { id: doc.id, ...doc.data() };
        const user = req.user;
        const userRole = (user.role || '').toLowerCase();

        // Managers can only view entries from their branch
        if (userRole === 'manager' &&
            data.branchId !== user.branchId &&
            data.branch !== user.branch &&
            data.branchName !== (user.branchName || user.branch)) {
            return res.status(403).json({ message: 'Access denied: entry belongs to another branch' });
        }

        res.status(200).json(data);
    } catch (error) {
        console.error('Error fetching cash register detail:', error);
        res.status(500).json({ message: 'Error fetching cash register details', error: error.message });
    }
};

// ─── APPROVE ─────────────────────────────────────────────────────────────────
// PUT /api/cash-registers/:id/approve
// Only admins can approve a pending cash register entry
exports.approveCashRegister = async (req, res) => {
    try {
        const { id } = req.params;
        const user = req.user;

        const docRef = db.collection('cashRegisters').doc(id);
        const doc = await docRef.get();

        if (!doc.exists) {
            return res.status(404).json({ message: 'Cash register entry not found' });
        }

        const data = doc.data();

        if (data.status === 'approved') {
            return res.status(400).json({ message: 'This entry has already been approved' });
        }

        await docRef.update({
            status: 'approved',
            approvedBy: user.uid,
            approvedByName: user.name || 'Admin',
            approvedAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
        });

        // 🔔 Notify manager: cash register approved
        createNotification({
            type: NOTIFICATION_TYPES.CASH_REGISTER_APPROVED,
            title: 'Cash Register Approved',
            message: `${user.name || 'Admin'} approved your cash register entry`,
            icon: 'checkmark-circle-outline',
            priority: PRIORITY.MEDIUM,
            recipientId: data.createdBy,
            branch: data.branch,
            branchId: data.branchId || null,
            sourceType: 'cash_register',
            sourceId: id,
            route: '/manager/cash-register-list',
            createdBy: user.uid,
            createdByName: user.name || 'Admin',
        }).catch(() => {});

        console.log(`✅ Cash register ${id} approved by ${user.name}`);
        res.status(200).json({ message: 'Cash register entry approved successfully' });
    } catch (error) {
        console.error('Error approving cash register:', error);
        res.status(500).json({ message: 'Error approving cash register entry', error: error.message });
    }
};

// ─── UPDATE ──────────────────────────────────────────────────────────────────
// PUT /api/cash-registers/:id
// Admins can edit anytime. Managers can only edit if status is pending and date is today.
exports.updateCashRegister = async (req, res) => {
    try {
        const { id } = req.params;
        const user = req.user;
        const { opening_balance, transactions } = req.body;

        const docRef = db.collection('cashRegisters').doc(id);
        const doc = await docRef.get();

        if (!doc.exists) {
            return res.status(404).json({ message: 'Cash register entry not found' });
        }

        const data = doc.data();
        const userRole = (user.role || '').toLowerCase();

        // ─── PERMISSION CHECK ───
        if (userRole === 'manager') {
            // 1. Must belong to their branch
            if (data.branchId !== user.branchId &&
                data.branch !== user.branch &&
                data.branchName !== (user.branchName || user.branch)) {
                return res.status(403).json({ message: 'Access denied: entry belongs to another branch' });
            }
            // 2. Status must be pending
            if (data.status !== 'pending') {
                return res.status(403).json({ message: 'Access denied: Cannot edit approved entries' });
            }
            // 3. Date must be today
            const todayStr = new Date().toLocaleDateString('en-GB', {
                day: '2-digit',
                month: 'long',
                year: 'numeric'
            });
            if (data.date !== todayStr) {
                return res.status(403).json({ message: 'Access denied: Managers can only edit today\'s registry' });
            }
        } else if (userRole !== 'admin' && userRole !== 'super-admin') {
            return res.status(403).json({ message: 'Access denied: Unauthorized role' });
        }

        // ─── VALIDATION & RE-CALCULATION ───
        const openBal = parseFloat(opening_balance) || 0;
        if (openBal < 0) {
            return res.status(400).json({ message: 'Opening balance cannot be negative' });
        }

        for (let i = 0; i < transactions.length; i++) {
            const t = transactions[i];
            if (!t.type || !['in', 'out'].includes(t.type)) {
                return res.status(400).json({ message: `Transaction ${i + 1}: type must be 'in' or 'out'` });
            }
            if (!t.reason || t.reason.trim() === '') {
                return res.status(400).json({ message: `Transaction ${i + 1}: reason is required` });
            }
            if (!t.amount || isNaN(parseFloat(t.amount)) || parseFloat(t.amount) <= 0) {
                return res.status(400).json({ message: `Transaction ${i + 1}: amount must be positive` });
            }
        }

        const totalIn = transactions
            .filter(t => t.type === 'in')
            .reduce((sum, t) => sum + (parseFloat(t.amount) || 0), 0);
        const totalOut = transactions
            .filter(t => t.type === 'out')
            .reduce((sum, t) => sum + (parseFloat(t.amount) || 0), 0);
        
        const computedBalance = openBal + totalIn - totalOut;

        if (computedBalance < 0) {
            return res.status(400).json({ 
                message: `Invalid Balance: Total cash out (£${totalOut.toFixed(2)}) exceeds available funds (£${(openBal + totalIn).toFixed(2)}).` 
            });
        }

        const cleanTransactions = transactions.map(t => ({
            id: t.id || Math.random().toString(36).substr(2, 9),
            type: t.type,
            reason: t.reason.trim(),
            amount: parseFloat(t.amount).toFixed(2)
        }));

        const updateData = {
            opening_balance: openBal,
            current_balance: parseFloat(computedBalance.toFixed(2)),
            total_cash_in: parseFloat(totalIn.toFixed(2)),
            total_cash_out: parseFloat(totalOut.toFixed(2)),
            transaction_count: cleanTransactions.length,
            transactions: cleanTransactions,
            updatedAt: new Date().toISOString()
        };

        await docRef.update(updateData);
        console.log(`✅ Cash register ${id} updated by ${user.name}`);
        res.status(200).json({ id, ...data, ...updateData });

    } catch (error) {
        console.error('Error updating cash register:', error);
        res.status(500).json({ message: 'Error updating cash register', error: error.message });
    }
};

// ─── DELETE ──────────────────────────────────────────────────────────────────
// DELETE /api/cash-registers/:id
// Only admins can delete entries; pending entries only
exports.deleteCashRegister = async (req, res) => {
    try {
        const { id } = req.params;

        const docRef = db.collection('cashRegisters').doc(id);
        const doc = await docRef.get();

        if (!doc.exists) {
            return res.status(404).json({ message: 'Cash register entry not found' });
        }

        const data = doc.data();
        if (data.status === 'approved') {
            return res.status(400).json({ message: 'Cannot delete an approved entry' });
        }

        await docRef.delete();
        console.log(`🗑️ Cash register ${id} deleted`);
        res.status(200).json({ message: 'Cash register entry deleted' });
    } catch (error) {
        console.error('Error deleting cash register:', error);
        res.status(500).json({ message: 'Error deleting cash register entry', error: error.message });
    }
};
