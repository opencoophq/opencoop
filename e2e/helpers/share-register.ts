import { apiAs } from './charge-cards';

/** Turns the formal share register on for the seeded demo coop and returns its id. */
export async function enableFormalRegister(): Promise<string> {
  const me = await apiAs<{ adminCoops: Array<{ id: string; slug: string }> }>(
    'admin',
    'GET',
    '/auth/me',
  );
  const coop = me.adminCoops.find((c) => c.slug === 'demo');
  if (!coop) throw new Error('the e2e admin has no access to the demo coop');
  await apiAs('admin', 'PUT', `/admin/coops/${coop.id}/settings`, { formalRegisterEnabled: true });
  return coop.id;
}
