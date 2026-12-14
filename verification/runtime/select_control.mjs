// Runs in the browser through Runtime.evaluate in the CDP smoke probes.
export async function chooseSelect(trigger, value) {
  if (!trigger) throw Error('Missing dropdown');
  const press = (element, key) =>
    element.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
  press(trigger, 'ArrowDown');
  for (let frame = 0; frame < 30; frame++) {
    const menu = document.getElementById(trigger.getAttribute('aria-controls'));
    if (menu) {
      const choices = [...menu.querySelectorAll('[data-choice-value]:not([aria-disabled="true"])')];
      const option = choices.find((item) => {
        const candidate = item.dataset.choiceValue;
        return value === undefined ? candidate && candidate !== '__choose' : candidate === value;
      });
      if (option) {
        press(option, 'Enter');
        return option.dataset.choiceValue;
      }
    }
    await new Promise((resolve) => requestAnimationFrame(resolve));
  }
  if (trigger.getAttribute('aria-expanded') === 'true') press(trigger, 'Escape');
  throw Error('Missing dropdown option ' + (value ?? '(first enabled)'));
}
