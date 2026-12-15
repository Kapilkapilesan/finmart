require('dotenv').config();
const admin = require('./src/config/firebase');
const db = admin.firestore();

async function testRemote() {
    console.log("Testing Remote Connection...");
    console.log("Project ID:", admin.app().options.projectId);
    try {
        console.log("Attempting to list auth users...");
        const authUser = await admin.auth().listUsers(1);
        console.log("Successfully listed auth users. Auth is working!");

        console.log("Attempting to list Firestore collections...");
        const collections = await db.listCollections();
        console.log("Collections found:", collections.map(c => c.id));
        
        console.log("✅ Remote Connection Test Passed!");
    } catch (error) {
        console.error("❌ Remote Connection Test Failed:");
        console.error("Code:", error.code);
        console.error("Message:", error.message);
    }
    process.exit();
}

testRemote();
