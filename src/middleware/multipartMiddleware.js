/**
 * Custom multipart/form-data middleware that works with both:
 * - Firebase Cloud Functions (where req.rawBody has the pre-consumed body)
 * - Local Express dev server (where the request stream is readable)
 *
 * Replaces multer as a drop-in — sets req.file and req.body identically.
 */
const Busboy = require('busboy');

function parseMultipart(req, allowedFields) {
    return new Promise((resolve, reject) => {
        const busboy = Busboy({
            headers: req.headers,
            limits: { fileSize: 10 * 1024 * 1024 }, // 10 MB
        });

        const fields = {};
        const files = {};
        const filePromises = [];

        busboy.on('field', (name, value) => {
            fields[name] = value;
        });

        busboy.on('file', (fieldname, stream, info) => {
            const { filename, mimeType } = info;
            
            const chunks = [];
            const filePromise = new Promise((resolveFile) => {
                stream.on('data', (chunk) => chunks.push(chunk));
                stream.on('end', () => {
                    const buffer = Buffer.concat(chunks);
                    if (!files[fieldname]) {
                        files[fieldname] = [];
                    }
                    files[fieldname].push({
                        fieldname,
                        originalname: filename,
                        mimetype: mimeType,
                        buffer,
                        size: buffer.length
                    });
                    console.log(`📎 File [${fieldname}] captured: ${filename}, size: ${buffer.length} bytes`);
                    resolveFile();
                });
            });
            filePromises.push(filePromise);
        });

        busboy.on('finish', async () => {
            try {
                await Promise.all(filePromises);
                resolve({ fields, files });
            } catch (err) {
                reject(err);
            }
        });
        
        busboy.on('error', (err) => reject(err));

        if (req.rawBody) {
            busboy.end(req.rawBody);
        } else {
            req.pipe(busboy);
        }
    });
}

/**
 * Drop-in replacement for multer.single(fieldName).
 * After this middleware, req.file and req.body are set exactly like multer.
 */
function single(fieldName) {
    return async (req, res, next) => {
        const ct = req.headers['content-type'] || '';
        if (!ct.includes('multipart/form-data')) {
            return next();
        }

        try {
            const { fields, files } = await parseMultipart(req, [fieldName]);
            req.body = fields;
            req.file = (files[fieldName] && files[fieldName][0]) || undefined;
            next();
        } catch (err) {
            next(err);
        }
    };
}

/**
 * Drop-in replacement for multer.fields([{ name, maxCount }]).
 * After this middleware, req.files (object keyed by field name) and req.body are set.
 */
function fields(fieldConfigs) {
    return async (req, res, next) => {
        const ct = req.headers['content-type'] || '';
        if (!ct.includes('multipart/form-data')) {
            return next();
        }

        try {
            const { fields: formFields, files } = await parseMultipart(req);
            req.body = formFields;
            // multer.fields returns { fieldName: [file, ...] }
            req.files = files;
            next();
        } catch (err) {
            next(err);
        }
    };
}

module.exports = { single, fields };
