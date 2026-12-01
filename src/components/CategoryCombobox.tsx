import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Plus } from 'lucide-react';
import { CategoryConfig } from '../types/finance';
import { UNKNOWN_CATEGORY, UNKNOWN_SUBCATEGORY } from '../utils/categorizer';

interface ComboOption {
  category: string;
  subcategory: string;
  label: string;
  isUnknown?: boolean;
}

interface CategoryComboboxProps {
  categoryConfig: CategoryConfig;
  category: string;
  subcategory: string;
  onChange: (category: string, subcategory: string) => void;
  onRequestNewCategory?: (typedQuery?: string) => void;
  onRequestNewSubcategory?: (category: string, typedQuery?: string) => void;
  includeUnknown?: boolean;
  ariaLabel?: string;
  className?: string;
}

function scoreMatch(opt: ComboOption, queryLower: string, tokens: string[]): number {
  const catL = opt.category.toLowerCase();
  const subL = opt.subcategory.toLowerCase();
  const combined = `${catL} ${subL}`;

  if (!tokens.every((t) => combined.includes(t))) {
    return -1;
  }

  if (subL === queryLower) return 0;
  if (subL.startsWith(queryLower)) return 1;
  const wordRx = new RegExp(`\\b${queryLower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`);
  if (wordRx.test(subL)) return 2;
  if (subL.includes(queryLower)) return 3;
  if (catL.startsWith(queryLower)) return 4;
  if (wordRx.test(catL)) return 5;
  if (catL.includes(queryLower)) return 6;
  return 7;
}

