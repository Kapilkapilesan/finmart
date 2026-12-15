/**
 * Seeds one login per role and a demo branch into a NON-production target:
 *   npm run seed:emulator  -> local emulators (while `npm run emulators` is running)
 *   npm run seed:dev       -> the DEV Firebase project from .env.dev
 * It refuses to run against the production project.
 */
const toDevCloud = process.argv.includes('--dev');
require(toDevCloud ? './dev_cloud_env' : './emulator_env');
require('dotenv').config({ quiet: true });

if (!toDevCloud && (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST)) {
    console.error('[error] Emulator hosts are not set - refusing to seed.');
    process.exit(1);
}

const admin = require('../src/config/firebase');
if (admin.app().options.projectId === 'tapt-mobileapp-backend' && !process.env.FIRESTORE_EMULATOR_HOST) {
    console.error('[error] Connected to the PRODUCTION project - refusing to seed.');
    process.exit(1);
}
const db = require('../src/config/db');
const { seedUsers } = require('./lib/seedUsers');
const { seedBootstrapSettings } = require('./lib/seedBootstrapSettings');

const PASSWORD = 'Test@1234';
const BRANCH_ID = 'dev-branch-london';
const BRANCH_NAME = 'Dev Branch London';

const base = {
    password: PASSWORD,
    status: 'Active',
    staffStatus: 'Active',
    employType: 'Permanent',
    idType: 'NIC',
};

const inBranch = { branch: BRANCH_NAME, branchId: BRANCH_ID, branchName: BRANCH_NAME };

const USERS = [
    { ...base, uid: 'dev-super-admin', email: 'superadmin@freshmart.test', firstName: 'Dev', lastName: 'SuperAdmin', role: 'super-admin', mobile: '+447700900001' },
    { ...base, uid: 'dev-admin', email: 'admin@freshmart.test', firstName: 'Dev', lastName: 'Admin', role: 'admin', mobile: '+447700900002' },
    { ...base, uid: 'dev-sub-admin', email: 'subadmin@freshmart.test', firstName: 'Dev', lastName: 'SubAdmin', role: 'sub-admin', mobile: '+447700900003' },
    { ...base, ...inBranch, uid: 'dev-manager', email: 'manager@freshmart.test', firstName: 'Dev', lastName: 'Manager', role: 'manager', mobile: '+447700900004' },
    { ...base, ...inBranch, uid: 'dev-staff', email: 'staff@freshmart.test', firstName: 'Dev', lastName: 'Staff', role: 'staff', mobile: '+447700900005' },
].map((u) => ({ ...u, displayName: `${u.firstName} ${u.lastName}`, phone: u.mobile }));

async function seedBranch() {
    const now = admin.firestore.FieldValue.serverTimestamp();
    await db.collection('branches').doc(BRANCH_ID).set({
        branchName: BRANCH_NAME,
        name: BRANCH_NAME,
        address: '1 Test Street, London',
        phone: '+447700900100',
        status: 'Active',
        openingHours: '08:00 - 22:00',
        managerId: 'dev-manager',
        manager: 'Dev Manager',
        managerName: 'Dev Manager',
        imageUrl: null,
        isMainBranch: true,
        createdAt: now,
        updatedAt: now,
    }, { merge: true });
    console.log(`[ok] Seeded branch: ${BRANCH_NAME}`);
}

async function main() {
    console.log(`[start] Seeding ${toDevCloud ? `DEV project "${admin.app().options.projectId}"` : 'local emulators'}...`);
    await seedUsers(USERS, { mode: 'development' });
    await seedBranch();
    await seedBootstrapSettings('dev-super-admin');

    console.log(`\n[done] ${toDevCloud ? 'Dev project' : 'Emulator'} logins (password for all: ${PASSWORD})`);
    console.table(USERS.map(({ role, email }) => ({ role, email, password: PASSWORD })));
}

main()
    .then(() => process.exit(0))
    .catch((error) => {
        console.error('[error] Emulator seed failed:', error.message);
        process.exit(1);
    });
