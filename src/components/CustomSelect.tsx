import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { HugeiconsIcon } from '@hugeicons/react';
import { ChevronDownIcon, Tick02Icon } from '@hugeicons/core-free-icons';

export interface SelectOption {
  value: string;
  label: string;
  description?: string;
}

interface CustomSelectProps {
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  placeholder?: string;
  prefix?: string;
  ariaLabel?: string;
  size?: 'sm' | 'md';
  fullWidth?: boolean;
  align?: 'left' | 'right';
  className?: string;
}

export function CustomSelect({
  value,
  onChange,
  options,
  placeholder = 'Pilih...',
  prefix,
  ariaLabel,
  size = 'md',
  fullWidth = true,
  align = 'left',
  className = '',
}: CustomSelectProps) {
  const [open, setOpen] = useState(false);
  const [highlightIdx, setHighlightIdx] = useState(0);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const listId = useId();

  const selectedIndex = useMemo(
    () => Math.max(0, options.findIndex((o) => o.value === value)),
    [options, value]
  );
  const selectedOption = options.find((o) => o.value === value);

  useEffect(() => {
    if (!open) return;
    setHighlightIdx(selectedIndex);
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [open, selectedIndex]);

  const handleSelect = (nextValue: string) => {
    onChange(nextValue);
    setOpen(false);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'Escape') {
      setOpen(false);
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open) {
        setOpen(true);
      } else {
        setHighlightIdx((i) => Math.min(options.length - 1, i + 1));
      }
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) {
        setOpen(true);
      } else {
        setHighlightIdx((i) => Math.max(0, i - 1));
      }
      return;
    }
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (!open) {
        setOpen(true);
      } else if (options[highlightIdx]) {
        handleSelect(options[highlightIdx].value);
      }
    }
  };

  const heightCls = size === 'sm' ? 'h-9 px-3 text-xs rounded-xl' : 'h-10 px-3 text-sm rounded-xl';

  return (
    <div
      ref={rootRef}
      className={`relative ${fullWidth ? 'w-full' : 'inline-block'} ${className}`}
    >
      <button
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-label={ariaLabel}
        onClick={() => setOpen((v) => !v)}
        onKeyDown={handleKeyDown}
        className={`${heightCls} ${
          fullWidth ? 'w-full' : 'min-w-[140px]'
        } flex items-center justify-between gap-2 border transition-all cursor-pointer bg-white dark:bg-[#14181E] text-[#11151B] dark:text-[#EDF0F4] ${
          open
            ? 'border-accent-solid shadow-[0_0_0_3px_var(--accent-soft)]'
            : 'border-[#E5E8EE] dark:border-[#262E3A] hover:border-[#CFD5DF] dark:hover:border-[#364152]'
        }`}
      >
        <span className="truncate flex items-center gap-1">
          {prefix && (
            <span className="text-[#6E7785] dark:text-[#8D97A7] shrink-0">{prefix}</span>
          )}
          <span className={selectedOption ? 'truncate font-medium' : 'text-[#8892A0] truncate'}>
            {selectedOption ? selectedOption.label : placeholder}
          </span>
        </span>
        <HugeiconsIcon
          icon={ChevronDownIcon}
          size={14}
          strokeWidth={1.85}
          className={`text-[#6E7785] dark:text-[#8D97A7] shrink-0 transition-transform duration-150 ${
            open ? 'rotate-180 text-accent' : ''
          }`}
        />
      </button>

      {open && (
        <ul
          id={listId}
          role="listbox"
          className={`absolute z-50 mt-1.5 min-w-full w-max max-w-[min(280px,calc(100vw-2rem))] max-h-60 overflow-y-auto rounded-xl border border-[#E5E8EE] dark:border-[#28303D] bg-white dark:bg-[#161B22] p-1.5 shadow-[0_12px_32px_rgba(15,23,42,0.12)] dark:shadow-[0_14px_36px_rgba(0,0,0,0.45)] ${
            align === 'right' ? 'right-0' : 'left-0'
          }`}
        >
          {options.length === 0 ? (
            <li className="px-3 py-2 text-xs text-[#6E7785] dark:text-[#8D97A7]">
              Tidak ada pilihan
            </li>
          ) : (
            options.map((opt, idx) => {
              const isSelected = opt.value === value;
              const isHighlighted = idx === highlightIdx;
              return (
                <li
                  key={opt.value || '__empty__'}
                  role="option"
                  aria-selected={isSelected}
                  onMouseEnter={() => setHighlightIdx(idx)}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    handleSelect(opt.value);
                  }}
                  className={`flex items-center justify-between gap-3 px-2.5 py-2 rounded-lg text-xs cursor-pointer transition-colors ${
                    isSelected
                      ? 'bg-accent-soft text-accent font-semibold'
                      : isHighlighted
                        ? 'bg-[#F3F5F8] dark:bg-[#1F2630] text-[#11151B] dark:text-[#EDF0F4]'
                        : 'text-[#374151] dark:text-[#C5CDD8]'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="truncate">{opt.label}</div>
                    {opt.description && (
                      <div className="text-[10px] font-normal text-[#6E7785] dark:text-[#8D97A7] truncate">
                        {opt.description}
                      </div>
                    )}
                  </div>
                  {isSelected && <HugeiconsIcon icon={Tick02Icon} size={14} strokeWidth={2} className="shrink-0" />}
                </li>
              );
            })
          )}
        </ul>
      )}
    </div>
  );
}
