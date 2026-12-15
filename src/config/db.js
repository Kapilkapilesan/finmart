const admin = require('./firebase');
const db = admin.firestore();

// Test connection
const testConnection = async () => {
    try {
        // In Firestore, there is no persistent connection like MySQL, 
        // but we can try to list collections to verify it's working.
        // Actually, just a simple fetch attempt is fine.
        await db.collection('_healthcheck').limit(1).get();
        console.log('✅ Connected to Firestore (Remote/Emulator)');
    } catch (error) {
        console.error('❌ Firestore connection failed:', error.message);
    }
};

// testConnection(); // Commented out to avoid hanging Firebase Functions initialization

module.exports = db;
