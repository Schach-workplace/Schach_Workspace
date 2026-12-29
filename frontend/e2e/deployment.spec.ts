import { expect, test } from './fixtures/workspace';

test('deployment serves the public shell and Go health on the same origin', async ({ request }) => {
  const shell = await request.get('/', { maxRedirects: 0 });
  expect(shell.status()).toBe(200);
  expect(shell.headers()['content-type']).toContain('text/html');
  expect(await shell.text()).toContain('Workspace');
  expect(
    (await request.get('/api/health', { maxRedirects: 0 })).headers()['content-type'],
  ).toContain('application/json');
});
