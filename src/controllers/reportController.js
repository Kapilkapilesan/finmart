const db = require('../config/db');
const { resolveBranchIdentity, getCollectionByBranchCompatibility } = require('../utils/relationshipUtils');

const getUserDisplayName = (user = {}, fallback = '') => {
    const fullName = `${user.firstName || ''} ${user.lastName || ''}`.trim();
    return fullName || user.displayName || user.name || user.email || fallback;
};

// Helper for branch filtering
const applyBranchFilter = async (db, collectionName, user, queryBranchId, queryBranchName, dateField = 'createdAt', startDate, endDate) => {
    let docs = [];
    const userRole = (user.role || '').toLowerCase();
    
    // Authorization
    if (userRole === 'manager' || userRole === 'staff') {
        const branchId = user.branchId;
        const branchName = user.branchName || user.branch;
        if (branchId || branchName) {
            docs = await getCollectionByBranchCompatibility(db, collectionName, {
                branchId,
                branchName
            });
        } else {
            docs = []; // Explicitly return empty for unassigned managers/staff
        }
    } else {
        let query = db.collection(collectionName);
        if (queryBranchId || queryBranchName) {
            const branchIdentity = await resolveBranchIdentity(db, { branchId: queryBranchId, branchName: queryBranchName });
            if (branchIdentity.branchId) {
                query = query.where('branchId', '==', branchIdentity.branchId);
            } else if (branchIdentity.branchName) {
                query = query.where('branchName', '==', branchIdentity.branchName);
            } else if (branchIdentity.branch) {
                query = query.where('branch', '==', branchIdentity.branch);
            }
        }
        
        const snapshot = await query.get();
        snapshot.forEach(doc => docs.push({ id: doc.id, ...doc.data() }));
    }

    // Date filtering (in-memory to avoid missing index errors)
    if (startDate || endDate) {
        // Use exact boundaries provided by the client
        const startTimestamp = startDate ? new Date(startDate).getTime() : 0;
        const endTimestamp = endDate ? new Date(endDate).getTime() : Infinity;

        docs = docs.filter(doc => {
            const docDateStr = doc[dateField];
            let docTimestamp = 0;
            
            if (docDateStr) {
                if (typeof docDateStr === 'string') docTimestamp = new Date(docDateStr).getTime();
                else if (docDateStr.toDate) docTimestamp = docDateStr.toDate().getTime();
                else if (docDateStr._seconds) docTimestamp = docDateStr._seconds * 1000;
            }
            
            return docTimestamp >= startTimestamp && docTimestamp <= endTimestamp;
        });
    }

    // Sort descending by date
    docs.sort((a, b) => {
        const docDateStrA = a[dateField];
        const docDateStrB = b[dateField];
        let docTimestampA = 0;
        let docTimestampB = 0;

        if (docDateStrA) {
            if (typeof docDateStrA === 'string') docTimestampA = new Date(docDateStrA).getTime();
            else if (docDateStrA.toDate) docTimestampA = docDateStrA.toDate().getTime();
            else if (docDateStrA._seconds) docTimestampA = docDateStrA._seconds * 1000;
        }
        if (docDateStrB) {
            if (typeof docDateStrB === 'string') docTimestampB = new Date(docDateStrB).getTime();
            else if (docDateStrB.toDate) docTimestampB = docDateStrB.toDate().getTime();
            else if (docDateStrB._seconds) docTimestampB = docDateStrB._seconds * 1000;
        }

        return docTimestampB - docTimestampA;
    });

    return docs;
};

