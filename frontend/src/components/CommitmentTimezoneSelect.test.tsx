// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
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
  expect(within(select).getAllByRole('option', { name: 'Asia/Kolkata' })).toHaveLength(1);
  fireEvent.change(select, { target: { value: 'UTC' } });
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
  expect(within(select).getByRole('option', { name: 'Asia/Calcutta' })).toBeTruthy();
  expect(onChange).not.toHaveBeenCalled();
});
