import type { ReactNode } from 'react';
import { Check, ChevronLeft } from 'lucide-react';
import { ActionMenuSeparator } from '@/components/ui/action-menu';
import { cn } from '@/lib/utils';

/** One place an item can go: a folder, or a Brain. */
export interface MoveTarget {
  id: string;
  name: string;
  icon: ReactNode;
  /** 1-based nesting depth; indents a subfolder under its parent. */
  depth?: number;
}

interface MoveToMenuViewProps {
  /** Header of the view, the same words as the menu row that opened it. */
  title: string;
  targets: MoveTarget[];
  /** Where the item is now; shown ticked and not clickable. Null = "no folder". */
  currentId: string | null;
  /** Offers taking the item out of every folder, under this label. */
  noneLabel?: string;
  /** Said when there is nowhere else to go. */
  emptyHint: string;
  busy: boolean;
  onBack: () => void;
  onPick: (id: string | null) => void;
}

/**
 * The drill-down view behind "Move to folder" and "Move to Brain" in the
 * shared item menu, for snippets, prompts and Brain items alike. Same header,
 * rows and empty line on all three: only the noun and the list change.
 */
export function MoveToMenuView({
  title,
  targets,
  currentId,
  noneLabel,
  emptyHint,
  busy,
  onBack,
  onPick,
}: MoveToMenuViewProps) {
  const rows: (MoveTarget & { none?: boolean })[] = noneLabel
    ? [{ id: '', name: noneLabel, icon: null, none: true }, ...targets]
    : targets;
  const others = targets.filter((target) => target.id !== currentId);

  return (
    <>
      <button
        type="button"
        onClick={onBack}
        className="flex w-full items-center gap-2 rounded-[8px] px-2.5 py-1.5 text-left text-[13px] font-medium text-ink transition-colors hover:bg-bg-alt"
      >
        <ChevronLeft className="h-3.5 w-3.5 shrink-0 text-ink-subtle" />
        <span className="flex-1 truncate">{title}</span>
      </button>
      <ActionMenuSeparator />

      {others.length === 0 && !(noneLabel && currentId !== null) ? (
        <p className="px-2.5 py-2 text-[12px] leading-snug text-ink-subtle">{emptyHint}</p>
      ) : (
        <div className="max-h-[240px] overflow-y-auto">
          {rows.map((row) => {
            const id = row.none ? null : row.id;
            const current = id === currentId;
            return (
              <button
                key={row.none ? 'none' : row.id}
                type="button"
                role="menuitem"
                aria-current={current || undefined}
                disabled={busy || current}
                onClick={() => onPick(id)}
                style={{ paddingLeft: 10 + ((row.depth ?? 1) - 1) * 14 }}
                className={cn(
                  'flex w-full items-center gap-2.5 rounded-[8px] py-1.5 pr-2.5 text-left text-[13px] transition-colors hover:bg-bg-alt',
                  'disabled:cursor-not-allowed',
                  current ? 'text-ink' : 'text-ink disabled:opacity-50',
                  row.none && 'text-ink-muted',
                )}
              >
                {row.icon ? <span className="shrink-0 text-ink-subtle">{row.icon}</span> : null}
                <span className="min-w-0 flex-1 truncate" translate={row.none ? undefined : 'no'}>
                  {row.name}
                </span>
                {current && <Check className="h-3.5 w-3.5 shrink-0 text-primary" />}
              </button>
            );
          })}
        </div>
      )}
    </>
  );
}
