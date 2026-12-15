const db = require('../config/db');
const { uploadImageToStorage } = require('../utils/storageUtils');

const validateActiveSuppliers = async (supplierIds) => {
    if (!supplierIds || !Array.isArray(supplierIds) || supplierIds.length === 0) return;
    
    for (const sId of supplierIds) {
        const doc = await db.collection('suppliers').doc(sId).get();
        if (!doc.exists) {
            throw new Error(`Supplier with ID ${sId} does not exist.`);
        }
        const sData = doc.data();
        if (sData.status !== 'Active') {
            throw new Error(`Cannot assign inactive supplier "${sData.name || sId}". Only active suppliers are allowed.`);
        }
    }
};

// GET /api/categories
exports.getAllCategories = async (req, res) => {
    try {
        const snapshot = await db.collection('categories').orderBy('name', 'asc').get();
        const categories = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
        res.json(categories);
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Error fetching categories.' });
    }
};

// GET /api/categories/:id
exports.getCategoryById = async (req, res) => {
    const { id } = req.params;
    try {
        const doc = await db.collection('categories').doc(id).get();
        if (!doc.exists) {
            return res.status(404).json({ message: 'Category not found.' });
        }
        res.json({ id: doc.id, ...doc.data() });
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Error fetching category.' });
    }
};

// POST /api/categories (Admin only)
exports.createCategory = async (req, res) => {
    const { name, description, suppliers } = req.body;
    const file = req.file;

    try {
        await validateActiveSuppliers(suppliers);
        
        let imageUrl = '';
        if (file) {
            try {
                imageUrl = await uploadImageToStorage(file, 'categories');
            } catch (err) {
                console.warn('Firebase Storage error (skipping image):', err.message);
            }
        }

        const data = {
            name: name || '',
            description: description || '',
            suppliers: suppliers || [],
            imageUrl: imageUrl || '',
            created_at: new Date()
        };
        const docRef = await db.collection('categories').add(data);
        res.status(201).json({ id: docRef.id, message: 'Category created successfully.', category: { id: docRef.id, ...data } });
    } catch (error) {
        console.error('Error creating category:', error);
        res.status(500).json({ message: 'Error creating category: ' + error.message });
    }
};

// PUT /api/categories/:id (Admin only)
exports.updateCategory = async (req, res) => {
    const { id } = req.params;
    const { name, description, suppliers } = req.body;
    const file = req.file;

    try {
        const categoryRef = db.collection('categories').doc(id);
        const doc = await categoryRef.get();
        if (!doc.exists) {
            return res.status(404).json({ message: 'Category not found.' });
        }

        await validateActiveSuppliers(suppliers);

        const updateData = { updated_at: new Date() };

        if (file) {
            try {
                updateData.imageUrl = await uploadImageToStorage(file, 'categories');
            } catch (err) {
                console.warn('Firebase Storage error (skipping image update):', err.message);
            }
        }

        if (name !== undefined) updateData.name = name;
        if (description !== undefined) updateData.description = description;
        if (suppliers !== undefined) updateData.suppliers = suppliers;

        await categoryRef.update(updateData);
        res.json({ message: 'Category updated successfully.' });
    } catch (error) {
        console.error('Error updating category:', error);
        res.status(500).json({ message: 'Error updating category: ' + error.message });
    }
};

// DELETE /api/categories/:id (Admin only)
exports.deleteCategory = async (req, res) => {
    const { id } = req.params;
    try {
        console.log(`[Admin Access] Attempting to delete category: ${id}`);
        const docRef = db.collection('categories').doc(id);
        const doc = await docRef.get();
        if (!doc.exists) {
            return res.status(404).json({ message: 'Category not found.' });
        }
        // Cascade delete products in this category
        const productsSnapshot = await db.collection('products').where('categoryId', '==', id).get();
        if (!productsSnapshot.empty) {
            const batch = db.batch();
            productsSnapshot.docs.forEach(doc => {
                batch.delete(doc.ref);
            });
            await batch.commit();
            console.log(`Successfully deleted ${productsSnapshot.size} associated products for category: ${id}`);
        }

        await docRef.delete();
        res.json({ message: 'Category and all associated products deleted successfully.' });
    } catch (error) {
        console.error('Error deleting category:', error);
        res.status(500).json({ message: 'Error deleting category: ' + error.message });
    }
};
