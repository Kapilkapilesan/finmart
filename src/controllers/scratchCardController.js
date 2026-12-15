const admin = require('../config/firebase');
const db = require('../config/db');
const {
    resolveBranchIdentity,
    getCollectionByBranchCompatibility
} = require('../utils/relationshipUtils');

/**
 * Helper to format serial number with padding
 * e.g., prefix: 'CN', num: 55, target length 4 -> 'CN0055'
 */
const formatSerial = (prefix, num) => {
    return `${prefix}${String(num).padStart(4, '0')}`;
};

/**
 * GET /api/scratch-cards
 * Fetch scratch card profiles (assigned cards)
 * Admins see all, Managers see only their branch
 */
exports.getAllProfiles = async (req, res) => {
    try {
        const { branch } = req.user || {};
        const sanitizedBranch = (branch || '').trim();
        let profiles;

        const role = req.user?.role?.toLowerCase();
        const isAdmin = role === 'admin' || role === 'super-admin' || role === 'sub-admin';

        if (isAdmin) {
            const snapshot = await db.collection('scratch_card_profiles').get();
            profiles = snapshot.docs.map(doc => ({
                id: doc.id,
                ...doc.data()
            }));
        } else {
            const branchId = req.user?.branchId;
            const branchName = req.user?.branchName || req.user?.branch;

            if (branchId || branchName) {
                profiles = await getCollectionByBranchCompatibility(db, 'scratch_card_profiles', {
                    branchId,
                    branchName
                });
            } else {
                profiles = []; // Explicitly return empty for unassigned managers/staff
            }
        }

        profiles.sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));

        // Fetch and attach series details (prefix, start, end)
        const profileIds = profiles.map(p => p.id);
        let series = [];
        if (profileIds.length > 0) {
            const chunks = [];
            for (let i = 0; i < profileIds.length; i += 30) {
                chunks.push(profileIds.slice(i, i + 30));
            }
            const promises = chunks.map(chunk => 
                db.collection('scratch_card_series')
                    .where('profileId', 'in', chunk)
                    .get()
            );
            const snapshots = await Promise.all(promises);
            snapshots.forEach(snapshot => {
                snapshot.docs.forEach(doc => {
                    series.push(doc.data());
                });
            });
        }

        const enrichedProfiles = profiles.map(p => {
            const profileSeries = series.filter(s => s.profileId === p.id);
            // Default to the active series, or the first series
            let activeSer = profileSeries.find(s => s.status === 'active') || profileSeries[0];
            if (activeSer) {
                return {
                    ...p,
                    serialPrefix: p.serialPrefix || activeSer.serialPrefix,
                    serialStart: p.serialStart !== undefined ? p.serialStart : activeSer.serialStart,
                    serialEnd: p.serialEnd !== undefined ? p.serialEnd : activeSer.serialEnd,
                };
            }
            return p;
        });

        res.json(enrichedProfiles);
    } catch (error) {
        console.error('Error fetching scratch cards:', error);
        res.status(500).json({ message: 'Failed to fetch scratch cards: ' + error.message });
    }
};

/**
 * POST /api/scratch-cards
 * Create a new scratch card profile and assign to one or more branches
 * Admin only
 */
