require('dotenv').config();
const admin = require('./src/config/firebase');
const db = require('./src/config/db');

async function migrate() {
    try {
        console.log('Starting migration...');
        const usersRef = db.collection('users');
        const snapshot = await usersRef.get();
        let updatedCount = 0;
        const batch = db.batch();

        snapshot.forEach(doc => {
            const data = doc.data();
            // If it's a staff member (based on role)
            const isStaff = ['manager', 'staff', 'sub-admin'].includes((data.role || '').toLowerCase());
            
            if (isStaff) {
                // If staffStatus is not explicitly 'Inactive' and not explicitly 'Active', we set it to 'Active'
                if (data.staffStatus !== 'Inactive' && data.staffStatus !== 'Active') {
                    console.log(`Fixing staffStatus for user ${doc.id} (${data.email}). Old value: ${data.staffStatus}`);
                    batch.update(doc.ref, { staffStatus: 'Active' });
                    updatedCount++;
                }
            }
        });

        if (updatedCount > 0) {
            await batch.commit();
            console.log(`Successfully updated ${updatedCount} users.`);
        } else {
            console.log('No users needed updating.');
        }
    } catch (e) {
        console.error('Migration failed:', e);
    } finally {
        process.exit(0);
    }
}

migrate();
