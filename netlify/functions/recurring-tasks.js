// Scheduled daily (see netlify.toml): creates today's instances of recurring tasks.
const { runRecurringTaskGeneration } = require('../../src/utils/cronJobs');

module.exports.handler = async () => {
    const result = await runRecurringTaskGeneration();
    return { statusCode: 200, body: JSON.stringify(result) };
};
