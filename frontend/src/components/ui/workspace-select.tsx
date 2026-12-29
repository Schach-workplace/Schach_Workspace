import {
  Children,
  Fragment,
  isValidElement,
  useId,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from 'react';
import { Check, ChevronDown, Search } from 'lucide-react';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { cn } from '@/lib/utils';

type Option = { value?: string | number; disabled?: boolean; children: ReactNode };
type Group = { label: string; children: ReactNode };

function SelectOption({ children }: Option) {
  return children;
}

function SelectOptGroup({ children }: Group) {
  return children;
}

type Choice = {
  value: string;
  disabled?: boolean;
  label: string;
  group?: string;
};

function collectOptions(children: ReactNode, group?: string): Choice[] {
  return Children.toArray(children).flatMap((child) => {
    if (!isValidElement(child)) return [];
    if (child.type === Fragment) {
      return collectOptions((child.props as { children: ReactNode }).children, group);
    }
    if (child.type === SelectOptGroup) {
      const props = child.props as Group;
      return collectOptions(props.children, props.label);
    }
    if (child.type !== SelectOption) return [];
    const option = child.props as Option;
    const label = Children.toArray(option.children).join('');
    return [
      {
        value: String(option.value ?? label),
        disabled: option.disabled,
        label,
        group,
      },
    ];
  });
}

type TriggerProps = Pick<
  ComponentProps<'button'>,
  | 'id'
  | 'className'
  | 'disabled'
  | 'aria-label'
  | 'aria-disabled'
  | 'aria-describedby'
  | 'aria-required'
>;
type SingleProps = TriggerProps & {
  multiple?: false;
  value: string | number;
  onValueChange: (value: string) => void;
  onOpenChange?: (open: boolean) => void;
  required?: boolean;
  searchPlaceholder?: string;
  placeholder?: string;
};
type MultiProps = TriggerProps & {
  multiple: true;
  value: string[];
  onValueChange: (values: string[]) => void;
  placeholder?: string;
};

function WorkspaceSelect(props: (SingleProps | MultiProps) & { children: ReactNode }) {
  if (props.multiple) {
    const { multiple: _, children, ...multi } = props;
    return <MultiSelect {...multi} options={collectOptions(children)} />;
  }
  const {
    multiple: _,
    children,
    value,
    required,
    searchPlaceholder,
    placeholder,
    onValueChange,
    onOpenChange,
    disabled,
    ...trigger
  } = props;
  const options = collectOptions(children);
  const current = String(value);
  const emptyLabel =
    placeholder ?? options.find((option) => option.value === '')?.label ?? 'Choose an option';
  const selected = options.find(
    (option) => option.value === current && (!required || current !== ''),
  );
  if (searchPlaceholder) {
    return (
      <SearchableSelect
        {...trigger}
        disabled={disabled}
        value={current}
        required={required}
        placeholder={emptyLabel}
        searchPlaceholder={searchPlaceholder}
        options={options}
        onOpenChange={onOpenChange}
        onValueChange={onValueChange}
      />
    );
  }
  const groups = new Map<string | undefined, Choice[]>();
  for (const option of options) {
    if (required && option.value === '') continue;
    const group = groups.get(option.group);
    if (group) group.push(option);
    else groups.set(option.group, [option]);
  }

  return (
    <Select
      required={required}
      disabled={disabled}
      value={selected ? ':' + selected.value : ''}
      onValueChange={(next) => onValueChange(next.slice(1))}
      onOpenChange={onOpenChange}
    >
      <SelectTrigger {...trigger} value={current}>
        <SelectValue placeholder={emptyLabel} />
      </SelectTrigger>
      <SelectContent position="popper" align="start" collisionPadding={8}>
        {[...groups].map(([group, choices]) => (
          <SelectGroup key={group ?? ''}>
            {group && <SelectLabel>{group}</SelectLabel>}
            {choices.map((option) => (
              <SelectItem
                key={option.value}
                value={':' + option.value}
                data-choice-value={option.value}
                disabled={option.disabled}
              >
                {option.label}
              </SelectItem>
            ))}
          </SelectGroup>
        ))}
      </SelectContent>
    </Select>
  );
}

function searchText(value: string) {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

function SearchableSelect({
  value,
  options,
  placeholder,
  searchPlaceholder,
  required,
  onOpenChange,
  onValueChange,
  className,
  ...trigger
}: Omit<SingleProps, 'multiple'> & {
  options: Choice[];
  placeholder: string;
  searchPlaceholder: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeValue, setActiveValue] = useState<string>();
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);
  const words = searchText(query).split(/\s+/).filter(Boolean);
  const matching = options.filter((option) => {
    const label = searchText(option.label);
    return (!required || option.value !== '') && words.every((word) => label.includes(word));
  });
  const enabled = matching.filter((option) => !option.disabled);
  const active = enabled.find((option) => option.value === activeValue);
  const selected = options.find((option) => option.value === value);
  const optionId = (option: Choice) => `${listId}-${encodeURIComponent(option.value)}`;

  const changeOpen = (next: boolean) => {
    setOpen(next);
    setQuery('');
    setActiveValue(undefined);
    onOpenChange?.(next);
  };
  const choose = (option: Choice) => {
    onValueChange(option.value);
    changeOpen(false);
  };

  return (
    <Popover modal open={open} onOpenChange={changeOpen}>
      <PopoverTrigger
        {...trigger}
        data-slot="select-trigger"
        className={cn('flex items-center justify-between gap-1.5 border border-input', className)}
        value={value}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
          event.preventDefault();
          changeOpen(true);
        }}
      >
        {!selected && (
          <Search aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        )}
        <span data-slot="select-value" className="min-w-0 flex-1 truncate text-left">
          {selected?.label ?? placeholder}
        </span>
        <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="workspace-search-select"
        aria-label={searchPlaceholder}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          input.current?.focus();
        }}
      >
        <Input
          ref={input}
          role="combobox"
          aria-label={searchPlaceholder}
          aria-expanded="true"
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={active ? optionId(active) : undefined}
          aria-required={required}
          placeholder={searchPlaceholder}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActiveValue(undefined);
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'Enter') {
              event.preventDefault();
              const option = active ?? enabled[0];
              if (option) choose(option);
              return;
            }
            if (!enabled.length || (event.key !== 'ArrowDown' && event.key !== 'ArrowUp')) return;
            event.preventDefault();
            const index = active ? enabled.indexOf(active) : -1;
            const next =
              event.key === 'ArrowDown'
                ? enabled[(index + 1) % enabled.length]
                : enabled[
                    (index < 0 ? enabled.length - 1 : index - 1 + enabled.length) % enabled.length
                  ];
            setActiveValue(next.value);
            document.getElementById(optionId(next))?.scrollIntoView?.({ block: 'nearest' });
          }}
        />
        <div
          id={listId}
          role="listbox"
          aria-label={searchPlaceholder}
          className="min-h-0 overflow-y-auto"
        >
          {matching.map((option) => (
            <button
              key={option.value}
              id={optionId(option)}
              type="button"
              role="option"
              tabIndex={-1}
              data-slot="select-item"
              data-choice-value={option.value}
              data-highlighted={active === option ? '' : undefined}
              data-state={option.value === value ? 'checked' : 'unchecked'}
              aria-selected={option.value === value}
              disabled={option.disabled}
              className="flex w-full items-center justify-between gap-2 rounded-md py-1.5 pr-2 text-start hover:bg-accent disabled:opacity-50"
              onClick={() => choose(option)}
            >
              <span>{option.label}</span>
              {option.value === value && <Check aria-hidden="true" className="size-4 shrink-0" />}
            </button>
          ))}
        </div>
        {matching.length === 0 && (
          <p role="status" className="p-2 text-muted-foreground">
            No matching options.
          </p>
        )}
      </PopoverContent>
    </Popover>
  );
}

