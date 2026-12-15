require('dotenv').config();
const admin = require('../src/config/firebase');
const db = require('../src/config/db');
const fs = require('fs');
const path = require('path');

async function cleanOldBackups() {
  console.log('🧹 Checking for old backups to delete (retention: 14 days)...');
  try {
    const bucket = admin.storage().bucket();
    const [files] = await bucket.getFiles({ prefix: 'backups/' });

    const fourteenDaysAgo = new Date();
    fourteenDaysAgo.setDate(fourteenDaysAgo.getDate() - 14);

    let deletedCount = 0;
    for (const file of files) {
      // Skip latest.json or other non-timestamped backups
      if (file.name === 'backups/latest.json' || !file.name.startsWith('backups/firestore-backup-')) {
        continue;
      }

      const [metadata] = await file.getMetadata();
      const createdTime = new Date(metadata.timeCreated);

      if (createdTime < fourteenDaysAgo) {
        console.log(`  🗑️ Deleting old backup: ${file.name} (Created: ${createdTime.toISOString()})`);
        await file.delete();
        deletedCount++;
      }
    }
    console.log(`✅ Old backup cleanup complete. Deleted ${deletedCount} files.`);
  } catch (err) {
    console.error('⚠️ Failed to clean old backups:', err.message);
  }
}

async function backupDB() {
  console.log('📦 Starting Firestore Database Backup...');

  try {
    const backupData = {};
    const collections = await db.listCollections();
    
    for (const collection of collections) {
      const collectionName = collection.id;
      console.log(`  📂 Backing up collection: ${collectionName}...`);
      
      const snapshot = await db.collection(collectionName).get();
      backupData[collectionName] = snapshot.docs.map(doc => ({
        id: doc.id,
        data: doc.data()
      }));
    }

    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const filename = `firestore-backup-${timestamp}.json`;
    const content = JSON.stringify(backupData, null, 2);

    console.log(`📤 Uploading backup to Firebase Storage: backups/${filename}...`);
    
    const file = admin.storage().bucket().file(`backups/${filename}`);
    await file.save(content, {
      contentType: 'application/json',
      metadata: { description: 'Automated Firestore backup' }
    });

    const latestFile = admin.storage().bucket().file('backups/latest.json');
    await latestFile.save(content, { contentType: 'application/json' });

    console.log(`✅ Backup completed successfully!`);
    console.log(`🌐 Stored in Cloud Storage: backups/${filename}`);

    // Run cleanup of old backups
    await cleanOldBackups();

  } catch (error) {
    console.error('❌ Backup failed:', error.message);
    if (require.main === module) {
      process.exit(1);
    }
    throw error;
  }
}

if (require.main === module) {
  backupDB()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('Backup CLI execution failed:', err.message);
      process.exit(1);
    });
}

module.exports = { backupDB };

