const normalizeText = (value) => (value || '').toString().trim();

/**
 * Normalizes a phone number by removing non-digits but preserving the leading '+'.
 * @param {string|number} phone 
 * @returns {string}
 */
const normalizePhone = (phone) => {
    if (!phone) return '';
    let cleaned = phone.toString().trim();
    const hasPlus = cleaned.startsWith('+');
    cleaned = cleaned.replace(/\D/g, '');
    return hasPlus ? '+' + cleaned : cleaned;
};

/**
 * Generates variations of a phone number to help find matches in the database
 * where numbers might be stored in different formats.
 * @param {string} phone 
 * @returns {string[]}
 */
const getPhoneSearchVariations = (phone) => {
    if (!phone) return [];
    const normalized = normalizePhone(phone);
    const rawDigits = phone.toString().replace(/\D/g, '');
    const variations = new Set();
    
    variations.add(normalized);
    variations.add(rawDigits);
    variations.add(phone.toString().trim());

    // Handle common international variations (last 9 and 10 digits)
    if (rawDigits.length >= 9) {
        const last9 = rawDigits.slice(-9);
        variations.add('0' + last9);
        variations.add('+' + last9); // Some store without CC but with +
    }

    if (rawDigits.length >= 10) {
        const last10 = rawDigits.slice(-10);
        variations.add('0' + last10);
        variations.add('+44' + last10); // UK
        variations.add('44' + last10);
    }

    // If it starts with +, add the version without +
    if (normalized.startsWith('+')) {
        variations.add(normalized.substring(1));
    }

    return Array.from(variations);
};

const getBranchDisplayName = (branchData) => (
    branchData?.name ||
    branchData?.branchName ||
    branchData?.branch ||
    ''
);

const getSupplierDisplayName = (supplierData) => (
    supplierData?.name ||
    supplierData?.supplierName ||
    supplierData?.supplier_name ||
    ''
);

const resolveBranchIdentity = async (db, input = {}) => {
    const branchId = normalizeText(input.branchId || input.branch_id || input.id);
    const branchName = normalizeText(input.branchName || input.branch || input.name);

    if (branchId) {
        const doc = await db.collection('branches').doc(branchId).get();
        if (doc.exists) {
            const data = doc.data();
            const resolvedName = getBranchDisplayName(data) || branchName;
            return {
                branchId: doc.id,
                branchName: resolvedName,
                branch: resolvedName
            };
        }
    }

    if (branchName) {
        const byName = await db.collection('branches')
            .where('name', '==', branchName)
            .limit(1)
            .get();

        if (!byName.empty) {
            const doc = byName.docs[0];
            const resolvedName = getBranchDisplayName(doc.data()) || branchName;
            return {
                branchId: doc.id,
                branchName: resolvedName,
                branch: resolvedName
            };
        }

        const byBranchName = await db.collection('branches')
            .where('branchName', '==', branchName)
            .limit(1)
            .get();

        if (!byBranchName.empty) {
            const doc = byBranchName.docs[0];
            const resolvedName = getBranchDisplayName(doc.data()) || branchName;
            return {
                branchId: doc.id,
                branchName: resolvedName,
                branch: resolvedName
            };
        }
    }

    return {
        branchId: branchId || null,
        branchName: branchName || null,
        branch: branchName || null
    };
};

const resolveSupplierIdentity = async (db, input = {}) => {
    const supplierId = normalizeText(input.supplierId || input.supplier_id || input.id);
    const supplierName = normalizeText(input.supplierName || input.supplier_name || input.name);

    if (supplierId) {
        const doc = await db.collection('suppliers').doc(supplierId).get();
        if (doc.exists) {
            const resolvedName = getSupplierDisplayName(doc.data()) || supplierName;
            return {
                supplierId: doc.id,
                supplier_id: doc.id,
                supplierName: resolvedName,
                supplier_name: resolvedName
            };
        }
    }

    if (supplierName) {
        const byName = await db.collection('suppliers')
            .where('name', '==', supplierName)
            .limit(1)
            .get();

        if (!byName.empty) {
            const doc = byName.docs[0];
            const resolvedName = getSupplierDisplayName(doc.data()) || supplierName;
            return {
                supplierId: doc.id,
                supplier_id: doc.id,
                supplierName: resolvedName,
                supplier_name: resolvedName
            };
        }
    }

    return {
        supplierId: supplierId || null,
        supplier_id: supplierId || null,
        supplierName: supplierName || null,
        supplier_name: supplierName || null
    };
};

const mergeSnapshotsById = (...snapshots) => {
    const docs = new Map();
    snapshots.forEach((snapshot) => {
        if (!snapshot) return;
        snapshot.docs.forEach((doc) => {
            docs.set(doc.id, { id: doc.id, ...doc.data() });
        });
    });
    return Array.from(docs.values());
};

const getCollectionByBranchCompatibility = async (db, collectionName, branchIdentity = {}) => {
    const branchId = normalizeText(branchIdentity.branchId);
    const branchName = normalizeText(branchIdentity.branchName || branchIdentity.branch);
    const collection = db.collection(collectionName);

    if (!branchId && !branchName) {
        const snapshot = await collection.get();
        return snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
    }

    const snapshots = [];
    if (branchId) {
        snapshots.push(await collection.where('branchId', '==', branchId).get());
    }
    if (branchName) {
        snapshots.push(await collection.where('branch', '==', branchName).get());
        snapshots.push(await collection.where('branchName', '==', branchName).get());
    }

    return mergeSnapshotsById(...snapshots);
};

module.exports = {
    normalizeText,
    normalizePhone,
    getPhoneSearchVariations,
    resolveBranchIdentity,
    resolveSupplierIdentity,
    getCollectionByBranchCompatibility
};
