interface SelectCheckboxProps {
  checked: boolean;
  /** Names the row for screen readers: "Select Welcome email". */
  label: string;
  onChange: () => void;
  disabled?: boolean;
  title?: string;
}

// The tick box on a card (Prompts, Brains). It must not open the card it sits on.
export function SelectCheckbox({ checked, label, onChange, disabled, title }: SelectCheckboxProps) {
  return (
    <input
      type="checkbox"
      checked={checked}
      disabled={disabled}
      title={title}
      aria-label={label}
      onChange={onChange}
      onClick={(e) => e.stopPropagation()}
      className="h-4 w-4 shrink-0 cursor-pointer rounded border-line accent-primary disabled:cursor-not-allowed disabled:opacity-40"
    />
  );
}
