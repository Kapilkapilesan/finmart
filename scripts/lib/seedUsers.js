const admin = require('../../src/config/firebase');
const db = require('../../src/config/db');

const buildUserProfile = (user) => ({
    uid: user.uid,
    email: user.email,
    displayName: user.displayName,
    firstName: user.firstName,
    lastName: user.lastName,
    role: user.role,
    mobile: user.mobile || '',
    phone: user.phone || user.mobile || '',
    address: user.address || '',
    staffStatus: user.staffStatus || 'Active',
    status: user.status || 'Single',
    employType: user.employType || 'Permanent',
    dob: user.dob || '',
    idType: user.idType || 'NIC',
    idNumber: user.idNumber || '',
    branch: user.branch || null,
    branchId: user.branchId || null,
    branchName: user.branchName || user.branch || null,
    imageUrl: user.imageUrl || '',
    deleted: false,
    ...(user.initialPassword !== undefined ? { initialPassword: user.initialPassword } : {}),
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
});

async function upsertAuthUserDev(user) {
    const existingByUid = await admin.auth().getUser(user.uid).catch(() => null);

    if (existingByUid) {
        await admin.auth().updateUser(user.uid, {
            email: user.email,
            password: user.password,
            displayName: user.displayName,
        });
        console.log(`[info] Updated auth user: ${user.email}`);
        return existingByUid.uid;
    }

    const existingByEmail = await admin.auth().getUserByEmail(user.email).catch(() => null);
    if (existingByEmail) {
        if (existingByEmail.uid !== user.uid) {
            await admin.auth().deleteUser(existingByEmail.uid);
            const recreated = await admin.auth().createUser({
                uid: user.uid,
                email: user.email,
                password: user.password,
                displayName: user.displayName,
            });
            console.log(`[info] Recreated auth user with seeded uid: ${user.email}`);
            return recreated.uid;
        }

        await admin.auth().updateUser(existingByEmail.uid, {
            password: user.password,
            displayName: user.displayName,
        });
        console.log(`[info] Reused existing auth user by email: ${user.email}`);
        return existingByEmail.uid;
    }

    const created = await admin.auth().createUser({
        uid: user.uid,
        email: user.email,
        password: user.password,
        displayName: user.displayName,
    });
    console.log(`[ok] Created auth user: ${user.email}`);
    return created.uid;
}

async function upsertAuthUserProduction(user, { updatePassword }) {
    const authUpdate = {
        email: user.email,
        displayName: user.displayName,
    };
    if (updatePassword) {
        authUpdate.password = user.password;
    }

    const existingByUid = await admin.auth().getUser(user.uid).catch(() => null);
    if (existingByUid) {
        if (updatePassword) {
            await admin.auth().updateUser(user.uid, authUpdate);
        } else {
            await admin.auth().updateUser(user.uid, {
                email: user.email,
                displayName: user.displayName,
            });
        }
        console.log(`[info] Auth user exists (updated profile): ${user.email}`);
        return existingByUid.uid;
    }

    const existingByEmail = await admin.auth().getUserByEmail(user.email).catch(() => null);
    if (existingByEmail) {
        if (existingByEmail.uid !== user.uid) {
            console.warn(
                `[warn] ${user.email} already exists with uid ${existingByEmail.uid} ` +
                `(expected ${user.uid}). Using existing uid; set SEED_*_UID to match or remove the duplicate account.`
            );
        }
        if (updatePassword) {
            await admin.auth().updateUser(existingByEmail.uid, authUpdate);
        } else {
            await admin.auth().updateUser(existingByEmail.uid, {
                email: user.email,
                displayName: user.displayName,
            });
        }
        return existingByEmail.uid;
    }

    await admin.auth().createUser({
        uid: user.uid,
        email: user.email,
        password: user.password,
        displayName: user.displayName,
    });
    console.log(`[ok] Created auth user: ${user.email}`);
    return user.uid;
}

async function seedUsers(users, options = {}) {
    const {
        mode = 'development',
        mergeProfile = mode === 'production',
        updatePassword = mode === 'development',
    } = options;

    const upsertAuthUser = mode === 'production' ? upsertAuthUserProduction : upsertAuthUserDev;

    for (const user of users) {
        const uid = await upsertAuthUser(user, { updatePassword });

        await admin.auth().setCustomUserClaims(uid, { role: user.role });

        const profile = buildUserProfile({ ...user, uid });
        const userRef = db.collection('users').doc(uid);

        if (mergeProfile) {
            const existing = await userRef.get();
            if (existing.exists) {
                const { createdAt, ...updates } = profile;
                await userRef.set(updates, { merge: true });
            } else {
                await userRef.set(profile);
            }
        } else {
            await userRef.set(profile);
        }

        console.log(`[ok] Seeded user profile: ${user.email} (${user.role})`);
    }

    return users.length;
}

module.exports = {
    buildUserProfile,
    seedUsers,
};
