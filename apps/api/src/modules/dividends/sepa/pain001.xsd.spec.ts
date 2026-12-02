import { execFileSync } from 'child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { buildPain001 } from './pain001';
import { sampleInput } from './pain001-test-utils';

// The official XSD is not in the repo (licence unclear). Point PAIN001_XSD at a
// local copy to run this: PAIN001_XSD=/path/pain.001.001.09.xsd npx jest pain001.xsd
const xsd = process.env.PAIN001_XSD;
const describeXsd = xsd ? describe : describe.skip;

describeXsd('pain.001.001.09 against the official XSD', () => {
  let dir: string;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'pain001-'));
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  function validate(xml: string): void {
    const file = join(dir, `${Date.now()}-${Math.random()}.xml`);
    writeFileSync(file, xml, 'utf8');
    // Throws with xmllint's output when the document is not valid.
    execFileSync('xmllint', ['--noout', '--schema', xsd as string, file], { stdio: 'pipe' });
  }

  it('validates with debtor and creditor BICs', () => {
    expect(() => validate(buildPain001(sampleInput()))).not.toThrow();
  });

  it('validates with NOTPROVIDED as the debtor agent', () => {
    const input = sampleInput({ debtor: { name: 'Coop', iban: 'BE68539007547034', bic: null } });
    expect(() => validate(buildPain001(input))).not.toThrow();
  });

  it('rejects a document with a broken element order (the check is live)', () => {
    const xml = buildPain001(sampleInput()).replace('<PmtMtd>TRF</PmtMtd>', '');
    expect(() => validate(xml)).toThrow();
  });
});
