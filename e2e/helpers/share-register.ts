import { execFileSync } from 'child_process';
import * as path from 'path';
import { apiAs } from './charge-cards';

const REPO_ROOT = path.resolve(__dirname, '..', '..');
// Same database the API web server uses (playwright.config.ts) unless CI sets one.
const DATABASE_URL =
  process.env.DATABASE_URL || 'postgresql://opencoop:opencoop@localhost:5433/opencoop_test';

/** The seeded demo coop's id. */
export async function demoCoopId(): Promise<string> {
  const me = await apiAs<{ adminCoops: Array<{ id: string; slug: string }> }>(
    'admin',
    'GET',
    '/auth/me',
  );
  const coop = me.adminCoops.find((c) => c.slug === 'demo');
  if (!coop) throw new Error('the e2e admin has no access to the demo coop');
  return coop.id;
}

/**
 * Starts the demo coop's register the way an operator does: the backfill CLI.
 * Idempotent: a second run appends nothing. A failure (exit code not 0) throws with
 * the CLI output, so a reconciliation mismatch fails the spec.
 */
export function backfillDemoRegister(): void {
  try {
    execFileSync(
      'pnpm',
      ['--filter', '@opencoop/api', 'register:backfill', '--', '--coop', 'demo'],
      { cwd: REPO_ROOT, env: { ...process.env, DATABASE_URL }, stdio: 'pipe', timeout: 120_000 },
    );
  } catch (error) {
    const e = error as { status?: number | null; stdout?: Buffer; stderr?: Buffer };
    throw new Error(
      `register backfill failed (exit ${e.status ?? 'none'}):\n` +
        `${e.stdout?.toString() ?? ''}${e.stderr?.toString() ?? ''}`,
    );
  }
}

export async function formalRegisterEnabled(coopId: string): Promise<boolean> {
  const settings = await apiAs<{ formalRegisterEnabled?: boolean }>(
    'admin',
    'GET',
    `/admin/coops/${coopId}/settings`,
  );
  return !!settings.formalRegisterEnabled;
}

export async function setFormalRegister(coopId: string, enabled: boolean): Promise<void> {
  await apiAs('admin', 'PUT', `/admin/coops/${coopId}/settings`, {
    formalRegisterEnabled: enabled,
  });
}
