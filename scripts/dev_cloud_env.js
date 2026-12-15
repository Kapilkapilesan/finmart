/**
 * Points the backend at the DEV Firebase project (freshmart-dev) instead of production.
 *
 * Preload it before anything else: `node -r ./scripts/dev_cloud_env.js src/server.js`.
 * .env.dev is loaded first, and dotenv never overrides variables that are already set,
 * so the Firebase settings below win over the production values in .env.
 * Anything not set in .env.dev (e.g. EMAIL_*, JWT_*) still comes from .env.
 */
const fs = require('fs');
const path = require('path');

const PRODUCTION_PROJECT_ID = 'tapt-mobileapp-backend';
const root = path.join(__dirname, '..');
const envFile = path.join(root, '.env.dev');

const fail = (message) => {
    console.error(`\n[dev-cloud] ${message}\n`);
    process.exit(1);
};

// Locally the settings come from .env.dev; on a host (Render) they are set as environment variables.
if (fs.existsSync(envFile)) {
    require('dotenv').config({ path: envFile, quiet: true });
} else if (!process.env.APP_FIREBASE_PROJECT_ID) {
    fail('supermarket-backend/.env.dev not found (and no APP_FIREBASE_PROJECT_ID in the environment).');
}

const projectId = process.env.APP_FIREBASE_PROJECT_ID;
const keyPath = process.env.GOOGLE_APPLICATION_CREDENTIALS && path.resolve(root, process.env.GOOGLE_APPLICATION_CREDENTIALS);

if (!projectId || !process.env.APP_FIREBASE_API_KEY || !process.env.APP_FIREBASE_STORAGE_BUCKET || !keyPath) {
    fail('.env.dev must set APP_FIREBASE_PROJECT_ID, APP_FIREBASE_API_KEY, APP_FIREBASE_STORAGE_BUCKET and GOOGLE_APPLICATION_CREDENTIALS.');
}
if (projectId === PRODUCTION_PROJECT_ID) {
    fail('.env.dev points at the PRODUCTION project. Refusing to start.');
}
if (!fs.existsSync(keyPath)) {
    fail(`Service account key not found: ${keyPath}\n  Download it from Firebase Console > Project settings > Service accounts > Generate new private key.`);
}

const keyProject = JSON.parse(fs.readFileSync(keyPath, 'utf8')).project_id;
if (keyProject !== projectId) {
    fail(`Service account key is for "${keyProject}", but .env.dev says "${projectId}". Refusing to start.`);
}

process.env.GOOGLE_APPLICATION_CREDENTIALS = keyPath;
process.env.FIREBASE_PROJECT_ID = projectId;
process.env.FIREBASE_STORAGE_BUCKET = process.env.APP_FIREBASE_STORAGE_BUCKET;

console.log(`[dev-cloud] Using DEV Firebase project "${projectId}" - production is NOT touched.`);
