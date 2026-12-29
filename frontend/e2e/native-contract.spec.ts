import { accounts, company, expect, passwords, signIn, test } from './fixtures/workspace';

test.describe('E14/E18 native contracts through the test HTTPS gateway', () => {
  test.skip(
    process.env.QA_NATIVE_CONTRACT !== '1',
    'Requires a disposable HTTPS pilot with association documents enabled.',
  );

  for (const platform of ['ios', 'android'] as const) {
    test(`${platform} bearer survives web sign-in and revokes independently`, async ({
      request,
      playwright,
      baseURL,
    }, testInfo) => {
      expect(new URL(baseURL!).protocol).toBe('https:');
      const client = { 'X-Schach-Client': `${platform}/1.0.0 cap=1` };
      const login = await request.post('/api/auth/mobile-login', {
        headers: client,
        data: { email: accounts.member, password: passwords.demo },
      });
      expect(login.status()).toBe(200);
      expect(login.headers()['set-cookie']).toBeUndefined();
      const token: unknown = (await login.json()).token;
      expect(typeof token).toBe('string');
      expect(Boolean(token)).toBe(true);
      // A new web session must coexist with the native member's bearer.
      const web = await playwright.request.newContext({
        baseURL,
        ignoreHTTPSErrors: testInfo.project.use.ignoreHTTPSErrors,
      });
      const headers = { ...client, Authorization: `Bearer ${token}` };
      try {
        await signIn(web, 'founder');
        const cookies = (await web.storageState()).cookies;
        expect(
          cookies.some(
            (c) => c.name === 'schach_page_session' && c.path === '/' && c.secure && c.httpOnly,
          ),
        ).toBe(true);
        expect((await request.get('/api/auth/session', { headers: client })).status()).toBe(401);
        const member = await request.get(company + '/bootstrap', { headers });
        expect(member.status()).toBe(200);
        expect((await member.json()).me.email).toBe(accounts.member);
        expect((await request.post('/api/auth/logout', { headers })).status()).toBe(200);
        expect((await request.get('/api/auth/session', { headers })).status()).toBe(401);
        const restoredWeb = await web.get(company + '/bootstrap');
        expect(restoredWeb.status()).toBe(200);
        expect((await restoredWeb.json()).me.email).toBe(accounts.founder);
      } finally {
        await web.dispose();
      }
    });
  }

  test('serves the configured Apple and Android association documents directly', async ({
    request,
    baseURL,
  }) => {
    expect(new URL(baseURL!).protocol).toBe('https:');
    const bundle = 'com.schachengineers.workspace';
    const prefix = process.env.QA_NATIVE_APPLE_PREFIX || 'LOCALQA001';
    const fingerprint = process.env.QA_NATIVE_ANDROID_SHA256 || Array(32).fill('AB').join(':');
    const expected = {
      'apple-app-site-association': {
        applinks: {
          apps: [],
          details: [{ appID: `${prefix}.${bundle}`, paths: ['/access-link'] }],
        },
      },
      'assetlinks.json': [
        {
          relation: ['delegate_permission/common.handle_all_urls'],
          target: {
            namespace: 'android_app',
            package_name: bundle,
            sha256_cert_fingerprints: [fingerprint],
          },
        },
      ],
    };
    for (const [file, document] of Object.entries(expected)) {
      const path = '/.well-known/' + file;
      const get = await request.get(path, { maxRedirects: 0 });
      expect(get.status()).toBe(200);
      expect(get.headers()['content-type']).toMatch(/^application\/json\b/);
      expect(get.headers()['x-content-type-options']).toBe('nosniff');
      expect(await get.json()).toEqual(document);
      const head = await request.head(path, { maxRedirects: 0 });
      expect(head.status()).toBe(200);
      expect((await head.body()).length).toBe(0);
      const post = await request.post(path, { maxRedirects: 0 });
      expect(post.status()).toBe(405);
      expect(post.headers().allow).toBe('GET, HEAD');
    }
  });
});
