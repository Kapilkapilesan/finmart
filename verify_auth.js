const admin = require('./src/config/firebase');

async function listUsers() {
    try {
        const listUsersResult = await admin.auth().listUsers(10);
        console.log('--- USERS IN EMULATOR AUTH ---');
        listUsersResult.users.forEach((userRecord) => {
            console.log(`- Email: ${userRecord.email}, UID: ${userRecord.uid}`);
        });
        if (listUsersResult.users.length === 0) {
            console.log('⚠️ No users found in Emulator Auth!');
        }
        process.exit(0);
    } catch (error) {
        console.error('Error listing users:', error);
        process.exit(1);
    }
}

listUsers();
