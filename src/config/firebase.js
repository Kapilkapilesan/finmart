const admin = require('firebase-admin');
const path = require('path');
const fs = require('fs');

const serviceAccountPath = process.env.GOOGLE_APPLICATION_CREDENTIALS;

// Basic configuration
const config = {
  projectId: process.env.APP_FIREBASE_PROJECT_ID || process.env.FIREBASE_PROJECT_ID,
  storageBucket: process.env.APP_FIREBASE_STORAGE_BUCKET || process.env.FIREBASE_STORAGE_BUCKET
};

// Hosts without secret files pass the service-account key in environment variables instead.
// Smallest form (Netlify/AWS Lambda allow only 4 KB of env vars in total):
//   FIREBASE_CLIENT_EMAIL + FIREBASE_PRIVATE_KEY (the key's "\n" may be literal backslash-n).
// Whole file: FIREBASE_SERVICE_ACCOUNT_BASE64 (base64 of the JSON) or FIREBASE_SERVICE_ACCOUNT_JSON.
// Any of these takes precedence over GOOGLE_APPLICATION_CREDENTIALS.
const inlineServiceAccount = process.env.FIREBASE_SERVICE_ACCOUNT_BASE64
  ? Buffer.from(process.env.FIREBASE_SERVICE_ACCOUNT_BASE64, 'base64').toString('utf8')
  : process.env.FIREBASE_SERVICE_ACCOUNT_JSON;

if (process.env.FIREBASE_CLIENT_EMAIL && process.env.FIREBASE_PRIVATE_KEY) {
  config.credential = admin.credential.cert({
    projectId: config.projectId,
    clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
    privateKey: process.env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n'),
  });
} else if (inlineServiceAccount) {
  try {
    const serviceAccount = JSON.parse(inlineServiceAccount);
    config.credential = admin.credential.cert(serviceAccount);
    if (!config.projectId) config.projectId = serviceAccount.project_id;
  } catch (e) {
    console.error('❌ FIREBASE_SERVICE_ACCOUNT_* is set but is not a valid service-account JSON.');
  }
} else if (serviceAccountPath) {
  // If a service account file is provided and exists, use it
  const absolutePath = path.resolve(serviceAccountPath);
  if (fs.existsSync(absolutePath)) {
    try {
      const serviceAccount = require(absolutePath);
      config.credential = admin.credential.cert(serviceAccount);
      if (!config.projectId) config.projectId = serviceAccount.project_id;
    } catch (e) {
      console.warn("⚠️ Warning: Could not load service account file.");
    }
  }
}

// Initialize Admin SDK
if (admin.apps.length === 0) {
  try {
    if (config.credential) {
      admin.initializeApp(config);
      console.log('✅ Firebase Admin initialized with service account key');
    } else {
      if (!config.storageBucket) {
          console.error('❌ CRITICAL ERROR: FIREBASE_STORAGE_BUCKET env variable is not set!');
      }
      // In Cloud Functions, initializeApp() with no args is the safest way
      // to use the default environment credentials and project configuration.
      const appConfig = {};
      if (config.storageBucket) {
        appConfig.storageBucket = config.storageBucket;
      }
      
      admin.initializeApp(appConfig);
      console.log('✅ Firebase Admin initialized (Automatic environment discovery)');
    }
  } catch (e) {
    console.error('❌ Firebase Admin initialization failed:', e.message);
  }
}

module.exports = admin;
