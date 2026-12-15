require('dotenv').config();

const readline = require('readline');
const cleanAll = require('./clean_db');
const { seedUsers } = require('./lib/seedUsers');
const { seedBootstrapSettings } = require('./lib/seedBootstrapSettings');
const { USER_IDS, getProductionUsers } = require('./seed_config.production');

function askQuestion(query) {
    const rl = readline.createInterface({
        input: process.stdin,
        output: process.stdout,
    });
    return new Promise((resolve) => {
        rl.question(query, (answer) => {
            rl.close();
            resolve(answer.trim().toLowerCase());
        });
    });
}

async function seedProduction() {
    console.log('[start] Production bootstrap (super-admin + admin only)...');

    const answer = await askQuestion('Do you want to clean the existing database (auth & firestore) before seeding? (y/N): ');
    if (answer === 'y' || answer === 'yes') {
        console.log('[info] Cleaning database first...');
        await cleanAll();
    } else {
        console.log('[info] Keeping existing database data.');
    }

    const updatePassword = process.env.SEED_UPDATE_PASSWORDS === 'true';
    if (updatePassword) {
        console.log('[warn] SEED_UPDATE_PASSWORDS=true — Firebase passwords will be reset from env.');
    }

    const users = getProductionUsers();
    const count = await seedUsers(users, {
        mode: 'production',
        mergeProfile: true,
        updatePassword,
    });

    await seedBootstrapSettings(USER_IDS.SUPER_ADMIN);

    console.log(`[done] Production bootstrap complete (${count} accounts).`);
    console.log('[info] Log in via the dashboard:');
    console.log(`       super-admin → ${users[0].email}`);
    console.log(`       admin       → ${users[1].email}`);
}

if (require.main === module) {
    seedProduction()
        .then(() => process.exit(0))
        .catch((error) => {
            console.error('[error] Production bootstrap failed:', error.message);
            process.exit(1);
        });
}

module.exports = seedProduction;
