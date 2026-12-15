const admin = require('../config/firebase');
const db = require('../config/db');
const { v4: uuidv4 } = require('uuid');
const storage = admin.storage().bucket();
const { uploadImageToStorage } = require('../utils/storageUtils');
const {
    resolveBranchIdentity,
    resolveSupplierIdentity,
    getCollectionByBranchCompatibility
} = require('../utils/relationshipUtils');
const { createNotification, NOTIFICATION_TYPES, PRIORITY, ADMIN_ROLES } = require('../utils/notificationHelper');

// GET /api/deliveries
exports.getAllDeliveries = async (req, res) => {
    try {
        let deliveries = [];
        const role = req.user?.role?.toLowerCase();
        const isAdmin = role === 'admin' || role === 'super-admin' || role === 'sub-admin';

        if (isAdmin) {
            const snapshot = await db.collection('deliveries').get();
            deliveries = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
        } else {
            const branchId = req.user?.branchId;
            const branchName = req.user?.branchName || req.user?.branch;

            if (branchId || branchName) {
                deliveries = await getCollectionByBranchCompatibility(db, 'deliveries', {
                    branchId,
                    branchName
                });
            } else {
                deliveries = []; // Explicitly return empty for unassigned managers/staff
            }
        }

        // Sort in memory to avoid composite index requirement
        deliveries.sort((a, b) => {
            const dateA = new Date(a.order_date || 0).getTime();
            const dateB = new Date(b.order_date || 0).getTime();
            return dateB - dateA;
        });

        res.json(deliveries);
    } catch (error) {
        console.error('Error fetching deliveries:', error);
        res.status(500).json({ message: 'Error fetching deliveries.' });
    }
};

// POST /api/deliveries
exports.createDelivery = async (req, res) => {
    console.log(`[Delivery] Creating delivery order... Body keys: ${Object.keys(req.body || {})}`);
    try {
        const { supplier_name, supplierName, supplierId, supplier_id, total_amount, branch, branchName, branchId, products } = req.body;
        const user = req.user;

        if (!(supplierId || supplier_id || supplier_name || supplierName) || !products) {
            return res.status(400).json({ message: 'Missing required fields' });
        }

        let parsedProducts = [];
        try {
            parsedProducts = typeof products === 'string' ? JSON.parse(products) : products;
        } catch (e) {
            console.error("Error parsing products", e);
        }

        let imageUrl = null;
        let pdfUrl = null;

        // Handle file uploads
        if (req.files) {
            if (req.files['image']) {
                const file = req.files['image'][0];
                imageUrl = await uploadImageToStorage(file, 'deliveries');
            }
            if (req.files['pdf']) {
                const file = req.files['pdf'][0];
                pdfUrl = await uploadImageToStorage(file, 'deliveries');
            }
        }

        const branchIdentity = await resolveBranchIdentity(db, {
            branchId: branchId || user.branchId,
            branchName: branchName || branch || user.branchName || user.branch
        });
        const supplierIdentity = await resolveSupplierIdentity(db, {
            supplierId: supplierId || supplier_id,
            supplierName: supplierName || supplier_name
        });

        // Validation: Unit price and Quantity must be positive
        if (Array.isArray(parsedProducts)) {
            for (const product of parsedProducts) {
                if (!product) continue;
                const unitPrice = parseFloat(product.unitPrice);
                const quantity = parseFloat(product.quantity);

                if (isNaN(unitPrice) || unitPrice <= 0) {
                    return res.status(400).json({ message: `Invalid unit price for product: ${product.name || 'Unknown'}. Price must be greater than zero.` });
                }
                if (isNaN(quantity) || quantity <= 0) {
                    return res.status(400).json({ message: `Invalid quantity for product: ${product.name || 'Unknown'}. Quantity must be greater than zero.` });
                }
            }
        }

        const deliveryData = {
            supplierId: supplierIdentity.supplierId,
            supplier_id: supplierIdentity.supplier_id,
            supplierName: supplierIdentity.supplierName,
            supplier_name: supplierIdentity.supplier_name,
            total_amount: parseFloat(total_amount) || 0,
            products: parsedProducts,
            branchId: branchIdentity.branchId,
            branchName: branchIdentity.branchName,
            branch: branchIdentity.branch,
            status: 'pending',
            image_url: imageUrl,
            pdf_url: pdfUrl,
            created_by: user.uid,
            created_by_name: user.name || 'Manager',
            order_date: req.body.order_date || new Date().toISOString(),
            ...(imageUrl && { imageUpdatedAt: admin.firestore.FieldValue.serverTimestamp() }),
            ...(pdfUrl && { pdfUpdatedAt: admin.firestore.FieldValue.serverTimestamp() })
        };

        const docRef = await db.collection('deliveries').add(deliveryData);

        // 🔔 Notify admins: new delivery order pending
        createNotification({
            type: NOTIFICATION_TYPES.DELIVERY_CREATED,
            title: 'New Delivery Order',
            message: `${user.name || 'Manager'} created a delivery from ${supplierIdentity.supplierName || 'supplier'} for ${branchIdentity.branch} (£${(parseFloat(total_amount) || 0).toFixed(2)})`,
            icon: 'cube-outline',
            priority: PRIORITY.HIGH,
            recipientRole: [...ADMIN_ROLES, 'manager'],
            branch: branchIdentity.branch,
            sourceType: 'delivery',
            sourceId: docRef.id,
            route: '/manager/deliveries-list',
            createdBy: user.uid,
            createdByName: user.name || 'Manager',
        }).catch(() => {});

        res.status(201).json({ id: docRef.id, ...deliveryData });
    } catch (error) {
        console.error('Full error in createDelivery:', {
            message: error.message,
            stack: error.stack,
            code: error.code,
            details: error.details
        });
        res.status(500).json({ message: 'Error creating delivery', error: error.message });
    }
};

