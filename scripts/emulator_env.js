/**
 * Points the backend at the local Firebase emulators instead of the live project.
 *
 * Preload it before anything else: `node -r ./scripts/emulator_env.js src/server.js`.
 * dotenv never overrides variables that are already set, so these win over .env.
 * The emulators are started from the repo root with `npm run emulators`.
 */
const EMULATOR_ENV = {
    FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
    FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080',
    FIREBASE_STORAGE_EMULATOR_HOST: '127.0.0.1:9199',
    STORAGE_EMULATOR_HOST: 'http://127.0.0.1:9199',
};

for (const [key, value] of Object.entries(EMULATOR_ENV)) {
    process.env[key] = value;
}

console.log('[emulator] Using local Firebase emulators (auth :9099, firestore :8080, storage :9199) - production is NOT touched.');

module.exports = EMULATOR_ENV;