exports.createProfile = async (req, res) => {
    try {
        const userRole = (req.user.role || '').toLowerCase();
        if (userRole !== 'admin' && userRole !== 'super-admin' && userRole !== 'sub-admin') {
            return res.status(403).json({ message: 'Unauthorized. Only admins can create profiles.' });
        }

        const {
            cardName,
            provider,
            price,
            startDate,
            endDate,
            branches, // Array of branch names
            serialPrefix,
            serialStart,
            serialEnd
        } = req.body;

        if (!cardName || !price || !branches || !branches.length || !serialPrefix) {
            return res.status(400).json({ message: 'Missing required fields.' });
        }

        const batch = db.batch();
        const createdProfiles = [];

        for (const branchInput of branches) {
            const branchIdentity = await resolveBranchIdentity(db, {
                branchId: typeof branchInput === 'object' ? branchInput.branchId || branchInput.id : null,
                branchName: typeof branchInput === 'object' ? branchInput.branchName || branchInput.name || branchInput.branch : branchInput
            });
            const totalCount = Number(serialEnd) - Number(serialStart) + 1;
            const profileRef = db.collection('scratch_card_profiles').doc();
            const profileData = {
                cardName,
                provider: provider || '',
                price: Number(price),
                startDate: startDate || '',
                endDate: endDate || '',
                branch: branchIdentity.branch,
                branchId: branchIdentity.branchId,
                branchName: branchIdentity.branchName,
                status: 'active',
                totalSold: 0,
                totalCount: totalCount,
                totalRevenue: 0,
                serialPrefix,
                serialStart: Number(serialStart),
                serialEnd: Number(serialEnd),
                createdAt: admin.firestore.FieldValue.serverTimestamp(),
                createdBy: req.user.email
            };

            batch.set(profileRef, profileData);

            // Create initial series
            const seriesRef = db.collection('scratch_card_series').doc();

            batch.set(seriesRef, {
                profileId: profileRef.id,
                branch: branchIdentity.branch,
                branchId: branchIdentity.branchId,
                branchName: branchIdentity.branchName,
                serialPrefix,
                serialStart: Number(serialStart),
                serialEnd: Number(serialEnd),
                currentPosition: Number(serialStart),
                totalCount,
                soldCount: 0,
                status: 'active',
                createdAt: admin.firestore.FieldValue.serverTimestamp()
            });

            createdProfiles.push({ id: profileRef.id, ...profileData });
        }

        await batch.commit();

        res.status(201).json({
            message: `Created profiles for ${branches.length} branches.`,
            profiles: createdProfiles
        });

    } catch (error) {
        console.error('Error creating scratch card profile:', error);
        res.status(500).json({ message: 'Failed to create scratch card profile.' });
    }
};

/**
 * GET /api/scratch-cards/:id
 * Get detail of a profile including series
 */
exports.getProfileById = async (req, res) => {
    try {
        const { id } = req.params;
        const profileDoc = await db.collection('scratch_card_profiles').doc(id).get();

        if (!profileDoc.exists) {
            return res.status(404).json({ message: 'Profile not found.' });
        }

        // Authorization check for managers
        if (req.user.role === 'manager' &&
            profileDoc.data().branchId !== req.user.branchId &&
            profileDoc.data().branch !== req.user.branch &&
            profileDoc.data().branchName !== (req.user.branchName || req.user.branch)) {
            return res.status(403).json({ message: 'Access denied.' });
        }

        let seriesSnapshot;
        try {
            seriesSnapshot = await db.collection('scratch_card_series')
                .where('profileId', '==', id)
                .orderBy('createdAt', 'desc')
                .get();
        } catch (indexErr) {
            console.warn(`⚠️ Firestore index missing for scratch_card_series (profileId + createdAt). Falling back to unordered query for profile: ${id}`);
            seriesSnapshot = await db.collection('scratch_card_series')
                .where('profileId', '==', id)
                .get();
        }

        const series = seriesSnapshot.docs.map(doc => ({
            id: doc.id,
            ...doc.data()
        }));

        res.json({
            ...profileDoc.data(),
            id: profileDoc.id,
            series
        });

    } catch (error) {
        console.error('Error fetching profile detail:', error);
        res.status(500).json({ message: 'Failed to fetch profile detail.' });
    }
};

/**
 * POST /api/scratch-cards/:id/series
 * Add a new series to a profile
 * Admin or Manager (own branch only)
 */