// GET /api/reports/summary
exports.getSummary = async (req, res) => {
    try {
        const { branchId, branchName, startDate, endDate } = req.query;
        const user = req.user;

        const [
            forms,
            scratchCardSales,
            scratchCardProfiles,
            tasks,
            deliveries,
            cashRegisters,
            attendance
        ] = await Promise.all([
            applyBranchFilter(db, 'form_submissions', user, branchId, branchName, 'createdAt', startDate, endDate),
            applyBranchFilter(db, 'scratch_card_sales', user, branchId, branchName, 'soldAt', startDate, endDate),
            applyBranchFilter(db, 'scratch_card_profiles', user, branchId, branchName, 'createdAt', null, null), // Stock profiles are not date bound
            applyBranchFilter(db, 'tasks', user, branchId, branchName, 'createdAt', startDate, endDate),
            applyBranchFilter(db, 'deliveries', user, branchId, branchName, 'order_date', startDate, endDate),
            applyBranchFilter(db, 'cashRegisters', user, branchId, branchName, 'createdAt', startDate, endDate),
            applyBranchFilter(db, 'attendance', user, branchId, branchName, 'date', startDate, endDate)
        ]);

        const isApprovedStatus = (status = '') => ['approved', 'approve'].includes(status.toString().toLowerCase());
        const isRejectedStatus = (status = '') => ['rejected', 'reject', 'declined'].includes(status.toString().toLowerCase());

        const formsStats = {
            totalSubmitted: forms.length,
            approved: forms.filter(form => isApprovedStatus(form.status || form.reviewStatus)).length,
            pendingReview: forms.filter(form => !isApprovedStatus(form.status || form.reviewStatus) && !isRejectedStatus(form.status || form.reviewStatus)).length
        };

        // Calculate remaining stock based on date context
        let remainingStock;
        if (endDate) {
            // Get ALL sales up to endDate to compute stock at that point in time
            const allSalesUpToEnd = await applyBranchFilter(db, 'scratch_card_sales', user, branchId, branchName, 'soldAt', null, endDate);
            const soldByProfile = {};
            allSalesUpToEnd.forEach(sale => {
                soldByProfile[sale.profileId] = (soldByProfile[sale.profileId] || 0) + (sale.quantitySold || 0);
            });

            // Only include profiles that existed by the endDate
            const endTimestamp = new Date(endDate).getTime();
            remainingStock = scratchCardProfiles.reduce((acc, p) => {
                let profileCreatedAt = 0;
                if (p.createdAt) {
                    if (p.createdAt.toDate) profileCreatedAt = p.createdAt.toDate().getTime();
                    else if (p.createdAt._seconds) profileCreatedAt = p.createdAt._seconds * 1000;
                    else if (typeof p.createdAt === 'string') profileCreatedAt = new Date(p.createdAt).getTime();
                }
                // Skip profiles created after the selected end date
                if (profileCreatedAt > endTimestamp) return acc;

                const soldUpToEnd = soldByProfile[p.id] || 0;
                return acc + Math.max(0, p.totalCount - soldUpToEnd);
            }, 0);
        } else {
            // No date filter: show current live remaining stock
            remainingStock = scratchCardProfiles.filter(p => p.status === 'active').reduce((acc, p) => acc + (p.totalCount - (p.totalSold || 0)), 0);
        }

        const scratchCardsStats = {
            cardsSold: scratchCardSales.reduce((acc, sale) => acc + (sale.quantitySold || 0), 0),
            totalRevenue: scratchCardSales.reduce((acc, sale) => acc + (sale.dailyRevenue || 0), 0),
            remainingStock
        };

        const tasksStats = {
            assigned: tasks.length,
            completed: tasks.filter(t => {
                if (t.type === 'One Time') {
                    return t.status === 'Complete' || t.status === 'Approved';
                }
                if (t.assignments && Array.isArray(t.assignments)) {
                    for (const assignment of t.assignments) {
                        if (assignment.dailyStatus) {
                            for (const status of Object.values(assignment.dailyStatus)) {
                                if (status === 'Complete' || status === 'Approved') return true;
                            }
                        }
                    }
                }
                return false;
            }).length,
            inProgress: tasks.filter(t => t.status === 'In Progress').length,
            pending: tasks.filter(t => t.status === 'Pending').length,
            overdue: tasks.filter(t => {
                if (t.status === 'Complete' || t.status === 'Approved') return false;
                if (t.type === 'One Time' && t.date) {
                    const taskDate = new Date(t.date);
                    const today = new Date();
                    today.setHours(0, 0, 0, 0);
                    return taskDate < today;
                }
                return false;
            }).length
        };

        const deliveriesStats = {
            pending: deliveries.filter(d => d.status === 'pending').length,
            completed: deliveries.filter(d => d.status === 'approved' || d.status === 'completed').length,
            issues: deliveries.filter(d => d.status === 'rejected' || d.status === 'issues').length
        };

        const cashRegisterStats = {
            totalCashIn: cashRegisters.reduce((acc, cr) => acc + (cr.total_cash_in || 0), 0),
            totalCashOut: cashRegisters.reduce((acc, cr) => acc + (cr.total_cash_out || 0), 0),
            netBalance: cashRegisters.reduce((acc, cr) => acc + (cr.current_balance || 0), 0)
        };

        const attendanceStats = {
            totalRecords: attendance.length,
            present: attendance.filter(a => a.status === 'Present').length,
            absent: attendance.filter(a => a.status === 'Absent').length,
            late: attendance.filter(a => a.status === 'Late').length
        };

        res.status(200).json({
            forms: formsStats,
            scratchCards: scratchCardsStats,
            tasks: tasksStats,
            deliveries: deliveriesStats,
            cashRegister: cashRegisterStats,
            attendance: attendanceStats
        });

    } catch (error) {
        console.error('Error fetching report summary:', error);
        res.status(500).json({ message: 'Error fetching report summary', error: error.message });
    }
};

