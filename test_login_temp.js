require('dotenv').config();
const axios = require('axios');

async function testFirebaseLogin() {
    const email = 'superadmin@gmail.com';
    const password = '123456';
    const apiKey = process.env.FIREBASE_API_KEY;
    const authUrl = `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${apiKey}`;

    console.log(`Testing login for ${email} with API Key ${apiKey.substring(0, 5)}...`);
    
    try {
        const res = await axios.post(authUrl, { email, password, returnSecureToken: true });
        console.log('Success:', res.data);
    } catch (err) {
        console.error('Error Status:', err.response?.status);
        console.error('Error Data:', JSON.stringify(err.response?.data, null, 2) || err.message);
    }
}

testFirebaseLogin();
