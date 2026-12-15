// Scheduled daily (see netlify.toml): licence expiry reminders.
const { runLicenseExpiryCheck } = require('../../src/utils/cronJobs');

module.exports.handler = async () => {
    const sent = await runLicenseExpiryCheck();
    return { statusCode: 200, body: JSON.stringify({ sent }) };
};
