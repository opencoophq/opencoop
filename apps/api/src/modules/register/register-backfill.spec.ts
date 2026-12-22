import { parseBackfillArgs } from './register-backfill';

describe('parseBackfillArgs', () => {
  it('reads the known flags', () => {
    expect(
      parseBackfillArgs(['--', '--coop', 'demo', '--dry-run', '--max-corrections', '200']),
    ).toEqual({ coop: 'demo', dryRun: true, maxCorrections: 200 });
  });

  // The backfill is strict: a reconciliation mismatch blocks the marker, and no flag
  // overrides that (docs/register/formal-register.md, "A reconciliation mismatch").
  it.each(['--force', '--skip-reconciliation', '--ignore-mismatch'])('rejects %s', (flag) => {
    expect(() => parseBackfillArgs([flag])).toThrow(`Unknown argument: ${flag}`);
  });
});
