// Run every web test in Belgian time, the time zone of the app's users, so
// date tests (such as the daylight-saving gap) give the same result on CI
// (UTC) and on a developer machine. Jest gives each test file a copy of
// process.env, so a test file cannot change the time zone itself; the workers
// inherit this value because it is set before they start.
module.exports = async () => {
  process.env.TZ = 'Europe/Brussels';
};
