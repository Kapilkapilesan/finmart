const { onRequest } = require("firebase-functions/v2/https");
const { onSchedule } = require("firebase-functions/v2/scheduler");

// Global variable to cache the Express app instance across function invocations (Cold Start optimization)
let cachedApp;

/**
 * HTTPS Trigger (2nd Gen)
 * Exports the Express app. The app is lazy-loaded to speed up initialization 
 * and avoid deployment analysis timeouts.
 */
exports.api = onRequest({ 
  cors: false, // Handled within the Express app for more granular control
  region: 'us-central1', 
  memory: '512MiB',     
  timeoutSeconds: 120,
  invoker: 'public',
}, (req, res) => {
  if (!cachedApp) {
    console.log('[Initialization] Loading Express application...');
    cachedApp = require('./src/app');
  }
  return cachedApp(req, res);
});

/**
 * Scheduler Trigger (2nd Gen)
 * Runs daily to generate task instances from recurring templates.
 */
exports.generateDailyTaskInstances = onSchedule({
  schedule: '5 0 * * *',
  timeZone: 'UTC',
  region: 'us-central1',
  memory: '512MiB',
  timeoutSeconds: 300,
}, async (event) => {
  console.log('[Task Scheduler] Triggered at:', new Date().toISOString());
  const { ensureRecurringTaskInstances } = require('./src/utils/taskScheduler');
  const result = await ensureRecurringTaskInstances(new Date());
  console.log('[Task Scheduler] Generation result:', result);
});

