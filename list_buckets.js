const {Storage} = require('@google-cloud/storage');
const path = require('path');
require('dotenv').config();

const listBuckets = async () => {
  try {
    const keyPath = path.resolve(process.env.GOOGLE_APPLICATION_CREDENTIALS || './serviceAccountKey.json');
    console.log(`🔍 Using key file: ${keyPath}`);
    
    const storage = new Storage({
      keyFilename: keyPath,
      projectId: process.env.FIREBASE_PROJECT_ID
    });

    console.log('🔍 Listing all buckets...');
    const [buckets] = await storage.getBuckets();
    
    if (buckets.length === 0) {
      console.log('❌ No buckets found. This usually means the Storage feature hasn\'t been enabled in the Firebase Console yet.');
    } else {
      buckets.forEach(bucket => {
        console.log(`✅ Found bucket: ${bucket.name}`);
      });
    }
    process.exit(0);
  } catch (error) {
    console.error('❌ Error:', error.message);
    process.exit(1);
  }
};

listBuckets();
