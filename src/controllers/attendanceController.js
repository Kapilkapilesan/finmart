// src/controllers/attendanceController.js
const db = require('../config/db');
const admin = require('../config/firebase');
const { resolveBranchIdentity } = require('../utils/relationshipUtils');

/**
 * GET /api/attendance/:staffId
 * Get attendance history for a single staff member
 */
exports.getAttendanceHistory = async (req, res) => {
    try {
        const { staffId } = req.params;
        const { month, status } = req.query;

        let query = db.collection('attendance').where('staffId', '==', staffId);

        if (status) {
            query = query.where('status', '==', status);
        }

        const snapshot = await query.get();
        let records = snapshot.docs.map(doc => ({
            id: doc.id,
            ...doc.data()
        }));

        // Filter by month (YYYY-MM)
        if (month) {
            records = records.filter(record => record.date.startsWith(month));
        }

        // Sort records by date descending
        records.sort((a, b) => new Date(b.date) - new Date(a.date));

        res.json(records);
    } catch (error) {
        console.error('Error fetching attendance history:', error);
        res.status(500).json({ message: 'Failed to fetch attendance history.' });
    }
};

/**
 * POST /api/attendance
 * Mark attendance for a staff member
 */
exports.markAttendance = async (req, res) => {
    try {
        const { staffId, date, checkIn, checkOut, status, remarks } = req.body;

        const missing = [];
        if (!staffId) missing.push('staffId');
        if (!date) missing.push('date');
        if (!status) missing.push('status');

        if (missing.length > 0) {
            return res.status(400).json({ message: `Missing required fields: ${missing.join(', ')}` });
        }

        if (checkOut && checkIn) {
            const checkInTime = new Date(`1970-01-01T${checkIn}`);
            const checkOutTime = new Date(`1970-01-01T${checkOut}`);
            if (checkOutTime < checkInTime) {
                return res.status(400).json({ message: 'Check-out time cannot be earlier than check-in time.' });
            }
        }

        const attendanceRef = db.collection('attendance');
        const staffRef = db.collection('users').doc(staffId);
        const staffDoc = await staffRef.get();

        if (!staffDoc.exists) {
            return res.status(404).json({ message: 'Staff member not found.' });
        }

        const staffData = staffDoc.data() || {};
        const isInactiveStaff = staffData.staffStatus === 'Inactive' || staffData.status === 'Inactive';
        if (isInactiveStaff) {
            return res.status(400).json({ message: 'Attendance cannot be marked for inactive staff.' });
        }

        // Check if attendance already exists for this staff on this date
        const existingSnapshot = await attendanceRef
            .where('staffId', '==', staffId)
            .where('date', '==', date)
            .get();

        if (!existingSnapshot.empty) {
            return res.status(400).json({ message: 'Attendance already marked for this date. Please use edit functionality.' });
        }

        const branchIdentity = await resolveBranchIdentity(db, {
            branchId: req.body.branchId || (req.user ? req.user.branchId : null),
            branchName: req.body.branchName || req.body.branch || (req.user ? (req.user.branchName || req.user.branch) : null)
        });

        const newRecord = {
            staffId,
            date,
            checkIn: checkIn || null,
            checkOut: checkOut || null,
            status,
            remarks: remarks || '',
            branch: branchIdentity.branch || req.body.branch || null, // Legacy field
            branchId: branchIdentity.branchId,
            branchName: branchIdentity.branchName,
            createdAt: admin.firestore.FieldValue.serverTimestamp(),
            updatedAt: admin.firestore.FieldValue.serverTimestamp()
        };

        const docRef = await attendanceRef.add(newRecord);

        res.status(201).json({
            message: 'Attendance marked successfully.',
            record: { id: docRef.id, ...newRecord }
        });
    } catch (error) {
        console.error('Error marking attendance:', error);
        res.status(500).json({ message: 'Failed to mark attendance.' });
    }
};

/**
 * PUT /api/attendance/:id
 * Edit attendance record
 */
exports.editAttendance = async (req, res) => {
    try {
        const { id } = req.params;
        const { checkIn, checkOut, status, remarks } = req.body;

        const docRef = db.collection('attendance').doc(id);
        const docInfo = await docRef.get();

        if (!docInfo.exists) {
            return res.status(404).json({ message: 'Attendance record not found.' });
        }

        if (checkOut && checkIn) {
            const checkInTime = new Date(`1970-01-01T${checkIn}`);
            const checkOutTime = new Date(`1970-01-01T${checkOut}`);
            if (checkOutTime < checkInTime) {
                return res.status(400).json({ message: 'Check-out time cannot be earlier than check-in time.' });
            }
        }

        const updateData = {
            updatedAt: admin.firestore.FieldValue.serverTimestamp()
        };

        if (checkIn !== undefined) updateData.checkIn = checkIn;
        if (checkOut !== undefined) updateData.checkOut = checkOut;
        if (status !== undefined) updateData.status = status;
        if (remarks !== undefined) updateData.remarks = remarks;

        await docRef.update(updateData);

        res.json({
            message: 'Attendance updated successfully.',
            record: { id, ...docInfo.data(), ...updateData }
        });
    } catch (error) {
        console.error('Error updating attendance:', error);
        res.status(500).json({ message: 'Failed to update attendance.' });
    }
};
