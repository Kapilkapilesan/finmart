require('dotenv').config();
const admin = require('./src/config/firebase');

const fixCors = async () => {
  try {
    console.log('🚀 Starting CORS fix for Firebase Storage...');
    
    // List of potential bucket names to try
    const projectId = process.env.FIREBASE_PROJECT_ID || admin.options.projectId;
    const potentialBuckets = [
      process.env.FIREBASE_STORAGE_BUCKET,
      `${projectId}.firebasestorage.app`,
      `${projectId}.appspot.com`,
      projectId
    ].filter(Boolean);

    // Remove duplicates
    const uniqueBuckets = [...new Set(potentialBuckets)];
    
    let successful = false;
    let lastError = null;

    for (const bucketName of uniqueBuckets) {
      try {
        console.log(`🔍 Trying bucket: ${bucketName}...`);
        const bucket = admin.storage().bucket(bucketName);
        
        // Test if bucket exists and is accessible
        await bucket.getMetadata();
        
        const corsConfiguration = [
          {
            origin: ['*'],
            method: ['GET', 'PUT', 'POST', 'DELETE', 'OPTIONS'],
            responseHeader: ['Content-Type', 'Authorization', 'x-goog-resumable'],
            maxAgeSeconds: 3600
          }
        ];

        await bucket.setCorsConfiguration(corsConfiguration);
        console.log(`✅ Success! CORS configuration updated for: ${bucketName}`);
        successful = true;
        break; 
      } catch (error) {
        lastError = error;
        console.warn(`⚠️  Bucket ${bucketName} failed: ${error.message}`);
      }
    }

    if (!successful) {
      console.error('❌ Failed to update CORS on any potential bucket.');
      if (lastError) console.error('Last error detail:', lastError);
      process.exit(1);
    }

    console.log('\n✨ All done! Please wait about 60 seconds for the changes to propagate.');
    process.exit(0);
  } catch (error) {
    console.error('❌ Critical script error:', error);
    process.exit(1);
  }
};

fixCors();
