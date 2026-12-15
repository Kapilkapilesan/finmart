const admin = require('../config/firebase');
const db = require('../config/db');

const verifyToken = async (req, res, next) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ message: 'Unauthorized: No token provided' });
  }

  const token = authHeader.split('Bearer ')[1];

  try {
    console.log(`🔍 Verifying token for request to: ${req.originalUrl}`);
    
    const decodedToken = await admin.auth().verifyIdToken(token);
    console.log(`✅ Token decoded for UID: ${decodedToken.uid}`);
    
    // Look up user in Firestore by Document ID (which is the Firebase UID)
    const userDoc = await db.collection('users').doc(decodedToken.uid).get();
    
    if (!userDoc.exists) {
        // Limited access if no internal profile exists
        req.user = { ...decodedToken, id: null };
    } else {
        const userData = userDoc.data();
        req.user = { 
            ...decodedToken, 
            id: userDoc.id, 
            role: userData.role,
            name: userData.displayName || userData.name || [userData.firstName, userData.lastName].filter(Boolean).join(' ') || null,
            branch: userData.branchName || userData.branch,
            branchId: userData.branchId || null,
            branchName: userData.branchName || userData.branch || null,
            status: userData.status
        };
    }
    
    next();
  } catch (error) {
    console.error('Error verifying Firebase token:', error);
    return res.status(401).json({ message: 'Unauthorized: Invalid token' });
  }
};

module.exports = verifyToken;
