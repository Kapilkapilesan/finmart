const db = require('../config/db');
const { uploadImageToStorage } = require('../utils/storageUtils');
const { resolveBranchIdentity } = require('../utils/relationshipUtils');

// GET /api/products (List all products)
exports.getAllProducts = async (req, res) => {
    try {
        const snapshot = await db.collection('products').orderBy('name', 'asc').get();
        const products = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
        res.json(products);
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Internal server error while fetching products.' });
    }
};

// GET /api/products/:id (Get single product details)
exports.getProductById = async (req, res) => {
    const { id } = req.params;
    try {
        const doc = await db.collection('products').doc(id).get();

        if (!doc.exists) {
            return res.status(404).json({ message: 'Product not found.' });
        }

        res.json({ id: doc.id, ...doc.data() });
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Internal server error while fetching product.' });
    }
};

// POST /api/products (Create new product - Admin only)
exports.createProduct = async (req, res) => {
    const { name, sku, category, categoryId, price, unitPrice, unit, description, quantity, min_stock_alert, location, branch, branchId, branchName } = req.body;
    const file = req.file;

    try {
        let imageUrl = '';
        if (file) {
            try {
                imageUrl = await uploadImageToStorage(file, 'products');
            } catch (err) {
                console.warn('Firebase Storage error (skipping image):', err.message);
            }
        }

        const branchIdentity = await resolveBranchIdentity(db, { branchId, branchName: branchName || branch });

        const newProduct = {
            name: name || '',
            sku: sku || `SKU-${Date.now()}`,
            category: category || categoryId || 'Uncategorized',
            categoryId: categoryId || null,
            price: parseFloat(price || unitPrice || 0),
            unit: unit || 'pcs',
            description: description || '',
            imageUrl: imageUrl || '',
            quantity: parseInt(quantity) || 0,
            min_stock_alert: parseInt(min_stock_alert) || 5,
            location: location || '',
            branch: branchIdentity.branch,
            branchId: branchIdentity.branchId,
            branchName: branchIdentity.branchName,
            created_at: new Date()
        };

        const docRef = await db.collection('products').add(newProduct);
        res.status(201).json({ id: docRef.id, message: 'Product created successfully.', product: { id: docRef.id, ...newProduct } });
    } catch (error) {
        console.error('Error creating product:', error);
        res.status(500).json({ message: 'Error creating product: ' + error.message });
    }
};

// PUT /api/products/:id (Update product details - Admin only)
exports.updateProduct = async (req, res) => {
    const { id } = req.params;
    const { name, category, categoryId, price, unitPrice, unit, description, branch, branchId, branchName } = req.body;
    const file = req.file;

    try {
        const productRef = db.collection('products').doc(id);
        const doc = await productRef.get();
        if (!doc.exists) {
            return res.status(404).json({ message: 'Product not found.' });
        }

        const updateData = {
            updated_at: new Date()
        };

        if (file) {
            try {
                updateData.imageUrl = await uploadImageToStorage(file, 'products');
            } catch (err) {
                console.warn('Firebase Storage error (skipping image update):', err.message);
            }
        }

        if (name !== undefined) updateData.name = name;
        if (category !== undefined || categoryId !== undefined) {
            updateData.category = category || categoryId;
            updateData.categoryId = categoryId || null;
        }
        if (price !== undefined || unitPrice !== undefined) {
             updateData.price = parseFloat(price || unitPrice || 0);
        }
        if (unit !== undefined) updateData.unit = unit;
        if (description !== undefined) updateData.description = description;
        if (branch !== undefined || branchId !== undefined || branchName !== undefined) {
            const branchIdentity = await resolveBranchIdentity(db, {
                branchId: branchId || doc.data().branchId,
                branchName: branchName || branch || doc.data().branchName || doc.data().branch
            });
            updateData.branch = branchIdentity.branch;
            updateData.branchId = branchIdentity.branchId;
            updateData.branchName = branchIdentity.branchName;
        }

        await productRef.update(updateData);
        res.json({ message: 'Product updated successfully.' });
    } catch (error) {
        console.error('Error updating product:', error);
        res.status(500).json({ message: 'Error updating product: ' + error.message });
    }
};

// DELETE /api/products/:id (Delete product - Admin only)
exports.deleteProduct = async (req, res) => {
    const { id } = req.params;
    try {
        console.log(`[Admin Access] Attempting to delete product: ${id}`);
        const docRef = db.collection('products').doc(id);
        const doc = await docRef.get();
        if (!doc.exists) {
            console.warn(`Delete failed: Product ${id} not found.`);
            return res.status(404).json({ message: 'Product not found.' });
        }
        await docRef.delete();
        console.log(`Successfully deleted product: ${id}`);
        res.json({ message: 'Product deleted successfully.' });
    } catch (error) {
        console.error('Error deleting product:', error);
        res.status(500).json({ message: 'Error deleting product: ' + error.message });
    }
};