exports.addSeries = async (req, res) => {
    try {
        const { id } = req.params;
        const { serialPrefix, serialStart, serialEnd, startDate, endDate } = req.body;

        const profileRef = db.collection('scratch_card_profiles').doc(id);
        const profileDoc = await profileRef.get();

        if (!profileDoc.exists) {
            return res.status(404).json({ message: 'Profile not found.' });
        }

        // Branch authorization
        if (req.user.role === 'manager' &&
            profileDoc.data().branchId !== req.user.branchId &&
            profileDoc.data().branch !== req.user.branch &&
            profileDoc.data().branchName !== (req.user.branchName || req.user.branch)) {
            return res.status(403).json({ message: 'Unauthorized.' });
        }

        // Validate scratch cards amount is > 0
        const totalCount = Number(serialEnd) - Number(serialStart) + 1;
        if (isNaN(totalCount) || totalCount <= 0) {
            return res.status(400).json({ message: 'Scratch cards amount must be greater than 0.' });
        }

        const batch = db.batch();

        // 1. Create a NEW profile doc (cloned from the old one, but active)
        const newProfileRef = db.collection('scratch_card_profiles').doc();
        const oldProfileData = profileDoc.data();

        const newProfileData = {
            cardName: oldProfileData.cardName,
            provider: oldProfileData.provider || '',
            price: Number(oldProfileData.price),
            branch: oldProfileData.branch,
            branchId: oldProfileData.branchId || null,
            branchName: oldProfileData.branchName || null,
            status: 'active',
            totalSold: 0,
            totalCount: totalCount,
            totalRevenue: 0,
            startDate: startDate || '',
            endDate: endDate || '',
            serialPrefix,
            serialStart: Number(serialStart),
            serialEnd: Number(serialEnd),
            createdAt: admin.firestore.FieldValue.serverTimestamp(),
            createdBy: req.user.email
        };

        batch.set(newProfileRef, newProfileData);

        // 2. Add new series linked to the new profile
        const seriesRef = db.collection('scratch_card_series').doc();

        batch.set(seriesRef, {
            profileId: newProfileRef.id,
            branch: oldProfileData.branch,
            branchId: oldProfileData.branchId || null,
            branchName: oldProfileData.branchName || null,
            serialPrefix,
            serialStart: Number(serialStart),
            serialEnd: Number(serialEnd),
            currentPosition: Number(serialStart),
            totalCount,
            soldCount: 0,
            status: 'active',
            createdAt: admin.firestore.FieldValue.serverTimestamp()
        });

        // 3. Deactivate existing series for the old profile
        const activeSeriesSnapshot = await db.collection('scratch_card_series')
            .where('profileId', '==', id)
            .where('status', '==', 'active')
            .get();

        activeSeriesSnapshot.docs.forEach(doc => {
            batch.update(doc.ref, { status: 'sold_out' });
        });

        // 4. Force old profile status to sold_out explicitly
        batch.update(profileRef, { status: 'sold_out' });

        await batch.commit();

        res.status(201).json({ message: 'New series added successfully.' });

    } catch (error) {
        console.error('Error adding series:', error);
        res.status(500).json({ message: 'Failed to add series.' });
    }
};

/**
 * POST /api/scratch-cards/:id/sell
 * Record a sale and update inventory
 * Manager only
 */
