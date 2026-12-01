/** @jest-environment node */
import { coopExists } from './coop-exists';

function fakeFetch(status: number | 'error') {
  return jest.fn(async () => {
    if (status === 'error') throw new Error('ECONNREFUSED');
    return new Response('{}', { status });
  }) as unknown as typeof fetch;
}

describe('coopExists', () => {
  const env = process.env;
  beforeEach(() => {
    process.env = { ...env, API_URL: 'http://api:3001' };
  });
  afterAll(() => {
    process.env = env;
  });

  it('is false for a malformed slug without calling the API', async () => {
    const f = fakeFetch(200);
    expect(await coopExists('Blog_Test', f)).toBe(false);
    expect(await coopExists('blog.php', f)).toBe(false);
    expect(f).not.toHaveBeenCalled();
  });

  it('still looks up a reserved slug, because an older coop may use it', async () => {
    expect(await coopExists('about', fakeFetch(200))).toBe(true);
  });

  it('follows the API: 404 is false, 200 is true', async () => {
    expect(await coopExists('blog-test-xyz', fakeFetch(404))).toBe(false);
    expect(await coopExists('bronsgroen', fakeFetch(200))).toBe(true);
  });

  it('is null when the API cannot answer', async () => {
    expect(await coopExists('bronsgroen', fakeFetch(503))).toBeNull();
    expect(await coopExists('bronsgroen', fakeFetch('error'))).toBeNull();
  });

  it('is null when only a relative API URL is configured', async () => {
    process.env = { ...env, API_URL: '', NEXT_PUBLIC_API_URL: '/api' };
    expect(await coopExists('bronsgroen', fakeFetch(404))).toBeNull();
  });
});
