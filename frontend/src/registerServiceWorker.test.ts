// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import { registerServiceWorker } from './registerServiceWorker';

const nav = (register = vi.fn(() => Promise.resolve())) =>
  ({ serviceWorker: { register } }) as unknown as Navigator;

it('registers the worker only in production builds', () => {
  const register = vi.fn(() => Promise.resolve());
  expect(registerServiceWorker({ PROD: false, MODE: 'development' }, nav(register))).toBe(false);
  expect(registerServiceWorker({ PROD: true, MODE: 'demo' }, nav(register))).toBe(false);
  expect(registerServiceWorker({ PROD: true, MODE: 'production' }, {} as Navigator)).toBe(false);
  expect(register).not.toHaveBeenCalled();
  Object.defineProperty(document, 'readyState', { value: 'complete', configurable: true });
  expect(registerServiceWorker({ PROD: true, MODE: 'production' }, nav(register))).toBe(true);
  expect(register).toHaveBeenCalledWith('/sw.js', { scope: '/', updateViaCache: 'none' });
});