function MultiSelect({
  value,
  options,
  onValueChange,
  className,
  placeholder = 'Choose options',
  ...trigger
}: Omit<MultiProps, 'multiple'> & { options: Choice[] }) {
  const [search, setSearch] = useState('');
  const selected = new Set(value);
  const matching = options.filter((option) =>
    option.label.toLowerCase().includes(search.trim().toLowerCase()),
  );
  const summary =
    selected.size === 1
      ? (options.find((option) => selected.has(option.value))?.label ?? '1 selected')
      : selected.size
        ? `${selected.size} selected`
        : placeholder;

  return (
    <Popover modal onOpenChange={() => setSearch('')}>
      <PopoverTrigger
        {...trigger}
        data-slot="multi-select-trigger"
        className={cn('flex items-center justify-between gap-2', className)}
      >
        <span className="truncate">{summary}</span>
        <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      </PopoverTrigger>
      <PopoverContent align="start" className="workspace-multi-select" aria-label={placeholder}>
        {options.length > 6 && (
          <Input
            aria-label="Search options"
            placeholder="Search options"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        )}
        <div className="min-h-0 overflow-y-auto" role="group" aria-label="Available options">
          {matching.length === 0 && (
            <p className="p-2 text-muted-foreground">No matching options.</p>
          )}
          {matching.map((option) => (
            <Label key={option.value} className="workspace-multi-option">
              <Checkbox
                aria-label={option.label}
                checked={selected.has(option.value)}
                disabled={option.disabled}
                onCheckedChange={(checked) => {
                  if (checked) selected.add(option.value);
                  else selected.delete(option.value);
                  onValueChange(
                    options
                      .filter((choice) => selected.has(choice.value))
                      .map((choice) => choice.value),
                  );
                }}
              />
              <span>{option.label}</span>
            </Label>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}

export { WorkspaceSelect, SelectOption, SelectOptGroup };
