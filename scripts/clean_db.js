require('dotenv').config();
const admin = require('../src/config/firebase');
const db = require('../src/config/db');

async function deleteCollection(collectionPath, batchSize = 100) {
  const collectionRef = db.collection(collectionPath);
  const query = collectionRef.orderBy('__name__').limit(batchSize);

  return new Promise((resolve, reject) => {
    deleteQueryBatch(query, resolve).catch(reject);
  });
}

async function deleteQueryBatch(query, resolve) {
  const snapshot = await query.get();

  const currentBatchSize = snapshot.size;
  if (currentBatchSize === 0) {
    resolve();
    return;
  }

  const batch = db.batch();
  snapshot.docs.forEach((doc) => {
    batch.delete(doc.ref);
  });
  await batch.commit();

  process.nextTick(() => {
    deleteQueryBatch(query, resolve);
  });
}

async function cleanAuth() {
  console.log('[start] Cleaning Firebase Authentication users...');
  let count = 0;

  const listAllUsers = async (nextPageToken) => {
    const listUsersResult = await admin.auth().listUsers(1000, nextPageToken);
    const uids = listUsersResult.users.map((userRecord) => userRecord.uid);

    if (uids.length > 0) {
      await admin.auth().deleteUsers(uids);
      count += uids.length;
    }

    if (listUsersResult.pageToken) {
      await listAllUsers(listUsersResult.pageToken);
    }
  };

  await listAllUsers();
  console.log(`[done] Deleted ${count} users from Authentication.`);
}

async function cleanFirestore() {
  console.log('[start] Cleaning Firestore collections...');
  const collections = await db.listCollections();

  for (const collection of collections) {
    console.log(`[delete] Collection: ${collection.id}`);
    await deleteCollection(collection.id);
  }

  console.log('[done] All Firestore collections cleared.');
}

async function cleanAll() {
  console.log('[start] Starting database cleanup...');
  try {
    await cleanAuth();
    await cleanFirestore();
    console.log('[done] Cleanup completed successfully.');
  } catch (error) {
    console.error('[error] Cleanup failed:', error.message);
    process.exit(1);
  }
}

if (require.main === module) {
  cleanAll().then(() => process.exit(0));
}

module.exports = cleanAll;
