const db = require('../src/config/db');
const admin = require('../src/config/firebase');

const normalize = (value) => (value || '').toString().trim().toLowerCase();

const makeBranchMaps = async () => {
    const snapshot = await db.collection('branches').get();
    const byName = new Map();

    snapshot.docs.forEach((doc) => {
        const data = doc.data();
        const displayName = data.name || data.branchName || data.branch || '';
        if (displayName) {
            byName.set(normalize(displayName), { id: doc.id, name: displayName });
        }
    });

    return byName;
};

const makeSupplierMaps = async () => {
    const snapshot = await db.collection('suppliers').get();
    const byName = new Map();

    snapshot.docs.forEach((doc) => {
        const data = doc.data();
        const displayName = data.name || data.supplierName || data.supplier_name || '';
        if (displayName) {
            byName.set(normalize(displayName), { id: doc.id, name: displayName });
        }
    });

    return byName;
};

const commitInChunks = async (updates) => {
    const chunkSize = 400;
    for (let i = 0; i < updates.length; i += chunkSize) {
        const batch = db.batch();
        updates.slice(i, i + chunkSize).forEach(({ ref, data }) => {
            batch.update(ref, data);
        });
        await batch.commit();
    }
};

const backfillBranchCollection = async (collectionName, branchMap) => {
    const snapshot = await db.collection(collectionName).get();
    const updates = [];

    snapshot.docs.forEach((doc) => {
        const data = doc.data();
        const existingBranchId = data.branchId;
        const existingBranchName = data.branchName || data.branch;
        const resolved = branchMap.get(normalize(existingBranchName));

        if (!resolved && !existingBranchId) return;

        const updateData = {
            updatedAt: admin.firestore.FieldValue.serverTimestamp()
        };

        if (!existingBranchId && resolved) updateData.branchId = resolved.id;
        if (!data.branchName && resolved) updateData.branchName = resolved.name;
        if (!data.branch && resolved) updateData.branch = resolved.name;

        if (Object.keys(updateData).length > 1) {
            updates.push({ ref: doc.ref, data: updateData });
        }
    });

    await commitInChunks(updates);
    console.log(`${collectionName}: updated ${updates.length} documents`);
};

const backfillSupplierCollection = async (collectionName, supplierMap) => {
    const snapshot = await db.collection(collectionName).get();
    const updates = [];

    snapshot.docs.forEach((doc) => {
        const data = doc.data();
        const existingSupplierId = data.supplierId || data.supplier_id;
        const existingSupplierName = data.supplierName || data.supplier_name || data.supplier;
        const resolved = supplierMap.get(normalize(existingSupplierName));

        if (!resolved && !existingSupplierId) return;

        const updateData = {};

        if (!data.supplierId && resolved) updateData.supplierId = resolved.id;
        if (!data.supplier_id && resolved) updateData.supplier_id = resolved.id;
        if (!data.supplierName && resolved) updateData.supplierName = resolved.name;
        if (!data.supplier_name && resolved) updateData.supplier_name = resolved.name;

        if (Object.keys(updateData).length > 0) {
            updates.push({ ref: doc.ref, data: updateData });
        }
    });

    await commitInChunks(updates);
    console.log(`${collectionName}: updated ${updates.length} supplier references`);
};

const main = async () => {
    const branchMap = await makeBranchMaps();
    const supplierMap = await makeSupplierMaps();

    const branchCollections = [
        'users',
        'tasks',
        'orders',
        'deliveries',
        'attendance',
        'forms',
        'form_submissions',
        'tickets',
        'cashRegisters',
        'licenses',
        'products',
        'scratch_card_profiles',
        'scratch_card_series',
        'scratch_card_sales'
    ];

    for (const collectionName of branchCollections) {
        await backfillBranchCollection(collectionName, branchMap);
    }

    for (const collectionName of ['orders', 'deliveries']) {
        await backfillSupplierCollection(collectionName, supplierMap);
    }

    console.log('Relationship ID backfill complete.');
};

main()
    .then(() => process.exit(0))
    .catch((error) => {
        console.error('Backfill failed:', error);
        process.exit(1);
    });
