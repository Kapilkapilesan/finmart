const USER_IDS = {
    SUPER_ADMIN: process.env.SEED_SUPER_ADMIN_UID?.trim() || 'super-admin-id',
    ADMIN: process.env.SEED_ADMIN_UID?.trim() || 'admin-id',
};

function requireEnv(name) {
    const value = process.env[name]?.trim();
    if (!value) {
        throw new Error(`Missing required environment variable: ${name}`);
    }
    return value;
}

function getProductionUsers() {
    const superAdminEmail = process.env.SEED_SUPER_ADMIN_EMAIL?.trim() || 'lathuthillai97@gmail.com';
    const superAdminPassword = process.env.SEED_SUPER_ADMIN_PASSWORD?.trim() || 'lathuthillai97Password123!';
    const adminEmail = process.env.SEED_ADMIN_EMAIL?.trim() || 'thilani2024@gmail.com';
    const adminPassword = process.env.SEED_ADMIN_PASSWORD?.trim() || 'thilani2024Password123!';

    if (superAdminPassword.length < 8) {
        throw new Error('SEED_SUPER_ADMIN_PASSWORD must be at least 12 characters.');
    }
    if (adminPassword.length < 8) {
        throw new Error('SEED_ADMIN_PASSWORD must be at least 12 characters.');
    }

    return [
        {
            uid: USER_IDS.SUPER_ADMIN,
            email: superAdminEmail,
            password: superAdminPassword,
            firstName: process.env.SEED_SUPER_ADMIN_FIRST_NAME?.trim() || 'System',
            lastName: process.env.SEED_SUPER_ADMIN_LAST_NAME?.trim() || 'Owner',
            displayName:
                process.env.SEED_SUPER_ADMIN_DISPLAY_NAME?.trim() || 'System Owner',
            role: 'super-admin',
            mobile: process.env.SEED_SUPER_ADMIN_MOBILE?.trim() || '',
            phone: process.env.SEED_SUPER_ADMIN_MOBILE?.trim() || '',
            status: 'Active',
            staffStatus: 'Active',
            employType: 'Permanent',
            dob: '',
            idType: 'NIC',
            idNumber: '',
            address: '',
            branch: null,
            branchId: null,
            branchName: null,
        },
        {
            uid: USER_IDS.ADMIN,
            email: adminEmail,
            password: adminPassword,
            firstName: process.env.SEED_ADMIN_FIRST_NAME?.trim() || 'Platform',
            lastName: process.env.SEED_ADMIN_LAST_NAME?.trim() || 'Admin',
            displayName: process.env.SEED_ADMIN_DISPLAY_NAME?.trim() || 'Platform Admin',
            role: 'admin',
            mobile: process.env.SEED_ADMIN_MOBILE?.trim() || '',
            phone: process.env.SEED_ADMIN_MOBILE?.trim() || '',
            status: 'Active',
            staffStatus: 'Active',
            employType: 'Permanent',
            dob: '',
            idType: 'NIC',
            idNumber: '',
            address: '',
            branch: null,
            branchId: null,
            branchName: null,
        },
    ];
}

module.exports = {
    USER_IDS,
    getProductionUsers,
};
