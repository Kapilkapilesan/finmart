const app = require('./app');
const os = require('os');
const { startCronJobs } = require('./utils/cronJobs');
require('dotenv').config();

const PORT = process.env.APP_PORT || process.env.PORT || 5000;

// Initialize Cron Jobs (DISABLE_CRON=true on hosts that sleep, e.g. the Render dev/QA server)
if (process.env.DISABLE_CRON !== 'true') {
    startCronJobs();
}


// Function to get local IP address
const getLocalIP = () => {
    const interfaces = os.networkInterfaces();
    for (const devName in interfaces) {
        const iface = interfaces[devName];
        for (let i = 0; i < iface.length; i++) {
            const alias = iface[i];
            if (alias.family === 'IPv4' && alias.address !== '127.0.0.1' && !alias.internal) {
                return alias.address;
            }
        }
    }
    return '0.0.0.0';
};

const networkIP = getLocalIP();

app.listen(PORT, () => {
    console.log(`🚀 Server running on:`);
    console.log(`   - Local:    http://localhost:${PORT}`);
    console.log(`   - Network:  http://${networkIP}:${PORT}`);
});
