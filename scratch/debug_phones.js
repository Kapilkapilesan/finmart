const admin = require('../src/config/firebase');
const db = require('../src/config/db');

async function checkUsers() {
    const snapshot = await db.collection('users').limit(10).get();
    snapshot.docs.forEach(doc => {
        const data = doc.data();
        console.log(`ID: ${doc.id}, Role: ${data.role}, Mobile: "${data.mobile}", Phone: "${data.phone}"`);
    });
    process.exit(0);
}

checkUsers();
