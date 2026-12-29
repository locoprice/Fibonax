import { useCallback, useState } from 'react';
import { backwardDates, type SbFillField } from '@/lib/fillFormEngine';

/** `record` without `keys`, or `record` itself when it holds none of them. */
export function withoutKeys<T>(record: Record<string, T>, keys: readonly string[]): Record<string, T> {
  if (!keys.some((key) => key in record)) return record;
  const next = { ...record };
  for (const key of keys) delete next[key];
  return next;
}

export interface FillAnswers {
  values: Record<string, string>;
  /**
   * Formats picked in a field's Adjust panel. Beside `values` rather than in
   * it: the same kind of answer, given while the form is open and never saved.
   */
  fmts: Record<string, string>;
  /**
   * Menus whose Other choice is ticked, with what its box holds. Apart from
   * `values` so Other stays ticked while its box is still empty.
   */
  others: Record<string, string>;
  /**
   * Puts a write into the form, then empties every other closing date it left
   * before its opening one: the two steps a hand edit runs on every fill
   * surface. The write's own keys are kept as written, so a date typed digit
   * by digit is never wiped mid-way. Returns the keys it emptied, which no
   * longer hold anything the write or a page put there.
   */
  write: (fields: readonly SbFillField[], next: Readonly<Record<string, string>>) => string[];
  setValue: (fields: readonly SbFillField[], key: string, value: string) => void;
  setFormat: (key: string, format: string) => void;
  toggleOption: (fields: readonly SbFillField[], field: SbFillField, option: string, checked: boolean) => void;
  /**
   * The Other choice: ticking it opens its box, and what is typed there is the
   * answer. On a single-choice menu it stands in for the options.
   */
  toggleOther: (field: SbFillField, checked: boolean) => void;
  setOtherText: (field: SbFillField, text: string) => void;
  /** Unticks Other on menus that were just given one of their options. */
  dropOthers: (keys: readonly string[]) => void;
  /** Forgets every answer: a form opened again starts from its own defaults. */
  clear: () => void;
}

/**
 * What a person has answered in a fill form, and the rules every answer runs
 * through. Shared by the snippet editor's preview and a prompt's form, so the
 * two cannot treat the same field differently.
 *
 * @param onTouched  hears which fields an edit changed, so the caller can drop
 *                   what it was showing about them. Must be stable.
 */
export function useFillAnswers(onTouched: (keys: readonly string[]) => void): FillAnswers {
  const [values, setValues] = useState<Record<string, string>>({});
  const [fmts, setFmts] = useState<Record<string, string>>({});
  const [others, setOthers] = useState<Record<string, string>>({});

  const write = useCallback(
    (fields: readonly SbFillField[], next: Readonly<Record<string, string>>): string[] => {
      const held: Record<string, string> = {};
      for (const field of fields) held[field.key] = field.value;
      const emptied = backwardDates(fields, { ...held, ...next }, Object.keys(next));
      const all: Record<string, string> = { ...next };
      for (const key of emptied) all[key] = '';
      setValues((prev) => ({ ...prev, ...all }));
      return emptied;
    },
    [],
  );

  const setValue = useCallback(
    (fields: readonly SbFillField[], key: string, value: string) => {
      const emptied = write(fields, { [key]: value });
      onTouched([key, ...emptied]);
    },
    [write, onTouched],
  );

  const setFormat = useCallback((key: string, format: string) => {
    setFmts((prev) => ({ ...prev, [key]: format }));
  }, []);

  const dropOthers = useCallback((keys: readonly string[]) => {
    setOthers((prev) => withoutKeys(prev, keys));
  }, []);

  const toggleOption = useCallback(
    (fields: readonly SbFillField[], field: SbFillField, option: string, checked: boolean) => {
      if (!field.multiple) {
        // One answer: picking an option unticks Other.
        dropOthers([field.key]);
        setValue(fields, field.key, option);
        return;
      }
      const next = checked
        ? [...field.picks, option]
        : field.picks.filter((p) => p !== option);
      // A multi-choice menu resolves from one ", "-joined value, the same shape
      // the other fill surfaces store.
      setValue(fields, field.key, next.join(', '));
    },
    [setValue, dropOthers],
  );

  const toggleOther = useCallback(
    (field: SbFillField, checked: boolean) => {
      setOthers((prev) =>
        checked ? { ...prev, [field.key]: field.otherText } : withoutKeys(prev, [field.key]),
      );
      onTouched([field.key]);
    },
    [onTouched],
  );

  const setOtherText = useCallback(
    (field: SbFillField, text: string) => {
      setOthers((prev) => ({ ...prev, [field.key]: text }));
      onTouched([field.key]);
    },
    [onTouched],
  );

  const clear = useCallback(() => {
    setValues({});
    setFmts({});
    setOthers({});
  }, []);

  return { values, fmts, others, write, setValue, setFormat, toggleOption, toggleOther, setOtherText, dropOthers, clear };
}
