// @vitest-environment happy-dom
import { openSelect, closeSelect, screen, within } from '../test/select';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import CommitmentTimezoneSelect from './CommitmentTimezoneSelect';

afterEach(cleanup);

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
