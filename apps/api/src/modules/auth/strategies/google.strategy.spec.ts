import { GoogleStrategy } from './google.strategy';

const strategy = new GoogleStrategy({ get: () => 'test' } as never);

async function emailFor(emails: unknown) {
  const done = jest.fn();
  await strategy.validate('at', 'rt', { id: 'g1', displayName: 'A', emails } as never, done);
  return done.mock.calls[0][1];
}

describe('GoogleStrategy.validate', () => {
  it('passes on an address Google verified', async () => {
    expect(await emailFor([{ value: 'a@example.com', verified: true }])).toEqual({
      googleId: 'g1',
      email: 'a@example.com',
      name: 'A',
    });
  });

  it.each([
    ['not verified', [{ value: 'a@example.com', verified: false }]],
    ['without the claim', [{ value: 'a@example.com' }]],
    ['without an address', undefined],
  ])('passes no email on when it is %s', async (_name, emails) => {
    expect((await emailFor(emails)).email).toBeUndefined();
  });
});
