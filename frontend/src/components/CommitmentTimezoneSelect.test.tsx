// @vitest-environment happy-dom
import { openSelect, closeSelect, screen, within } from '../test/select';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import CommitmentTimezoneSelect from './CommitmentTimezoneSelect';

// Counts renders of the select that carries every IANA timezone (~420 Radix items).
const selectRenders = vi.hoisted(() => ({ count: 0 }));
vi.mock('@/components/ui/workspace-select', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/ui/workspace-select')>();
  function CountingSelect(props: Parameters<typeof actual.WorkspaceSelect>[0]) {
    selectRenders.count++;
    return <actual.WorkspaceSelect {...props} />;
  }
  return { ...actual, WorkspaceSelect: CountingSelect };
});

afterEach(cleanup);

// C12/T006: parents such as MessageTaskConversion re-render on every keystroke,
// preview and confirmation and pass a new change handler each time. The long
// option list must only re-render when the timezone choice itself changes,
// and a choice must still reach the latest handler.
it('skips re-rendering the option list when only the change handler is new', () => {
  const first = vi.fn();
  const latest = vi.fn();
  const field = (value: string, onChange: (timezone: string) => void) => (
    <label>
      Commitment timezone
      <CommitmentTimezoneSelect value={value} workspaceTimezone="Asia/Kolkata" onChange={onChange} />
    </label>
  );
  const view = render(field('', first));
  const mounted = selectRenders.count;
  view.rerender(field('', latest));
  expect(selectRenders.count).toBe(mounted);

  const menu = openSelect(screen.getByRole('combobox', { name: 'Commitment timezone' }));
  const primary = within(menu).getByRole('group', { name: '' });
  fireEvent.keyDown(within(primary).getByRole('option', { name: 'UTC' }), { key: 'Enter' });
  expect(latest).toHaveBeenCalledWith('UTC');
  expect(first).not.toHaveBeenCalled();

  view.rerender(field('UTC', latest));
  expect(selectRenders.count).toBeGreaterThan(mounted);
  expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Commitment timezone' }).value).toBe(
    'UTC',
  );
});

it('defaults to the workspace timezone and offers explicit choices', () => {
  const onChange = vi.fn();
  render(
    <label>
      Commitment timezone
      <CommitmentTimezoneSelect value="" workspaceTimezone="Asia/Kolkata" onChange={onChange} />
    </label>,
  );
  const select = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Commitment timezone' });
  expect(select.value).toBe('Asia/Kolkata');
  const menu = openSelect(select);
  const primary = within(menu).getByRole('group', { name: '' });
  expect(within(primary).getByRole('option', { name: 'Asia/Kolkata' })).toBeTruthy();
  expect(within(menu).getAllByText('Asia/Kolkata', { exact: true })).toHaveLength(1);
  fireEvent.keyDown(within(primary).getByRole('option', { name: 'UTC' }), {
    key: 'Enter',
  });
  expect(onChange).toHaveBeenCalledWith('UTC');
});

it('preserves a saved IANA alias even when it is omitted from the browser list', () => {
  const onChange = vi.fn();
  render(
    <label>
      Commitment timezone
      <CommitmentTimezoneSelect
        value="Asia/Calcutta"
        workspaceTimezone="Asia/Kolkata"
        onChange={onChange}
      />
    </label>,
  );
  const select = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Commitment timezone' });
  expect(select.value).toBe('Asia/Calcutta');
  const menu = openSelect(select);
  const primary = within(menu).getByRole('group', { name: '' });
  expect(within(primary).getByRole('option', { name: 'Asia/Calcutta' })).toBeTruthy();
  closeSelect(menu);
  expect(onChange).not.toHaveBeenCalled();
});
