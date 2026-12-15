const db = require('../config/db');
const { getCollectionByBranchCompatibility } = require('../utils/relationshipUtils');

// GET /api/inventory (List all items in inventory)
exports.getInventory = async (req, res) => {
    console.log('[GET] /api/inventory - Loading stock data...');
    try {
        let products;

        // Scope to user's assigned branch if they are a manager or staff and have a branch
        const role = req.user?.role?.toLowerCase();
        const isAdmin = role === 'admin' || role === 'super-admin' || role === 'sub-admin';

        if (isAdmin) {
            const snapshot = await db.collection('products').get();
            products = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
        } else {
            const branchId = req.user?.branchId;
            const branchName = req.user?.branchName || req.user?.branch;

            if (branchId || branchName) {
                products = await getCollectionByBranchCompatibility(db, 'products', {
                    branchId,
                    branchName
                });
            } else {
                products = []; // Explicitly return empty for unassigned managers/staff
            }
        }

        const inventory = products.map(product => ({
            id: product.id,
            product_id: product.id,
            product_name: product.name,
            ...product
        })).sort((a, b) => (a.quantity || 0) - (b.quantity || 0));
        console.log(`✅ Loaded ${inventory.length} items.`);
        res.json(inventory);
    } catch (error) {
        console.error('❌ Error fetching inventory:', error);
        res.status(500).json({ message: 'Error fetching inventory.' });
    }
};

// PUT /api/inventory/:id (Update stock level or threshold)
exports.updateStock = async (req, res) => {
    const { id } = req.params;
    const { quantity, min_stock_alert, location } = req.body;

    try {
        await db.collection('products').doc(id).update({
            quantity: parseInt(quantity),
            min_stock_alert: parseInt(min_stock_alert),
            location: location
        });
        res.json({ message: 'Inventory updated successfully.' });
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Error updating inventory.' });
    }
};
