import { useEffect, useId, useRef, useState } from 'react';
import type { NameEntry } from '@icinga-monitoring-map/shared';

interface Props {
  label: string;
  value: string;
  onCommit: (value: string) => void;
  search: (q: string, signal: AbortSignal) => Promise<NameEntry[]>;
  placeholder?: string;
  disabled?: boolean;
  testId?: string;
  /** Changing this re-runs the search (e.g. the selected host for services). */
  searchKey?: string;
}

const DEBOUNCE_MS = 250;

/** Autocomplete input: debounced server search; free text is allowed too. */
export function Combobox({ label, value, onCommit, search, placeholder, disabled, testId, searchKey }: Props) {
  const [text, setText] = useState(value);
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState<NameEntry[]>([]);
  const [active, setActive] = useState(-1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => setText(value), [value]);

  useEffect(() => {
    if (!open || disabled) return;
    const ctrl = new AbortController();
    const t = setTimeout(() => {
      setLoading(true);
      search(text, ctrl.signal)
        .then((r) => {
          setOptions(r);
          setError(null);
          setActive(-1);
        })
        .catch((e: unknown) => {
          if (!ctrl.signal.aborted) setError(e instanceof Error ? e.message : 'Search failed');
        })
        .finally(() => {
          if (!ctrl.signal.aborted) setLoading(false);
        });
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [text, open, disabled, search, searchKey]);

  const commit = (v: string) => {
    setText(v);
    setOpen(false);
    if (v.trim() !== value) onCommit(v.trim());
  };

  return (
    <label className="field combobox">
      <span>{label}</span>
      <input
        ref={inputRef}
        type="text"
        value={text}
        placeholder={placeholder}
        disabled={disabled}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        data-testid={testId}
        onFocus={() => setOpen(true)}
        onChange={(e) => {
          setText(e.target.value);
          setOpen(true);
        }}
        onBlur={() => commit(text)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setOpen(true);
            setActive((a) => Math.min(a + 1, options.length - 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActive((a) => Math.max(a - 1, 0));
          } else if (e.key === 'Enter') {
            e.preventDefault();
            const o = options[active];
            commit(o ? o.name : text);
            inputRef.current?.blur();
          } else if (e.key === 'Escape') {
            setText(value);
            setOpen(false);
          }
        }}
      />
      {open && !disabled && (
        <ul className="combobox-list" id={listId} role="listbox">
          {loading && options.length === 0 && <li className="muted">Searching…</li>}
          {error && <li className="error-text">{error}</li>}
          {!loading && !error && options.length === 0 && <li className="muted">No matches</li>}
          {options.map((o, i) => (
            <li
              key={o.name}
              role="option"
              aria-selected={i === active}
              className={i === active ? 'active' : ''}
              // mousedown so it fires before the input's blur
              onMouseDown={(e) => {
                e.preventDefault();
                commit(o.name);
              }}
            >
              <span>{o.name}</span>
              {o.displayName && o.displayName !== o.name && <small className="muted">{o.displayName}</small>}
            </li>
          ))}
        </ul>
      )}
    </label>
  );
}