// PUT /api/deliveries/:id/approve
exports.approveDelivery = async (req, res) => {
    try {
        const { id } = req.params;
        const deliveryRef = db.collection('deliveries').doc(id);
        const doc = await deliveryRef.get();

        if (!doc.exists) {
            return res.status(404).json({ message: 'Delivery not found' });
        }

        await deliveryRef.update({
            status: 'approved',
            updated_at: new Date().toISOString()
        });

        // 🔔 Notify manager: delivery approved
        const deliveryData = doc.data();
        createNotification({
            type: NOTIFICATION_TYPES.DELIVERY_APPROVED,
            title: 'Delivery Approved',
            message: `Your delivery order from ${deliveryData.supplierName || deliveryData.supplier_name || 'supplier'} has been approved`,
            icon: 'checkmark-circle-outline',
            priority: PRIORITY.MEDIUM,
            recipientId: deliveryData.created_by,
            branch: deliveryData.branch,
            sourceType: 'delivery',
            sourceId: id,
            route: '/manager/deliveries-list',
            createdBy: req.user.uid,
            createdByName: req.user.name || 'Admin',
        }).catch(() => {});

        res.status(200).json({ message: 'Delivery approved successfully' });
    } catch (error) {
        console.error('Error approving delivery:', error);
        res.status(500).json({ message: 'Error approving delivery', error: error.message });
    }
};

// PUT /api/deliveries/:id/reject
exports.rejectDelivery = async (req, res) => {
    try {
        const { id } = req.params;
        const deliveryRef = db.collection('deliveries').doc(id);
        const doc = await deliveryRef.get();

        if (!doc.exists) {
            return res.status(404).json({ message: 'Delivery not found' });
        }

        await deliveryRef.update({
            status: 'rejected',
            updated_at: new Date().toISOString()
        });

        // 🔔 Notify manager: delivery rejected
        const deliveryData = doc.data();
        createNotification({
            type: NOTIFICATION_TYPES.DELIVERY_REJECTED,
            title: 'Delivery Rejected',
            message: `Your delivery order from ${deliveryData.supplierName || deliveryData.supplier_name || 'supplier'} was rejected`,
            icon: 'close-circle-outline',
            priority: PRIORITY.HIGH,
            recipientId: deliveryData.created_by,
            branch: deliveryData.branch,
            sourceType: 'delivery',
            sourceId: id,
            route: '/manager/deliveries-list',
            createdBy: req.user.uid,
            createdByName: req.user.name || 'Admin',
        }).catch(() => {});

        res.status(200).json({ message: 'Delivery rejected' });
    } catch (error) {
        console.error('Error rejecting delivery:', error);
        res.status(500).json({ message: 'Error rejecting delivery', error: error.message });
    }
};
// GET /api/deliveries/:id
exports.getDeliveryById = async (req, res) => {
    try {
        const { id } = req.params;
        const doc = await db.collection('deliveries').doc(id).get();

        if (!doc.exists) {
            return res.status(404).json({ message: 'Delivery not found' });
        }

        res.json({ id: doc.id, ...doc.data() });
    } catch (error) {
        console.error('Error fetching delivery:', error);
        res.status(500).json({ message: 'Error fetching delivery.' });
    }
};

