import { expect, test as base, type APIRequestContext, type Page } from '@playwright/test';

export const company = '/api/companies/c-schach';
export const secondary = '/api/companies/c-meridian';
export const passwords = {
  demo: 'SchachDemo!2026',
  baseline: 'FictionalQABaseline!26',
};

export const accounts = {
  founder: 'founder@schach.demo',
  ceo: 'ceo@schach.demo',
  head: 'head@schach.demo',
  member: 'member@schach.demo',
  finance: 'finance@schach.demo',
  viewer: 'viewer@workspace-qa.invalid',
  outsider: 'avni@meridian.demo',
};
export type Actor = keyof typeof accounts;

export async function signIn(request: APIRequestContext, actor: Actor) {
  const response = await request.post('/api/auth/login', {
    data: {
      email: accounts[actor],
      password: actor === 'viewer' ? passwords.baseline : passwords.demo,
    },
    maxRedirects: 0,
  });
  expect(response.status()).toBe(200);
}

export function destination(view: string, companyId = 'c-schach') {
  return process.env.QA_CANONICAL_PATHS === '1' ? `/w/${companyId}/${view}` : `/#${view}`;
}

export async function enter(page: Page, actor: Actor, view: string) {
  await signIn(page.request, actor);
  await page.goto(destination(view));
}

type Person = {
  id: string;
  active: boolean;
  name: string;
  role: string;
  email: string;
  membershipVersion: number;
};
type Bootstrap = { people: Person[]; me: Person; company: { id: string } };

export async function bootstrap(request: APIRequestContext, scope = company): Promise<Bootstrap> {
  const response = await request.get(`${scope}/bootstrap`);
  expect(response.status()).toBe(200);
  return response.json();
}

export const test = base.extend<{ qa: void }>({
  qa: [
    async ({ request }, use) => {
      const health = await request.get('/api/health', { maxRedirects: 0 });
      expect(health.status()).toBe(200);
      await use();
    },
    { auto: true },
  ],
});
export { expect };
