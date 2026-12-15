const express = require('express');
const router = express.Router();
const authMiddleware = require('../middleware/authMiddleware');
const upload = require('../middleware/multipartMiddleware');
const { uploadImageToStorage } = require('../utils/storageUtils');

// Folders a client may upload into. `form-responses/<formId>` is checked separately.
const ALLOWED_FOLDERS = new Set(['uploads', 'tasks', 'tickets']);
const FORM_RESPONSE_FOLDER = /^form-responses\/[A-Za-z0-9_-]{1,64}$/;

router.use(authMiddleware);

// POST /api/uploads  (multipart: file, folder) -> { url }
// Used by clients that cannot upload to Firebase Storage directly (dev/QA with Cloudinary).
router.post('/', upload.single('file'), async (req, res) => {
    const folder = (req.body.folder || 'uploads').trim();
    if (!ALLOWED_FOLDERS.has(folder) && !FORM_RESPONSE_FOLDER.test(folder)) {
        return res.status(400).json({ message: 'Invalid upload folder.' });
    }
    if (!req.file) {
        return res.status(400).json({ message: 'No file uploaded.' });
    }

    try {
        const url = await uploadImageToStorage(req.file, folder);
        res.status(201).json({ url });
    } catch (error) {
        res.status(500).json({ message: 'Upload failed.' });
    }
});

module.exports = router;