exports.sellCards = async (req, res) => {
    try {
        const { id } = req.params;
        const { quantity, saleDate } = req.body; // quantity to sell

        if (!quantity || quantity <= 0) {
            return res.status(400).json({ message: 'Invalid quantity.' });
        }

        const profileRef = db.collection('scratch_card_profiles').doc(id);
        const profileDoc = await profileRef.get();

        if (!profileDoc.exists) {
            return res.status(404).json({ message: 'Profile not found.' });
        }

        // Manager check
        if (req.user.role === 'manager' &&
            profileDoc.data().branchId !== req.user.branchId &&
            profileDoc.data().branch !== req.user.branch &&
            profileDoc.data().branchName !== (req.user.branchName || req.user.branch)) {
            return res.status(403).json({ message: 'Unauthorized.' });
        }

        // Find active series
        const activeSeriesSnapshot = await db.collection('scratch_card_series')
            .where('profileId', '==', id)
            .where('status', '==', 'active')
            .get();

        if (activeSeriesSnapshot.empty) {
            return res.status(400).json({ message: 'No active series found. Please add a new series first.' });
        }

        const seriesDoc = activeSeriesSnapshot.docs[0];
        const seriesData = seriesDoc.data();
        const remaining = seriesData.serialEnd - seriesData.currentPosition + 1;

        if (quantity > remaining) {
            return res.status(400).json({ message: `Insufficient cards. Only ${remaining} remaining in current series.` });
        }

        const serialFrom = formatSerial(seriesData.serialPrefix, seriesData.currentPosition);
        const serialTo = formatSerial(seriesData.serialPrefix, seriesData.currentPosition + quantity - 1);
        const dailyRevenue = Number(quantity) * Number(profileDoc.data().price);

        const batch = db.batch();

        // 1. Update Series
        const newPosition = seriesData.currentPosition + quantity;
        const isSoldOut = newPosition > seriesData.serialEnd;

        batch.update(seriesDoc.ref, {
            currentPosition: newPosition,
            soldCount: seriesData.soldCount + quantity,
            status: isSoldOut ? 'sold_out' : 'active'
        });

        // 2. Update Profile totals
        batch.update(profileRef, {
            totalSold: (profileDoc.data().totalSold || 0) + quantity,
            totalRevenue: (profileDoc.data().totalRevenue || 0) + dailyRevenue,
            status: isSoldOut ? 'sold_out' : 'active' // Simplified: marks sold_out if current series ends
        });

        // 3. Create Sale Record
        const saleRef = db.collection('scratch_card_sales').doc();
        batch.set(saleRef, {
            profileId: id,
            seriesId: seriesDoc.id,
            branch: profileDoc.data().branch,
            branchId: profileDoc.data().branchId || null,
            branchName: profileDoc.data().branchName || profileDoc.data().branch || null,
            cardName: profileDoc.data().cardName,
            soldBy: req.user.email,
            soldByName: req.user.name || '',
            quantitySold: Number(quantity),
            unitPrice: Number(profileDoc.data().price),
            dailyRevenue,
            serialFrom,
            serialTo,
            saleDate: saleDate || new Date().toISOString().split('T')[0],
            soldAt: admin.firestore.FieldValue.serverTimestamp()
        });

        await batch.commit();

        res.json({
            message: 'Sale recorded successfully.',
            details: {
                serialFrom,
                serialTo,
                quantity,
                revenue: dailyRevenue,
                isSeriesFinished: isSoldOut
            }
        });

    } catch (error) {
        console.error('Error recording sale:', error);
        res.status(500).json({ message: 'Failed to record sale.' });
    }
};

/**
 * GET /api/scratch-cards/:id/sales
 * Get sales history for a profile
 */
exports.getSalesHistory = async (req, res) => {
    try {
        const { id } = req.params;
        const snapshot = await db.collection('scratch_card_sales')
            .where('profileId', '==', id)
            .orderBy('soldAt', 'desc')
            .limit(100)
            .get();

        const sales = snapshot.docs.map(doc => ({
            id: doc.id,
            ...doc.data()
        }));

        res.json(sales);
    } catch (error) {
        console.error('Error fetching sales history:', error);
        res.status(500).json({ message: 'Failed to fetch sales history.' });
    }
};

/**
 * DELETE /api/scratch-cards/:id
 * Admin only
 */
exports.deleteProfile = async (req, res) => {
    try {
        const userRole = (req.user.role || '').toLowerCase();
        if (userRole !== 'admin' && userRole !== 'sub-admin') {
            return res.status(403).json({ message: 'Unauthorized.' });
        }

        const { id } = req.params;
        const batch = db.batch();

        // 1. Delete profile doc
        batch.delete(db.collection('scratch_card_profiles').doc(id));

        // 2. Find and delete associated series
        const seriesSnapshot = await db.collection('scratch_card_series')
            .where('profileId', '==', id)
            .get();
        seriesSnapshot.docs.forEach(doc => {
            batch.delete(doc.ref);
        });

        // 3. Find and delete associated sales
        const salesSnapshot = await db.collection('scratch_card_sales')
            .where('profileId', '==', id)
            .get();
        salesSnapshot.docs.forEach(doc => {
            batch.delete(doc.ref);
        });

        await batch.commit();

        res.json({ message: 'Profile and associated records deleted successfully.' });
    } catch (error) {
        console.error('Error deleting profile:', error);
        res.status(500).json({ message: 'Failed to delete profile.' });
    }
};

/**
 * PUT /api/scratch-cards/:id
 * Edit scratch card profile details (cardName, provider, price, startDate, endDate, serialEnd)
 * Admin only
 */
