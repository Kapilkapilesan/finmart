require('dotenv').config();
const admin = require('../src/config/firebase');
const db = require('../src/config/db');
const fs = require('fs');
const path = require('path');

async function restoreDB() {
  console.log('🔄 Starting Firestore Database Restoration...');

  const backupFile = process.argv[2] || 'latest.json';
  const storagePath = `backups/${backupFile}`;

  try {
    const file = admin.storage().bucket().file(storagePath);
    const [exists] = await file.exists();
    if (!exists) {
      console.error(`❌ Backup file not found in storage: ${storagePath}`);
      process.exit(1);
    }

    console.log(`📥 Downloading backup: ${storagePath}...`);
    const [content] = await file.download();
    const backupData = JSON.parse(content.toString());
    
    // 0. Clean DB before restore
    const cleanDB = require('./clean_db');
    await cleanDB();

    console.log('📥 Importing data to Firestore...');
    
    for (const [collectionName, documents] of Object.entries(backupData)) {
      console.log(`  📂 Restoring collection: ${collectionName} (${documents.length} docs)...`);
      
      const BATCH_SIZE = 400;
      for (let i = 0; i < documents.length; i += BATCH_SIZE) {
        const batch = db.batch();
        const chunk = documents.slice(i, i + BATCH_SIZE);
        
        for (const doc of chunk) {
          const docRef = db.collection(collectionName).doc(doc.id);
          batch.set(docRef, doc.data);
        }
        
        await batch.commit();
      }
    }

    console.log(`✅ Restoration completed successfully!`);
    console.log(`✨ Database is now synced with cloud backup: ${backupFile}`);

  } catch (error) {
    console.error('❌ Restoration failed:', error.message);
    process.exit(1);
  }
}

restoreDB();
