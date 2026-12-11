import { useId, useState, type ComponentPropsWithoutRef } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import './PasswordField.css';

type Props = Omit<ComponentPropsWithoutRef<'input'>, 'type' | 'id' | 'value'> & {
  label: string;
  value: string;
  hint?: string;
};

export default function PasswordField({ label, hint, value, ...input }: Props) {
  const id = useId();
  const [visible, setVisible] = useState(false);
  const [filled, setFilled] = useState(!!value);
  if (filled !== !!value) {
    setFilled(!!value);
    if (!value) setVisible(false);
  }

  return (
    <div className="field">
      <label className="field-label" htmlFor={id}>
        {label}
      </label>
      <div className="password-field-control">
        <input
          {...input}
          id={id}
          value={value}
          type={visible ? 'text' : 'password'}
          autoCapitalize="none"
          spellCheck={false}
          aria-describedby={hint ? `${id}-hint` : undefined}
        />
        <button
          type="button"
          className="icon-button password-field-toggle"
          aria-label={`${visible ? 'Hide' : 'Show'} ${label.toLowerCase()}`}
          aria-controls={id}
          disabled={input.disabled || !value}
          onClick={() => setVisible(!visible)}
        >
          {visible ? <EyeOff size={18} aria-hidden /> : <Eye size={18} aria-hidden />}
        </button>
      </div>
      {hint && <small id={`${id}-hint`}>{hint}</small>}
    </div>
  );
}
