/**
 * Run one agent pass without starting the web server. Used by the hosted GitHub Actions workflow.
 * `--scheduled` (default): run once per local day; exits early when today's scheduled run is already done.
 * `--manual`: always run.
 */
export {};

process.env.JOBLOOP_DEMO = '1';

const manual = process.argv.includes('--manual');
const dbm = await import('../server/db.js');
const { runAgent } = await import('../server/pipeline.js');
const { isValidTimezone, localDate, zonedParts } = await import('../server/util.js');

const settings = dbm.getSettings();
const tz = isValidTimezone(settings.automation.timezone) ? settings.automation.timezone : 'UTC';

if (!manual) {
  const today = zonedParts(new Date(), tz).date;
  const done = dbm
    .listRuns(30)
    .some(
      (r) =>
        r.trigger === 'scheduled' &&
        (r.status === 'completed' || r.status === 'partial') &&
        localDate(r.startedAt, tz) === today,
    );
  if (done) {
    console.log(`The scheduled run for ${today} is already done. Nothing to do.`);
    process.exit(0);
  }
}

let run;
try {
  run = await runAgent(manual ? 'manual' : 'scheduled');
} catch (err) {
  console.error('Agent could not start:', err instanceof Error ? err.message : String(err));
  process.exit(1);
}
for (const log of dbm.listRunLogs(run.id, 500)) {
  console.log(`[${log.level}] ${log.message}`);
}
console.log(`Run ${run.id}: ${run.status}. ${run.summary}${run.error ? ` (${run.error})` : ''}`);
process.exit(run.status === 'failed' ? 1 : 0);
