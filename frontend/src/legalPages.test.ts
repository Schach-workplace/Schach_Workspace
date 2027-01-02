// The public pages are made by scripts/legal-pages.mjs. Nobody changes them by hand.
import { expect, it } from 'vitest';
import { company, names, render, saved } from '../scripts/legal-pages.mjs';

it.each(names as string[])('%s.html is the page that the script makes', (name) => {
  expect(saved(name)).toBe(render(name));
});

it('says how meetings are written down', () => {
  const page = render('privacy');
  for (const words of ['every meeting is written down by itself', 'What guests say is not written down', 'No sound is kept', 'administrators of the company', 'the text is kept until the host deletes it'])
    expect(page).toContain(words);
});

it('has the three pages with the company and its address for questions', () => {
  expect([...names].sort()).toEqual(['delete-account', 'privacy', 'terms']);
  for (const name of names) expect(render(name)).toContain(company.email);
});