// PUT /api/deliveries/:id
exports.updateDelivery = async (req, res) => {
    try {
        const { id } = req.params;
        const { supplier_name, supplierName, supplierId, supplier_id, total_amount, branch, branchName, branchId, products, status } = req.body;
        const user = req.user;

        const deliveryRef = db.collection('deliveries').doc(id);
        const doc = await deliveryRef.get();

        if (!doc.exists) {
            return res.status(404).json({ message: 'Delivery not found' });
        }

        const currentData = doc.data();

        // Business Logic: 
        // Managers can only edit if status is pending
        // Admins can edit whenever
        const isAdmin = user.role && user.role.toLowerCase() === 'admin';
        if (!isAdmin && currentData.status !== 'pending') {
            return res.status(403).json({ message: 'Only pending deliveries can be edited by managers.' });
        }

        let parsedProducts = products;
        if (typeof products === 'string') {
            try {
                parsedProducts = JSON.parse(products);
            } catch (e) {
                console.error("Error parsing products", e);
            }
        }

        let imageUrl = currentData.image_url;
        let pdfUrl = currentData.pdf_url;
        let imageUploadedNewly = false;
        let pdfUploadedNewly = false;

        // Handle file uploads if new ones are provided
        if (req.files) {
            if (req.files['image']) {
                const file = req.files['image'][0];
                imageUrl = await uploadImageToStorage(file, 'deliveries');
                imageUploadedNewly = true;
            }
            if (req.files['pdf']) {
                const file = req.files['pdf'][0];
                pdfUrl = await uploadImageToStorage(file, 'deliveries');
                pdfUploadedNewly = true;
            }
        }

        const branchIdentity = await resolveBranchIdentity(db, {
            branchId: branchId || currentData.branchId,
            branchName: branchName || branch || currentData.branchName || currentData.branch
        });
        const supplierIdentity = await resolveSupplierIdentity(db, {
            supplierId: supplierId || supplier_id || currentData.supplierId || currentData.supplier_id,
            supplierName: supplierName || supplier_name || currentData.supplierName || currentData.supplier_name
        });

        // Validation: Unit price and Quantity must be positive
        if (Array.isArray(parsedProducts)) {
            for (const product of parsedProducts) {
                if (!product) continue;
                const unitPrice = parseFloat(product.unitPrice);
                const quantity = parseFloat(product.quantity);

                if (isNaN(unitPrice) || unitPrice <= 0) {
                    return res.status(400).json({ message: `Invalid unit price for product: ${product.name || 'Unknown'}. Price must be greater than zero.` });
                }
                if (isNaN(quantity) || quantity <= 0) {
                    return res.status(400).json({ message: `Invalid quantity for product: ${product.name || 'Unknown'}. Quantity must be greater than zero.` });
                }
            }
        }

        const updateData = {
            supplierId: supplierIdentity.supplierId,
            supplier_id: supplierIdentity.supplier_id,
            supplierName: supplierIdentity.supplierName,
            supplier_name: supplierIdentity.supplier_name,
            total_amount: total_amount !== undefined ? parseFloat(total_amount) : currentData.total_amount,
            products: parsedProducts || currentData.products,
            branchId: branchIdentity.branchId,
            branchName: branchIdentity.branchName,
            branch: branchIdentity.branch,
            status: status || currentData.status,
            image_url: imageUrl,
            pdf_url: pdfUrl,
            order_date: req.body.order_date || currentData.order_date,
            updated_at: new Date().toISOString(),
            updated_by: user.uid,
            updated_by_name: user.name || 'User',
            ...(imageUploadedNewly && { imageUpdatedAt: admin.firestore.FieldValue.serverTimestamp() }),
            ...(pdfUploadedNewly && { pdfUpdatedAt: admin.firestore.FieldValue.serverTimestamp() })
        };

        await deliveryRef.update(updateData);
        res.status(200).json({ id, ...updateData });
    } catch (error) {
        console.error('Full error in updateDelivery:', {
            message: error.message,
            stack: error.stack,
            code: error.code,
            details: error.details
        });
        res.status(500).json({ message: 'Error updating delivery', error: error.message });
    }
};

// DELETE /api/deliveries/:id
exports.deleteDelivery = async (req, res) => {
    try {
        const { id } = req.params;
        const user = req.user;

        const deliveryRef = db.collection('deliveries').doc(id);
        const doc = await deliveryRef.get();

        if (!doc.exists) {
            return res.status(404).json({ message: 'Delivery not found' });
        }

        const data = doc.data();
        const isAdmin = user.role && user.role.toLowerCase() === 'admin';

        if (!isAdmin) {
            return res.status(403).json({ message: 'Only admins can delete delivery orders' });
        }

        // Status check: Only approved or rejected
        if (data.status === 'pending') {
            return res.status(400).json({ message: 'Pending deliveries cannot be deleted.' });
        }

        // Date check: Only before current month
        // order_date is stored as ISO string
        const orderDate = new Date(data.order_date || data.created_at || Date.now());
        const now = new Date();
        
        const isCurrentMonth = orderDate.getMonth() === now.getMonth() && 
                               orderDate.getFullYear() === now.getFullYear();

        if (isCurrentMonth) {
            return res.status(400).json({ message: 'Cannot delete deliveries from the current month.' });
        }

        await deliveryRef.delete();
        res.json({ message: 'Delivery order deleted successfully' });
    } catch (error) {
        console.error('Error deleting delivery:', error);
        res.status(500).json({ message: 'Error deleting delivery', error: error.message });
    }
};
