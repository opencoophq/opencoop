import { parseArgs } from './register-extracts-retention';

describe('register-extracts-retention arguments', () => {
  it('reads the purge mode with an optional coop and dry run', () => {
    expect(parseArgs(['--purge-expired'])).toEqual({ mode: 'purge', dryRun: false });
    expect(parseArgs(['--', '--purge-expired', '--coop', 'demo', '--dry-run'])).toEqual({
      mode: 'purge',
      coop: 'demo',
      dryRun: true,
    });
  });

  it('reads the pseudonymise mode, which needs a coop', () => {
    expect(parseArgs(['--pseudonymise-shareholder', 'sh-1', '--coop', 'demo'])).toEqual({
      mode: 'pseudonymise',
      shareholderId: 'sh-1',
      coop: 'demo',
      dryRun: false,
    });
    expect(() => parseArgs(['--pseudonymise-shareholder', 'sh-1'])).toThrow(/--coop/);
  });

  it('refuses no mode, two modes, missing values and unknown flags', () => {
    expect(() => parseArgs([])).toThrow(/one of/);
    expect(() =>
      parseArgs(['--purge-expired', '--pseudonymise-shareholder', 'sh-1', '--coop', 'demo']),
    ).toThrow(/one of/);
    expect(() => parseArgs(['--pseudonymise-shareholder'])).toThrow(/Unknown argument/);
    expect(() => parseArgs(['--purge-expired', '--coop'])).toThrow(/Unknown argument/);
    expect(() => parseArgs(['--purge-expired', '--force'])).toThrow(/Unknown argument/);
  });
});
