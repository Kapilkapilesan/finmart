const db = require('../config/db');
const {
    resolveBranchIdentity,
    resolveSupplierIdentity,
    getCollectionByBranchCompatibility
} = require('../utils/relationshipUtils');

// GET /api/orders
exports.getAllOrders = async (req, res) => {
    console.log('[GET] /api/orders - Loading order history...');
    try {
        let orders = [];
        
        const role = req.user?.role?.toLowerCase();
        const isAdmin = role === 'admin' || role === 'super-admin' || role === 'sub-admin';

        if (isAdmin) {
            const snapshot = await db.collection('orders').get();
            orders = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
        } else {
            const branchId = req.user?.branchId;
            const branchName = req.user?.branchName || req.user?.branch;

            if (branchId || branchName) {
                orders = await getCollectionByBranchCompatibility(db, 'orders', {
                    branchId,
                    branchName
                });
            } else {
                orders = []; // Explicitly return empty for unassigned managers/staff
            }
        }
        
        // Sort in memory to avoid composite index requirement
        orders.sort((a, b) => {
            const dateA = a.order_date ? new Date(a.order_date._seconds * 1000 || a.order_date).getTime() : 0;
            const dateB = b.order_date ? new Date(b.order_date._seconds * 1000 || b.order_date).getTime() : 0;
            return dateB - dateA;
        });

        console.log(`✅ Loaded ${orders.length} orders.`);
        res.json(orders);
    } catch (error) {
        console.error('❌ Error fetching orders:', error);
        res.status(500).json({ message: 'Error fetching orders.' });
    }
};

// GET /api/orders/:id (Detailed order view)
exports.getOrderById = async (req, res) => {
    const { id } = req.params;
    try {
        const doc = await db.collection('orders').doc(id).get();
        if (!doc.exists) return res.status(404).json({ message: 'Order not found.' });
        res.json({ id: doc.id, ...doc.data() });
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Error fetching order details.' });
    }
};

// POST /api/orders
exports.createOrder = async (req, res) => {
    const { supplier_id, supplierId, supplier_name, supplierName, delivery_date, items } = req.body;

    try {
        let total = 0;
        items.forEach(i => total += (i.quantity * i.unit_price));
        const branchIdentity = await resolveBranchIdentity(db, {
            branchId: req.user.branchId,
            branchName: req.user.branchName || req.user.branch
        });
        const supplierIdentity = await resolveSupplierIdentity(db, {
            supplierId: supplierId || supplier_id,
            supplierName: supplierName || supplier_name
        });

        const newOrder = {
            supplierId: supplierIdentity.supplierId,
            supplier_id: supplierIdentity.supplier_id,
            supplierName: supplierIdentity.supplierName,
            supplier_name: supplierIdentity.supplier_name,
            created_by: req.user.uid,
            created_by_name: req.user.name || 'Admin',
            status: 'pending',
            total_amount: total,
            order_date: new Date(),
            delivery_date,
            branchId: branchIdentity.branchId,
            branchName: branchIdentity.branchName,
            branch: branchIdentity.branch, // Legacy field for older clients
            items // Embedded array
        };

        const docRef = await db.collection('orders').add(newOrder);
        res.status(201).json({ id: docRef.id, message: 'Order created successfully.' });
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Error creating order.' });
    }
};

// PUT /api/orders/:id (Status update)
exports.updateOrderStatus = async (req, res) => {
    const { id } = req.params;
    const { status } = req.body;

    try {
        await db.runTransaction(async (transaction) => {
            const orderRef = db.collection('orders').doc(id);
            const orderDoc = await transaction.get(orderRef);

            if (!orderDoc.exists) throw new Error('Order not found');

            const orderData = orderDoc.data();
            const oldStatus = orderData.status;

            // Update order status
            transaction.update(orderRef, { status: status });

            // If received, update product stock levels
            if (status === 'received' && oldStatus !== 'received') {
                for (const item of orderData.items) {
                    const productRef = db.collection('products').doc(item.product_id);
                    const productDoc = await transaction.get(productRef);
                    if (productDoc.exists) {
                        const currentQty = productDoc.data().quantity || 0;
                        transaction.update(productRef, { quantity: currentQty + item.quantity });
                    }
                }
            }
        });

        res.json({ message: `Order status updated to ${status}.` });
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: error.message || 'Error updating status.' });
    }
};
