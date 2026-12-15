const crypto = require('crypto');
const admin = require('../config/firebase');
const { v4: uuidv4 } = require('uuid');

/**
 * Cloudinary upload, used when STORAGE_PROVIDER=cloudinary (dev/QA projects without Firebase Storage).
 * CLOUDINARY_URL has the standard form: cloudinary://<api_key>:<api_secret>@<cloud_name>
 * Production does not set STORAGE_PROVIDER, so it keeps using Firebase Storage.
 */
const uploadToCloudinary = async (file, folder) => {
    if (!process.env.CLOUDINARY_URL) {
        throw new Error('STORAGE_PROVIDER=cloudinary but CLOUDINARY_URL is not set.');
    }
    const url = new URL(process.env.CLOUDINARY_URL);
    const apiKey = decodeURIComponent(url.username);
    const apiSecret = decodeURIComponent(url.password);
    const cloudName = url.hostname;

    // Images/videos go through Cloudinary's media pipeline; documents (PDF etc.) are stored as
    // "raw" files, because free accounts block PDF delivery from the image pipeline.
    const isMedia = /^(image|video)\//.test(file.mimetype || '');
    const resourceType = isMedia ? 'image' : 'raw';
    const extension = (file.originalname || '').match(/\.[A-Za-z0-9]{1,8}$/)?.[0] || '';

    const rootFolder = process.env.CLOUDINARY_FOLDER || 'freshmart-dev';
    const params = {
        folder: `${rootFolder}/${folder}`,
        // Raw files keep their extension in the URL so they open/download correctly.
        public_id: isMedia ? uuidv4() : `${uuidv4()}${extension}`,
        timestamp: Math.floor(Date.now() / 1000),
    };
    const toSign = Object.keys(params).sort().map((key) => `${key}=${params[key]}`).join('&');
    const signature = crypto.createHash('sha1').update(toSign + apiSecret).digest('hex');

    const form = new FormData();
    form.append('file', new Blob([file.buffer], { type: file.mimetype }), file.originalname || 'upload');
    Object.entries(params).forEach(([key, value]) => form.append(key, String(value)));
    form.append('api_key', apiKey);
    form.append('signature', signature);

    const response = await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/${resourceType}/upload`, {
        method: 'POST',
        body: form,
    });
    const result = await response.json();
    if (!response.ok) {
        throw new Error(`Cloudinary upload failed: ${result?.error?.message || response.status}`);
    }

    console.log(`💾 Saved to Cloudinary: ${result.public_id} (${file.buffer?.length} bytes)`);
    return result.secure_url;
};

/**
 * Uploads a file and returns a client-accessible URL.
 * Firebase Storage by default; Cloudinary when STORAGE_PROVIDER=cloudinary.
 *
 * @param {Object} file - The file object from Multer (req.file)
 * @param {String} folder - The destination folder in the bucket (e.g. 'staff', 'tickets')
 * @returns {Promise<String>} The public download URL for the file
 */
const uploadImageToStorage = async (file, folder = 'uploads') => {
    if (!file) return null;

    if (process.env.STORAGE_PROVIDER === 'cloudinary') {
        try {
            return await uploadToCloudinary(file, folder);
        } catch (error) {
            console.error('Error uploading to Cloudinary:', error.message);
            throw new Error('Failed to upload image to storage');
        }
    }

    try {
        // Fall back to the bucket of whichever project the Admin SDK is connected to,
        // never a hardcoded one, so a dev setup can't upload into production.
        const projectId = admin.app().options.projectId || process.env.GCLOUD_PROJECT;
        const bucketName = process.env.APP_FIREBASE_STORAGE_BUCKET ||
                           process.env.FIREBASE_STORAGE_BUCKET ||
                           admin.app().options.storageBucket ||
                           `${projectId}.firebasestorage.app`;
        const bucket = admin.storage().bucket(bucketName);
        
        const originalName = file.originalname || 'upload.jpg';
        const fileName = `${folder}/${uuidv4()}_${originalName.replace(/\s+/g, '_')}`;
        const fileUpload = bucket.file(fileName);
        const downloadToken = uuidv4();

        console.log(`💾 Saving to Bucket: ${bucketName}, File: ${fileName}, Buffer is Buffer? ${Buffer.isBuffer(file.buffer)}, Size: ${file.buffer?.length} bytes`);
        
        const bufferToUpload = Buffer.from(file.buffer);
        await fileUpload.save(bufferToUpload, {
            metadata: { 
                contentType: file.mimetype,
                contentDisposition: 'inline',
                metadata: {
                    firebaseStorageDownloadTokens: downloadToken
                }
            },
            resumable: false
        });

        // Handle Emulator vs Production URLs
        const emulatorHost = process.env.FIREBASE_STORAGE_EMULATOR_HOST;
        
        if (emulatorHost) {
            return `http://${emulatorHost}/v0/b/${bucketName}/o/${encodeURIComponent(fileName)}?alt=media&token=${downloadToken}`;
        }

        return `https://firebasestorage.googleapis.com/v0/b/${bucketName}/o/${encodeURIComponent(fileName)}?alt=media&token=${downloadToken}`;
    } catch (error) {
        console.error('Error uploading image to Firebase Storage:', error);
        throw new Error('Failed to upload image to storage');
    }
};

module.exports = {
    uploadImageToStorage
};
