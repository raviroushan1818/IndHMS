import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Plus } from 'lucide-react';
import { fmtQty, itemMatches } from './storeUtils';

/**
 * Searchable item combobox. `items` is the catalogue (with optional qty_on_hand).
 * `onCreate(name)` adds a "Create new item" option (used while receiving goods).
 */
export function ItemPicker({ items, value, onChange, onCreate, placeholder = 'Search item…', showStock = true, autoFocus = false, invalid = false }) {
  const selected = useMemo(() => items.find((i) => i.id === value) || null, [items, value]);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const wrapRef = useRef(null);
  const listRef = useRef(null);

  const matches = useMemo(() => items.filter((i) => itemMatches(i, query)).slice(0, 40), [items, query]);
  const showCreate = Boolean(onCreate && query.trim() && !items.some((i) => i.name.toLowerCase() === query.trim().toLowerCase()));
  const optionCount = matches.length + (showCreate ? 1 : 0);

  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => {
      if (!wrapRef.current?.contains(e.target)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  useEffect(() => setActive(0), [query]);

  useEffect(() => {
    listRef.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const choose = (idx) => {
    if (idx < matches.length) {
      onChange(matches[idx]);
    } else if (showCreate) {
      onCreate(query.trim());
    }
    setQuery('');
    setOpen(false);
  };

  const onKeyDown = (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      setActive((a) => Math.min(optionCount - 1, a + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === 'Enter' && open && optionCount) {
      e.preventDefault();
      choose(active);
    } else if (e.key === 'Escape') {
      setOpen(false);
    }
  };

  return (
    <div className={`st-picker ${invalid ? 'invalid' : ''}`} ref={wrapRef}>
      <input
        className="st-input"
        value={open ? query : selected ? selected.name : ''}
        placeholder={selected ? selected.name : placeholder}
        onFocus={() => setOpen(true)}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
        }}
        onKeyDown={onKeyDown}
        autoFocus={autoFocus}
        role="combobox"
        aria-expanded={open}
        aria-autocomplete="list"
        autoComplete="off"
      />
      <ChevronDown size={14} className="st-picker-caret" aria-hidden="true" />
      {open && (
        <div className="st-picker-menu" role="listbox" ref={listRef}>
          {matches.map((it, idx) => (
            <button
              type="button"
              key={it.id}
              role="option"
              aria-selected={it.id === value}
              data-active={idx === active}
              className={`st-picker-opt ${idx === active ? 'active' : ''}`}
              onMouseEnter={() => setActive(idx)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(idx)}
            >
              <span className="st-picker-name">
                {it.name}
                <small>
                  {it.code}
                  {it.barcode ? ` · ${it.barcode}` : ''}
                  {it.uom ? ` · ${it.uom}` : ''}
                </small>
              </span>
              {showStock && it.qty_on_hand !== undefined && (
                <span className={`st-picker-qty ${Number(it.qty_on_hand) > 0 ? '' : 'zero'}`}>{fmtQty(it.qty_on_hand)}</span>
              )}
            </button>
          ))}
          {showCreate && (
            <button
              type="button"
              data-active={active === matches.length}
              className={`st-picker-opt create ${active === matches.length ? 'active' : ''}`}
              onMouseEnter={() => setActive(matches.length)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(matches.length)}
            >
              <Plus size={14} /> Create new item “{query.trim()}”
            </button>
          )}
          {!optionCount && <div className="st-picker-empty">No matching items</div>}
        </div>
      )}
    </div>
  );
}
