const express = require('express');
const cors = require('cors');
require('dotenv').config();

// Initialize App
const app = express();

// Middleware
app.use(cors({
    origin: true, // Reflect request origin (safest for mobile and web apps)
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    // ngrok-skip-browser-warning: sent by clients when the dev/QA backend is reached through an ngrok tunnel
    allowedHeaders: ['Origin', 'X-Requested-With', 'Content-Type', 'Accept', 'Authorization', 'Content-Length', 'ngrok-skip-browser-warning'],
    credentials: true
}));
app.options('{*path}', cors());

// Request logging middleware
app.use((req, res, next) => {
    const start = Date.now();
    res.on('finish', () => {
        const duration = Date.now() - start;
        console.log(`[${new Date().toISOString()}] ${req.method} ${req.originalUrl} - ${res.statusCode} (${duration}ms)`);
    });
    next();
});

// Routes Imports
const authRoutes = require('./routes/authRoutes');
const productRoutes = require('./routes/productRoutes');
const inventoryRoutes = require('./routes/inventoryRoutes');
const orderRoutes = require('./routes/orderRoutes');
const supplierRoutes = require('./routes/supplierRoutes');
const adminManagerRoutes = require('./routes/adminRoutes');
const staffRoutes = require('./routes/staffRoutes');
const branchRoutes = require('./routes/branchRoutes');
const attendanceRoutes = require('./routes/attendanceRoutes');
const taskRoutes = require('./routes/taskRoutes');
const licenseRoutes = require('./routes/licenseRoutes');
const categoryRoutes = require('./routes/categoryRoutes');
const ticketRoutes = require('./routes/ticketRoutes');
const formRoutes = require('./routes/formRoutes');
const cashRegisterRoutes = require('./routes/cashRegisterRoutes');
const deliveryRoutes = require('./routes/deliveryRoutes');
const scratchCardRoutes = require('./routes/scratchCardRoutes');
const dataStorageRoutes = require('./routes/dataStorageRoutes');
const reportRoutes = require('./routes/reportRoutes');
const notificationRoutes = require('./routes/notificationRoutes');
const settingsRoutes = require('./routes/settingsRoutes');
const uploadRoutes = require('./routes/uploadRoutes');

// Body parsers (our custom multipart middleware handles multipart/form-data separately)
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));

// Routes Mounting
const mountRoute = (path, router) => {
    app.use(path, router);
    app.use(path.replace('/api', ''), router);
};

mountRoute('/api/auth', authRoutes);
mountRoute('/api/staff', staffRoutes);
mountRoute('/api/branches', branchRoutes);
mountRoute('/api/licenses', licenseRoutes);
mountRoute('/api/tickets', ticketRoutes);
mountRoute('/api/deliveries', deliveryRoutes);
mountRoute('/api/admins', adminManagerRoutes);
mountRoute('/api/products', productRoutes);
mountRoute('/api/inventory', inventoryRoutes);
mountRoute('/api/orders', orderRoutes);
mountRoute('/api/suppliers', supplierRoutes);
mountRoute('/api/attendance', attendanceRoutes);
mountRoute('/api/tasks', taskRoutes);
mountRoute('/api/categories', categoryRoutes);
mountRoute('/api/forms', formRoutes);
mountRoute('/api/cash-registers', cashRegisterRoutes);
mountRoute('/api/scratch-cards', scratchCardRoutes);
mountRoute('/api/data-storage', dataStorageRoutes);
mountRoute('/api/reports', reportRoutes);
mountRoute('/api/notifications', notificationRoutes);
mountRoute('/api/settings', settingsRoutes);
mountRoute('/api/uploads', uploadRoutes);

// Root route for API health check
app.get('/', (req, res) => {
    res.json({ message: 'Welcome to Supermarket Management API' });
});

// Upload Error Handler
app.use((err, req, res, next) => {
    if (err.message === 'Only image files are allowed!') {
        return res.status(400).json({ error: err.message });
    }
    if (err.message && err.message.includes('file')) {
        return res.status(400).json({ error: 'File upload error', details: err.message });
    }
    next(err);
});

// Global Error Handler
app.use((err, req, res, next) => {
    console.error('SERVER ERROR: ', err.stack);
    res.status(err.status || 500).json({
        message: err.message || 'Something went wrong on the server',
        error: process.env.NODE_ENV === 'development' ? err : {}
    });
});

module.exports = app;