// GET /api/reports/details/:category
exports.getDetails = async (req, res) => {
    try {
        const { category } = req.params;
        const { branchId, branchName, startDate, endDate } = req.query;
        const user = req.user;

        let data = [];

        switch (category) {
            case 'forms':
                data = await applyBranchFilter(db, 'form_submissions', user, branchId, branchName, 'createdAt', startDate, endDate);
                break;
            case 'scratch-cards':
                data = await applyBranchFilter(db, 'scratch_card_sales', user, branchId, branchName, 'soldAt', startDate, endDate);
                // Attach remainingCards from profiles
                const profilesSnapshot = await db.collection('scratch_card_profiles').get();
                const profiles = {};
                profilesSnapshot.docs.forEach(doc => {
                    profiles[doc.id] = doc.data();
                });
                data = data.map(sale => {
                    const profile = profiles[sale.profileId];
                    let remainingCards = 0;
                    if (profile) {
                        remainingCards = profile.totalCount - (profile.totalSold || 0);
                    }
                    return { ...sale, remainingCards };
                });
                break;
            case 'tasks':
                data = await applyBranchFilter(db, 'tasks', user, branchId, branchName, 'createdAt', startDate, endDate);
                const taskStaffIds = new Set();
                data.forEach(task => {
                    (task.assignments || []).forEach(assignment => {
                        if (assignment.staffId) taskStaffIds.add(String(assignment.staffId));
                    });
                });

                if (taskStaffIds.size > 0) {
                    const staffById = {};
                    await Promise.all(Array.from(taskStaffIds).map(async staffId => {
                        const staffDoc = await db.collection('users').doc(staffId).get();
                        if (staffDoc.exists) {
                            staffById[staffId] = getUserDisplayName(staffDoc.data(), `Staff ${staffId}`);
                        }
                    }));

                    data = data.map(task => ({
                        ...task,
                        assignments: (task.assignments || []).map(assignment => ({
                            ...assignment,
                            name: assignment.name || assignment.staffName || staffById[String(assignment.staffId)] || assignment.staffId
                        }))
                    }));
                }
                break;
            case 'deliveries':
                data = await applyBranchFilter(db, 'deliveries', user, branchId, branchName, 'order_date', startDate, endDate);
                break;
            case 'cash-register':
                data = await applyBranchFilter(db, 'cashRegisters', user, branchId, branchName, 'createdAt', startDate, endDate);
                break;
            case 'attendance':
                data = await applyBranchFilter(db, 'attendance', user, branchId, branchName, 'date', startDate, endDate);
                // Fetch staff details to attach staff names
                const usersSnapshot = await db.collection('users').get();
                const users = {};
                usersSnapshot.docs.forEach(doc => {
                    const ud = doc.data();
                    users[doc.id] = `${ud.firstName || ''} ${ud.lastName || ''}`.trim();
                });
                data = data.map(att => ({
                    ...att,
                    staffName: users[att.staffId] || att.staffName || 'Unknown Staff'
                }));
                break;
            default:
                return res.status(400).json({ message: 'Invalid report category' });
        }

        res.status(200).json(data);

    } catch (error) {
        console.error(`Error fetching ${req.params.category} report details:`, error);
        res.status(500).json({ message: `Error fetching details`, error: error.message });
    }
};
