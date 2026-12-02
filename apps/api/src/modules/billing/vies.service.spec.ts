import { ViesService } from './vies.service';

describe('ViesService', () => {
  const service = new ViesService();
  const fetchMock = jest.fn();
  const realFetch = global.fetch;

  beforeAll(() => {
    global.fetch = fetchMock as unknown as typeof fetch;
    jest.spyOn((service as any).logger, 'warn').mockImplementation(() => undefined);
  });
  afterAll(() => {
    global.fetch = realFetch;
  });
  beforeEach(() => fetchMock.mockReset());

  const reply = (body: unknown, ok = true, status = 200) =>
    fetchMock.mockResolvedValue({ ok, status, json: async () => body });

  it('sends the prefix and number separately to the VIES REST API', async () => {
    reply({ valid: true, userError: 'VALID' });

    await expect(service.check('NL123456789B01')).resolves.toBe('VALID');

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-number');
    expect(JSON.parse(init.body)).toEqual({ countryCode: 'NL', vatNumber: '123456789B01' });
    expect(init.signal).toBeDefined();
  });

  it('returns INVALID for a real negative answer', async () => {
    reply({ valid: false, userError: 'INVALID' });
    await expect(service.check('DE123456789')).resolves.toBe('INVALID');
  });

  it.each([
    ['member state down', { valid: false, userError: 'MS_UNAVAILABLE' }],
    ['error wrapper', { actionSucceed: false, errorWrappers: [{ error: 'SERVICE_UNAVAILABLE' }] }],
    ['empty body', {}],
  ])('returns UNAVAILABLE for %s, never INVALID', async (_label, body) => {
    reply(body);
    await expect(service.check('FR40303265045')).resolves.toBe('UNAVAILABLE');
  });

  it('returns UNAVAILABLE on an HTTP error or a network failure', async () => {
    reply({}, false, 500);
    await expect(service.check('FR40303265045')).resolves.toBe('UNAVAILABLE');

    fetchMock.mockRejectedValue(new Error('timeout'));
    await expect(service.check('FR40303265045')).resolves.toBe('UNAVAILABLE');
  });
});
