// Netlify Function that serves the whole Express API (netlify.toml routes every path here).
const serverless = require('serverless-http');
const app = require('../../src/app');

// serverless-http hands Express a request whose body is already a Buffer on req.body and that
// counts as fully read, so Express 5's body parsers skip it. Parse it here instead, and keep the
// raw bytes on req.rawBody, which the multipart middleware reads (as it does on Cloud Functions).
const parseBody = (req) => {
    const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    req.rawBody = raw;

    const type = (req.headers['content-type'] || '').toLowerCase();
    const text = raw.toString('utf8');
    try {
        if (type.includes('application/json')) {
            req.body = text ? JSON.parse(text) : {};
        } else if (type.includes('application/x-www-form-urlencoded')) {
            req.body = Object.fromEntries(new URLSearchParams(text));
        } else {
            // multipart/form-data is parsed by src/middleware/multipartMiddleware.js from req.rawBody.
            req.body = {};
        }
    } catch (error) {
        req.body = {};
        req.invalidJsonBody = true;
    }
};

module.exports.handler = serverless(app, {
    // The redirect may hand us either the original path (/api/...) or the function path;
    // stripping the function prefix makes both match the routes in src/app.js.
    basePath: '/.netlify/functions/api',
    // Return file downloads (e.g. data-storage exports) as binary, not as mangled text.
    binary: ['application/octet-stream', 'application/zip', 'application/pdf', 'image/*'],
    request: parseBody,
});
