// The public pages are made by scripts/legal-pages.mjs. Nobody changes them by hand.
import { expect, it } from 'vitest';
import { company, names, render, saved } from '../scripts/legal-pages.mjs';

it.each(names as string[])('%s.html is the page that the script makes', (name) => {
  expect(saved(name)).toBe(render(name));
});

it('has the three pages with the company and its address for questions', () => {
  expect([...names].sort()).toEqual(['delete-account', 'privacy', 'terms']);
  for (const name of names) expect(render(name)).toContain(company.email);
});