exports.updateProfile = async (req, res) => {
    try {
        const userRole = (req.user.role || '').toLowerCase();
        if (userRole !== 'admin' && userRole !== 'sub-admin' && userRole !== 'super-admin') {
            return res.status(403).json({ message: 'Unauthorized. Only admins can edit profiles.' });
        }

        const { id } = req.params;
        const { cardName, provider, price, startDate, endDate, serialEnd } = req.body;

        const profileRef = db.collection('scratch_card_profiles').doc(id);
        const profileDoc = await profileRef.get();

        if (!profileDoc.exists) {
            return res.status(404).json({ message: 'Profile not found.' });
        }

        const profileData = profileDoc.data();
        const serialStart = Number(profileData.serialStart);

        // Find active/latest series of this profile to validate and update serialEnd
        const seriesSnapshot = await db.collection('scratch_card_series')
            .where('profileId', '==', id)
            .get();

        const seriesDocs = seriesSnapshot.docs.map(doc => ({ id: doc.id, ref: doc.ref, ...doc.data() }));
        const activeSeries = seriesDocs.find(s => s.status === 'active') || seriesDocs[0];

        const batch = db.batch();

        const updateData = {};
        if (cardName !== undefined) updateData.cardName = cardName;
        if (provider !== undefined) updateData.provider = provider;
        if (price !== undefined) updateData.price = Number(price);
        if (startDate !== undefined) updateData.startDate = startDate;
        if (endDate !== undefined) updateData.endDate = endDate;

        if (serialEnd !== undefined) {
            const newSerialEnd = Number(serialEnd);
            if (isNaN(newSerialEnd) || newSerialEnd < serialStart) {
                return res.status(400).json({ message: 'End serial number must be greater than or equal to start serial number.' });
            }

            if (activeSeries) {
                const currentPos = Number(activeSeries.currentPosition || activeSeries.serialStart);
                if (newSerialEnd < currentPos - 1) {
                    return res.status(400).json({ 
                        message: `Cannot decrease end serial below already sold cards (last sold serial: ${currentPos - 1}).` 
                    });
                }

                // Update the series' serialEnd and totalCount too
                const newTotalCount = newSerialEnd - Number(activeSeries.serialStart) + 1;
                batch.update(activeSeries.ref, {
                    serialEnd: newSerialEnd,
                    totalCount: newTotalCount
                });
            }

            updateData.serialEnd = newSerialEnd;
            updateData.totalCount = newSerialEnd - serialStart + 1;
        }

        batch.update(profileRef, updateData);
        await batch.commit();

        res.json({ message: 'Profile updated successfully.' });
    } catch (error) {
        console.error('Error updating profile:', error);
        res.status(500).json({ message: 'Failed to update profile.' });
    }
};

/**
 * PUT /api/scratch-cards/:id/deactivate
 * Deactivate/reactivate scratch card profile
 * Admin only
 */
exports.deactivateProfile = async (req, res) => {
    try {
        const userRole = (req.user.role || '').toLowerCase();
        if (userRole !== 'admin' && userRole !== 'sub-admin' && userRole !== 'super-admin') {
            return res.status(403).json({ message: 'Unauthorized. Only admins can toggle active status.' });
        }

        const { id } = req.params;
        const { status } = req.body; // 'active' or 'deactivated'

        const profileRef = db.collection('scratch_card_profiles').doc(id);
        const profileDoc = await profileRef.get();

        if (!profileDoc.exists) {
            return res.status(404).json({ message: 'Profile not found.' });
        }

        const targetStatus = status === 'active' ? 'active' : 'deactivated';

        const batch = db.batch();
        batch.update(profileRef, { status: targetStatus });

        // Update status of series linked to this profile
        const seriesSnapshot = await db.collection('scratch_card_series')
            .where('profileId', '==', id)
            .get();

        seriesSnapshot.docs.forEach(doc => {
            if (targetStatus === 'deactivated') {
                if (doc.data().status === 'active') {
                    batch.update(doc.ref, { status: 'deactivated' });
                }
            } else {
                if (doc.data().status === 'deactivated') {
                    batch.update(doc.ref, { status: 'active' });
                }
            }
        });

        await batch.commit();

        res.json({ message: `Profile updated to ${targetStatus} successfully.` });
    } catch (error) {
        console.error('Error deactivating profile:', error);
        res.status(500).json({ message: 'Failed to toggle profile status.' });
    }
};
