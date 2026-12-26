// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { HELP_TOPICS, helpArticle } from '../../../shared/help';
import HelpCenter from './HelpCenter';

const pages = [
  { id: 'calendar' as const, label: 'Calendar' },
  { id: 'connect' as const, label: 'Connect' },
];
const meeting = helpArticle('plan-a-meeting')!;
beforeEach(() => {
  window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
  window.location.hash = '#/help';
});
afterEach(cleanup);
const go = async (hash: string) => {
  window.location.hash = hash;
  window.dispatchEvent(new HashChangeEvent('hashchange'));
};

it('shows every topic, and an article with both ways and the button to its page', async () => {
  const onOpen = vi.fn();
  render(<HelpCenter pages={pages} onOpen={onOpen} />);
  for (const { title } of HELP_TOPICS) expect(screen.getByText(title)).toBeTruthy();
  await go('#/help?article=plan-a-meeting');
  expect(await screen.findByRole('heading', { name: meeting.title })).toBe(document.activeElement);
  expect(screen.getByRole('region', { name: 'On the website' }).querySelectorAll('ol > li')).toHaveLength(meeting.web!.steps.length);
  expect(screen.getByRole('region', { name: 'In the app' }).querySelectorAll('ol > li')).toHaveLength(meeting.app!.steps.length);
  expect(document.body.textContent).not.toContain('**');
  fireEvent.click(screen.getByRole('button', { name: 'Open Calendar' }));
  expect(onOpen).toHaveBeenCalledExactlyOnceWith('calendar');
});

it('has no button to a page that this person does not have', async () => {
  window.location.hash = '#/help?article=plan-a-meeting';
  render(<HelpCenter pages={[]} onOpen={vi.fn()} />);
  expect(screen.getByRole('heading', { name: meeting.title })).toBeTruthy();
  expect(screen.queryByRole('button')).toBeNull();
});

it('explains one page of the website', () => {
  window.location.hash = '#/help?page=calendar';
  render(<HelpCenter pages={pages} onOpen={vi.fn()} />);
  expect(screen.getByRole('heading', { name: 'Help for Calendar' })).toBeTruthy();
  expect(screen.getByText(meeting.title)).toBeTruthy();
});

it('searches with own words, and a result leaves the search', async () => {
  render(<HelpCenter pages={pages} onOpen={vi.fn()} />);
  const search = screen.getByRole('searchbox', { name: 'Search the help' });
  fireEvent.change(search, { target: { value: 'how do I plan a meeting' } });
  expect((await screen.findByText(meeting.title)).closest('a')!.getAttribute('href')).toBe('#/help?article=plan-a-meeting');
  fireEvent.change(search, { target: { value: 'zebra' } });
  expect(await screen.findByText('No answer found')).toBeTruthy();
  fireEvent.change(search, { target: { value: 'plan meeting' } });
  await go('#/help?article=plan-a-meeting');
  await waitFor(() => expect((search as HTMLInputElement).value).toBe(''));
});
