import {
  fireEvent,
  screen as queries,
  within as bindQueries,
  type Matcher,
  type SelectorMatcherOptions,
  type waitForOptions,
} from '@testing-library/react';

// Radix pairs the visible trigger with an aria-hidden select for form validation.
// Label queries should target the control a person can actually interact with.
const labelSelector = ':not(select[aria-hidden="true"])';

type LabelQueries = Pick<typeof queries, 'getByLabelText' | 'findByLabelText' | 'queryByLabelText'>;

function withVisibleLabelQueries<T extends LabelQueries>(base: T): T {
  const labels: LabelQueries = {
    getByLabelText: <E extends HTMLElement>(name: Matcher, options?: SelectorMatcherOptions) =>
      base.getByLabelText<E>(name, { selector: labelSelector, ...options }),
    findByLabelText: <E extends HTMLElement>(
      name: Matcher,
      options?: SelectorMatcherOptions,
      waitOptions?: waitForOptions,
    ) => base.findByLabelText<E>(name, { selector: labelSelector, ...options }, waitOptions),
    queryByLabelText: <E extends HTMLElement>(name: Matcher, options?: SelectorMatcherOptions) =>
      base.queryByLabelText<E>(name, { selector: labelSelector, ...options }),
  };
  return { ...base, ...labels };
}

export const screen = withVisibleLabelQueries(queries);
export const within = (element: HTMLElement) => withVisibleLabelQueries(bindQueries(element));

export function openSelect(trigger: HTMLElement) {
  fireEvent.keyDown(trigger, { key: 'ArrowDown' });
  return screen.getByRole('listbox', { hidden: true });
}

export function closeSelect(menu: HTMLElement) {
  fireEvent.keyDown(menu, { key: 'Escape' });
}

export function chooseOption(trigger: HTMLElement, value: string | RegExp) {
  const menu = openSelect(trigger);
  const option =
    typeof value === 'string'
      ? Array.from(menu.querySelectorAll<HTMLElement>('[role="option"][data-choice-value]'))
          .find((item) => item.dataset.choiceValue === value)
      : within(menu).getByRole('option', { name: value });
  if (!option) throw new Error(`No option with value "${value}" in this menu.`);
  if (option instanceof HTMLButtonElement) fireEvent.click(option);
  else fireEvent.keyDown(option, { key: 'Enter' });
}

export function changeField(element: HTMLElement, init?: Record<string, unknown>) {
  if (element.dataset.slot === 'select-trigger') {
    const { value } = init?.target as { value: string | number };
    chooseOption(element, String(value));
    return;
  }
  fireEvent.change(element, init);
}
