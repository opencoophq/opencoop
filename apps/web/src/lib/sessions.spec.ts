import { sanitizeSessions } from './sessions';

describe('sanitizeSessions', () => {
  it('keeps valid sessions', () => {
    const out = sanitizeSessions([
      { id: 'a', email: 'a@x.be', name: 'A', role: 'ADMIN', accessToken: 't', user: {} },
    ]);
    expect(out).toHaveLength(1);
    expect(out[0].name).toBe('A');
  });

  it('drops legacy entries without id or email and non-objects', () => {
    expect(
      sanitizeSessions([null, 'x', { email: 'a@x.be' }, { id: 'b' }, { id: 'c', email: 5 }]),
    ).toEqual([]);
  });

  it('turns a non-string name into undefined so it cannot crash a render', () => {
    const out = sanitizeSessions([{ id: 'a', email: 'a@x.be', name: { first: 'W' }, user: {} }]);
    expect(out[0].name).toBeUndefined();
  });

  it('returns [] for non-arrays', () => {
    expect(sanitizeSessions({ id: 'a' })).toEqual([]);
    expect(sanitizeSessions(undefined)).toEqual([]);
  });
});
