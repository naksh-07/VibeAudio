import { ChevronDown } from 'lucide-react';
import type { SelectHTMLAttributes } from 'react';

interface VibeSelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label: string;
}

/**
 * Clean tactile select wrapper eliminating raw browser chevron crowding.
 */
export function VibeSelect({ label, className = '', children, onChange, ...props }: VibeSelectProps) {
  return (
    <div className={`relative inline-flex items-center ${className}`}>
      <select
        aria-label={label}
        onChange={(e) => {
          onChange?.(e);
          e.currentTarget.blur();
        }}
        className="h-10 w-full appearance-none rounded-full bg-[var(--surface-sunken)] pr-8 pl-3.5 text-[12px] font-semibold text-[var(--ink-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
        {...props}
      >
        {children}
      </select>
      <ChevronDown
        aria-hidden="true"
        className="pointer-events-none absolute right-2.5 h-3.5 w-3.5 shrink-0 text-[var(--ink-tertiary)]"
      />
    </div>
  );
}
