import { varyOnOrigin } from './request-host.service';

describe('varyOnOrigin', () => {
  it('adds Vary: Origin to every response and continues', () => {
    const res = { vary: jest.fn() };
    const next = jest.fn();
    varyOnOrigin({}, res, next);
    expect(res.vary).toHaveBeenCalledWith('Origin');
    expect(next).toHaveBeenCalledTimes(1);
  });
});
