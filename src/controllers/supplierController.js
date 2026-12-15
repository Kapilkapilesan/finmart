const db = require('../config/db');

// GET /api/suppliers
exports.getAllSuppliers = async (req, res) => {
    try {
        const snapshot = await db.collection('suppliers').orderBy('name', 'asc').get();
        const suppliers = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
        res.json(suppliers);
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Error fetching suppliers.' });
    }
};

// GET /api/suppliers/:id
exports.getSupplierById = async (req, res) => {
    const { id } = req.params;
    try {
        const doc = await db.collection('suppliers').doc(id).get();
        if (!doc.exists) {
            return res.status(404).json({ message: 'Supplier not found.' });
        }
        res.json({ id: doc.id, ...doc.data() });
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Error fetching supplier details.' });
    }
};

// POST /api/suppliers (Admin only)
exports.createSupplier = async (req, res) => {
    const { name, contactPerson, contact_person, phone, email, address, status } = req.body;
    const normalizedEmail = email ? email.toLowerCase().trim() : '';

    try {
        if (!normalizedEmail) {
            return res.status(400).json({ message: 'Email address is required.' });
        }

        const existing = await db.collection('suppliers').where('email', '==', normalizedEmail).get();
        if (!existing.empty) {
            return res.status(400).json({ message: 'A supplier with this email already exists.' });
        }

        const cleanPhone = phone ? phone.toString().replace(/[\s\-\+\(\)]/g, '') : '';
        if (cleanPhone) {
            const allSuppliers = await db.collection('suppliers').get();
            const duplicatePhone = allSuppliers.docs.some(doc => {
                const docPhone = (doc.data().phone || '').toString().replace(/[\s\-\+\(\)]/g, '');
                return docPhone === cleanPhone;
            });
            if (duplicatePhone) {
                return res.status(400).json({ message: 'A supplier with this phone number already exists.' });
            }
        }

        const data = {
            name: name || '',
            supplierName: name || '',
            contact_person: contact_person || contactPerson || '',
            phone: phone || '',
            email: normalizedEmail,
            address: address || '',
            status: status || 'Active',
            created_at: new Date()
        };
        const docRef = await db.collection('suppliers').add(data);
        await docRef.update({ supplierId: docRef.id });
        res.status(201).json({ id: docRef.id, supplierId: docRef.id, message: 'Supplier created successfully.' });
    } catch (error) {
        console.error('Error creating supplier:', error);
        res.status(500).json({ message: 'Error creating supplier: ' + error.message });
    }
};

// PUT /api/suppliers/:id (Admin only)
exports.updateSupplier = async (req, res) => {
    const { id } = req.params;
    const { name, contactPerson, contact_person, phone, email, address, status } = req.body;
    const normalizedEmail = email !== undefined ? email.toLowerCase().trim() : undefined;
    if (normalizedEmail === '') {
        return res.status(400).json({ message: 'Email address cannot be empty.' });
    }

    try {
        if (normalizedEmail) {
            const existing = await db.collection('suppliers').where('email', '==', normalizedEmail).get();
            const otherSuppliers = existing.docs.filter(doc => doc.id !== id);
            if (otherSuppliers.length > 0) {
                return res.status(400).json({ message: 'Another supplier is already using this email address.' });
            }
        }

        if (phone !== undefined) {
            const cleanPhone = phone ? phone.toString().replace(/[\s\-\+\(\)]/g, '') : '';
            if (cleanPhone) {
                const allSuppliers = await db.collection('suppliers').get();
                const duplicatePhone = allSuppliers.docs.some(doc => {
                    if (doc.id === id) return false;
                    const docPhone = (doc.data().phone || '').toString().replace(/[\s\-\+\(\)]/g, '');
                    return docPhone === cleanPhone;
                });
                if (duplicatePhone) {
                    return res.status(400).json({ message: 'Another supplier is already using this phone number.' });
                }
            }
        }

        const updateData = {
            updated_at: new Date()
        };
        
        if (name !== undefined) {
            updateData.name = name;
            updateData.supplierName = name;
        }
        if (contactPerson !== undefined || contact_person !== undefined) {
             updateData.contact_person = contact_person || contactPerson;
        }
        if (phone !== undefined) updateData.phone = phone;
        if (normalizedEmail !== undefined) updateData.email = normalizedEmail;
        if (address !== undefined) updateData.address = address;
        if (status !== undefined) updateData.status = status;

        await db.collection('suppliers').doc(id).update(updateData);
        res.json({ message: 'Supplier updated successfully.' });
    } catch (error) {
        console.error('Error updating supplier:', error);
        res.status(500).json({ message: 'Error updating supplier: ' + error.message });
    }
};

// DELETE /api/suppliers/:id (Admin only)
exports.deleteSupplier = async (req, res) => {
    const { id } = req.params;
    try {
        console.log(`[Admin Access] Attempting to delete supplier: ${id}`);
        const docRef = db.collection('suppliers').doc(id);
        const doc = await docRef.get();
        
        if (!doc.exists) {
            console.warn(`Delete failed: Supplier ${id} not found.`);
            return res.status(404).json({ message: 'Supplier not found.' });
        }

        await docRef.delete();
        console.log(`Successfully deleted supplier: ${id}`);
        res.json({ message: 'Supplier deleted successfully.' });
    } catch (error) {
        console.error('Error deleting supplier:', error);
        res.status(500).json({ message: 'Error deleting supplier: ' + error.message });
    }
};