export const CategoryCombobox: React.FC<CategoryComboboxProps> = ({
  categoryConfig,
  category,
  subcategory,
  onChange,
  onRequestNewCategory,
  onRequestNewSubcategory,
  includeUnknown = true,
  ariaLabel = 'Select category and subcategory',
  className = '',
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [highlightIdx, setHighlightIdx] = useState(0);
  const [menuPos, setMenuPos] = useState<{
    top: number;
    left: number;
    width: number;
    openUp: boolean;
  }>({ top: 0, left: 0, width: 280, openUp: false });

  const isUnk = !category || category === UNKNOWN_CATEGORY;
  const displayValue = isUnk
    ? `${UNKNOWN_CATEGORY} / ${UNKNOWN_SUBCATEGORY}`
    : `${category} — ${subcategory || 'General'}`;

  const allOptions: ComboOption[] = useMemo(() => {
    const list: ComboOption[] = includeUnknown
      ? [
          {
            category: UNKNOWN_CATEGORY,
            subcategory: UNKNOWN_SUBCATEGORY,
            label: `${UNKNOWN_CATEGORY} / ${UNKNOWN_SUBCATEGORY}`,
            isUnknown: true,
          },
        ]
      : [];
    for (const c of categoryConfig.categories) {
      const subs = c.subcategories.length > 0 ? c.subcategories : ['General'];
      for (const s of subs) {
        list.push({
          category: c.name,
          subcategory: s,
          label: `${c.name} — ${s}`,
        });
      }
    }
    return list;
  }, [categoryConfig, includeUnknown]);

  const filteredOptions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return allOptions;
    const tokens = q.split(/\s+/).filter(Boolean);
    const scored: Array<{ opt: ComboOption; score: number; idx: number }> = [];
    allOptions.forEach((opt, idx) => {
      const s = scoreMatch(opt, q, tokens);
      if (s >= 0) scored.push({ opt, score: s, idx });
    });
    scored.sort((a, b) => a.score - b.score || a.idx - b.idx);
    return scored.map((item) => item.opt);
  }, [allOptions, query]);

  const updatePosition = () => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    const openUp = spaceBelow < 250 && rect.top > 250;
    const width = Math.max(rect.width, 280);
    const left = Math.min(rect.left, Math.max(8, window.innerWidth - width - 8));
    setMenuPos({
      top: openUp ? rect.top - 4 : rect.bottom + 4,
      left,
      width,
      openUp,
    });
  };

  useEffect(() => {
    if (!isOpen) return;
    updatePosition();

    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        containerRef.current?.contains(target) ||
        dropdownRef.current?.contains(target)
      ) {
        return;
      }
      setIsOpen(false);
      setQuery('');
    };

    const handleReposition = () => updatePosition();
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('scroll', handleReposition, true);
    window.addEventListener('resize', handleReposition);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('scroll', handleReposition, true);
      window.removeEventListener('resize', handleReposition);
    };
  }, [isOpen]);

  useEffect(() => {
    setHighlightIdx(0);
  }, [query]);

  useEffect(() => {
    if (!isOpen || !listRef.current) return;
    const item = listRef.current.querySelector(`[data-idx="${highlightIdx}"]`);
    if (item && 'scrollIntoView' in item) {
      (item as HTMLElement).scrollIntoView({ block: 'nearest' });
    }
  }, [highlightIdx, isOpen]);

  const commitOption = (opt: ComboOption) => {
    onChange(opt.category, opt.subcategory);
    setIsOpen(false);
    setQuery('');
    inputRef.current?.blur();
  };

  const handleOpen = () => {
    updatePosition();
    setIsOpen(true);
    setQuery('');
    const currentIdx = allOptions.findIndex(
      (o) => o.category === category && o.subcategory === subcategory
    );
    setHighlightIdx(currentIdx >= 0 ? currentIdx : 0);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!isOpen) {
      if (e.key === 'ArrowDown' || e.key === 'Enter') {
        e.preventDefault();
        handleOpen();
      }
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightIdx((i) =>
        filteredOptions.length === 0 ? 0 : Math.min(filteredOptions.length - 1, i + 1)
      );
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightIdx((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const chosen = filteredOptions[highlightIdx] || filteredOptions[0];
      if (chosen) commitOption(chosen);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setIsOpen(false);
      setQuery('');
      inputRef.current?.blur();
    } else if (e.key === 'Tab') {
      if (query.trim() && filteredOptions.length > 0) {
        const chosen = filteredOptions[highlightIdx] || filteredOptions[0];
        if (chosen) onChange(chosen.category, chosen.subcategory);
      }
      setIsOpen(false);
      setQuery('');
    }
  };

  return (
    <div ref={containerRef} className={`relative inline-block w-full min-w-[210px] ${className}`}>
      <div className="relative flex items-center">
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-expanded={isOpen}
          aria-label={ariaLabel}
          value={isOpen ? query : displayValue}
          placeholder={isOpen ? 'Type to search (e.g. gas)...' : displayValue}
          onFocus={handleOpen}
          onClick={() => {
            if (!isOpen) handleOpen();
          }}
          onChange={(e) => {
            if (!isOpen) setIsOpen(true);
            setQuery(e.target.value);
          }}
          onKeyDown={handleKeyDown}
          className={`w-full pl-2.5 pr-7 py-1 text-xs rounded border focus:outline-none focus:ring-2 focus:ring-teal-600 truncate ${
            isOpen
              ? 'bg-white border-teal-600 text-slate-900'
              : isUnk
              ? 'border-amber-300 text-amber-800 bg-amber-50/40'
              : 'border-slate-300 text-slate-800 bg-white'
          }`}
        />
        <button
          type="button"
          tabIndex={-1}
          aria-label="Toggle category list"
          onMouseDown={(e) => {
            e.preventDefault();
            if (isOpen) {
              setIsOpen(false);
              setQuery('');
              inputRef.current?.blur();
            } else {
              inputRef.current?.focus();
            }
          }}
          className="absolute right-1.5 text-slate-400 hover:text-slate-600 p-0.5"
        >
          <ChevronDown className="w-3.5 h-3.5" />
        </button>
      </div>

      {isOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={dropdownRef}
            style={{
              position: 'fixed',
              left: menuPos.left,
              width: menuPos.width,
              ...(menuPos.openUp
                ? { bottom: window.innerHeight - menuPos.top }
                : { top: menuPos.top }),
            }}
            className="z-50 bg-white border border-slate-200 rounded-md shadow-lg overflow-hidden"
          >
            <div ref={listRef} className="max-h-60 overflow-y-auto divide-y divide-slate-50 py-1">
              {filteredOptions.length === 0 ? (
                <div className="px-3 py-2.5 text-xs text-slate-500">
                  No category or subcategory matches &ldquo;{query}&rdquo;
                </div>
              ) : (
                filteredOptions.map((opt, idx) => {
                  const isHighlighted = idx === highlightIdx;
                  const isCurrent =
                    opt.category === category && opt.subcategory === subcategory;
                  return (
                    <button
                      key={`${opt.category}|||${opt.subcategory}`}
                      data-idx={idx}
                      type="button"
                      onMouseEnter={() => setHighlightIdx(idx)}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        commitOption(opt);
                      }}
                      className={`w-full px-3 py-1.5 text-left text-xs flex items-center justify-between gap-2 ${
                        isHighlighted
                          ? 'bg-teal-50 text-teal-900'
                          : isCurrent
                          ? 'bg-slate-50 text-slate-900 font-medium'
                          : 'text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <span className="truncate">
                        {opt.isUnknown ? (
                          <span className="text-amber-800 font-medium">
                            {UNKNOWN_CATEGORY} / {UNKNOWN_SUBCATEGORY}
                          </span>
                        ) : (
                          <>
                            <span className="text-slate-500">{opt.category} — </span>
                            <span className="font-medium text-slate-900">
                              {opt.subcategory}
                            </span>
                          </>
                        )}
                      </span>
                      {isCurrent && (
                        <span className="text-[10px] font-mono text-teal-700 shrink-0">
                          current
                        </span>
                      )}
                    </button>
                  );
                })
              )}
            </div>

            {(onRequestNewCategory ||
              (onRequestNewSubcategory && categoryConfig.categories.length > 0)) && (
              <div className="border-t border-slate-200 bg-slate-50 px-2 py-1.5 flex flex-wrap gap-x-3 gap-y-1">
                {onRequestNewCategory && (
                  <button
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      const typed = query.trim();
                      setIsOpen(false);
                      setQuery('');
                      onRequestNewCategory(typed || undefined);
                    }}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-teal-700 hover:underline"
                  >
                    <Plus className="w-3 h-3" />
                    New Category &amp; Subcategory
                  </button>
                )}
                {onRequestNewSubcategory && categoryConfig.categories.length > 0 && (
                  <button
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      const typed = query.trim();
                      const targetCat = !isUnk
                        ? category
                        : categoryConfig.categories[0]?.name || '';
                      setIsOpen(false);
                      setQuery('');
                      onRequestNewSubcategory(targetCat, typed || undefined);
                    }}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-teal-700 hover:underline"
                  >
                    <Plus className="w-3 h-3" />
                    {!isUnk ? `New Subcategory in ${category}` : 'New Subcategory'}
                  </button>
                )}
              </div>
            )}
          </div>,
          document.body
        )}
    </div>
  );
};
