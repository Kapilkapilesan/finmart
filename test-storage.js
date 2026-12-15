require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { uploadImageToStorage } = require('./src/utils/storageUtils');

async function testStorage() {
    try {
        console.log("Reading test image...");
        // Path to the generated YES image
        const imagePath = "C:\\Users\\MSI\\.gemini\\antigravity\\brain\\8a56284c-329b-4881-847b-0bc32a27144e\\yes_image_1777524399240.png";
        
        const buffer = fs.readFileSync(imagePath);
        
        // Mocking multer file object
        const file = {
            buffer: buffer,
            originalname: 'yes_test_image.png',
            mimetype: 'image/png'
        };
        
        console.log("Uploading to Firebase Storage in 'temp' folder...");
        const url = await uploadImageToStorage(file, 'temp');
        
        console.log("Image uploaded successfully!");
        console.log("Stored URL:\\n", url);
        
        console.log("\\nAttempting to retrieve the image via URL to verify access...");
        const response = await fetch(url);
        
        if (response.ok) {
            console.log("Successfully retrieved the image via URL! Status:", response.status);
            console.log("Content-Type:", response.headers.get('content-type'));
            console.log("Content-Length:", response.headers.get('content-length'), "bytes");
            
            // Also retrieve it via admin sdk to be completely sure it's in the bucket
            const admin = require('./src/config/firebase');
            const bucket = admin.storage().bucket();
            
            // Extract the filename from the URL, it will be temp/uuid_filename
            const urlObj = new URL(url);
            let pathName = decodeURIComponent(urlObj.pathname);
            // pathname is like /v0/b/bucket/o/temp/uuid_yes_test_image.png
            const parts = pathName.split('/o/');
            if (parts.length > 1) {
                const storagePath = parts[1];
                const fileRef = bucket.file(storagePath);
                const [exists] = await fileRef.exists();
                console.log(`\\nFile existence check in bucket (${storagePath}):`, exists ? "YES - FOUND IN BUCKET" : "NO - NOT FOUND");
                
                // Retrieve back the image buffer from the bucket to prove we can download it via SDK
                console.log("Downloading image buffer back from Firebase Storage...");
                const [retrievedBuffer] = await fileRef.download();
                console.log(`Retrieved buffer size: ${retrievedBuffer.length} bytes. Matches original: ${retrievedBuffer.length === buffer.length}`);
            }
        } else {
            console.error("Failed to retrieve the image. Status:", response.status, response.statusText);
        }

        process.exit(0);

    } catch (error) {
        console.error("Error during storage test:", error);
        process.exit(1);
    }
}

testStorage();
