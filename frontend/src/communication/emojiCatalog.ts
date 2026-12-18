import type { PickerEmoji, PickerGroup } from '../../../shared/communication/emoji';
import data from './emoji-unicode-18.txt?raw';

const groups: PickerGroup[] = [];
let items: PickerEmoji[] = [];
for (const line of data.split(/\r?\n/)) {
  if (line.startsWith('# group: ')) {
    items = [];
    groups.push({ group: line.slice(9), items });
  } else if (line && !line.startsWith('#')) {
    const [emoji, name] = line.split('\t');
    items.push({ emoji, name });
  }
}

export default groups;
