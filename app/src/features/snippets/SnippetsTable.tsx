import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { format } from 'date-fns';
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, Loader2, Pin, Search, Send } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/layout/EmptyState';
import { SearchDetails } from '@/components/shared/SearchDetails';
import { SnippetIcon } from '@/components/shared/SnippetIcon';
import { LibraryEmptyActions } from '@/features/library/LibraryDialog';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { formatScore } from '@/lib/qualityScore';
import { lowestSnippetScore, type LowestScore } from '@/lib/snippetQuality';
import { useUnfinishedRule } from '@/lib/useUnfinishedRule';
import { useFrozenOrder } from '@/lib/frozenOrder';
import { ReviewStatusBadge } from '@/components/shared/ReviewStatusBadge';
import { UsageDescription } from '@/components/shared/UsageDescription';
import { DND_SNIPPET } from '@/features/org/FolderTree';
import { SnippetContextMenu } from '@/features/snippets/SnippetContextMenu';
import { SnippetRowActions } from '@/features/snippets/SnippetRowActions';
import {
  useFilteredSnippets,
  useSnippetListView,
  useSnippetStore,
} from '@/stores/snippetStore';
import type { SortColumn } from '@/stores/snippetStore';
import { useUiStore } from '@/stores/uiStore';
import { useLabelStore } from '@/stores/labelStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { resolveLabels } from '@/lib/labelUtils';
import type { Snippet, SnippetLanguage, SnippetRow } from '@/types/database';
import {
  baseSnippetName,
  groupSnippetsByLanguage,
  resolveActiveLanguage,
  resolveActiveVariant,
  type SnippetGroup,
} from '@/lib/snippetGrouping';
import { DEFAULT_TRIGGER_CONFIG } from '@/lib/triggerUtils';
import {
  isTopByUsage,
  snippetStatusWeak,
  sumUsage,
  validateSnippet,
  type TemplateValidation,
} from '@/lib/statusSignals';
import { attributionTitle, useUserNameResolver } from '@/lib/useUserNames';
import { useCanPushToNotion } from '@/lib/useCanPushToNotion';
import { cn } from '@/lib/utils';

interface MenuState {
  snippetId: string;
  /** The language the row was showing when the menu opened. */
  language: SnippetLanguage;
  x: number;
  y: number;
}

/**
 * Language pill palette — matches the mobile companion app at
 * app/public/mobile/index.html. Defined inline so each language gets the
 * correct tint without bloating tailwind.config.ts with language tokens.
 */
const LANG_STYLE: Record<Snippet['language'], string> = {
  EN:    'bg-[#EEF2FF] text-[#1B4FD8]',
  ES:    'bg-[#FFF7ED] text-[#C2410C]',
  IT:    'bg-[#F0FDF4] text-[#15803D]',
  FR:    'bg-[#F0FDFA] text-[#0D9488]',
  MULTI: 'bg-[#F5F3FF] text-[#7C3AED]',
};
const LANG_LABEL: Record<Snippet['language'], string> = {
  EN: 'English', ES: 'Español', IT: 'Italiano', FR: 'Français', MULTI: 'Multi',
};

function LangPill({ lang }: { lang: Snippet['language'] }) {
  return (
    <span
      translate="no"
      className={
        'inline-block rounded-md px-3 py-2 text-xs font-medium ' +
        LANG_STYLE[lang]
      }
    >
      {LANG_LABEL[lang]}
    </span>
  );
}

/**
 * Language switcher for a grouped row. Renders one clickable pill per available
 * language; the active pill is highlighted with a ring. Clicking switches which
 * variant the row displays (name stays put — only the per-language metadata and
 * edit target change). Clicks are isolated so they never open the edit dialog.
 */
function LangSwitcher({
  group,
  activeLang,
  onSelect,
}: {
  group: SnippetGroup;
  activeLang: SnippetLanguage;
  onSelect: (lang: SnippetLanguage) => void;
}) {
  return (
    <div className="grid grid-cols-2 gap-2" onClick={(e) => e.stopPropagation()}>
      {group.languages.map((lang) => {
        const variant = group.byLang.get(lang);
        if (variant === undefined) return null;
        const isActive = lang === activeLang;
        return (
          <button
            key={lang}
            type="button"
            translate="no"
            onClick={() => onSelect(lang)}
            aria-pressed={isActive}
            title={`Show ${LANG_LABEL[lang]} version`}
            className={cn(
              'min-h-11 rounded-md px-3 py-2 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-card',
              LANG_STYLE[lang],
              isActive
                ? 'ring-2 ring-primary/50 ring-offset-1 ring-offset-card'
                : 'hover:ring-1 hover:ring-primary/30',
            )}
          >
            {LANG_LABEL[lang]}
          </button>
        );
      })}
    </div>
  );
}

/**
 * Shortcut tag — two separate chips: a muted trigger chip (the configured
 * prefix) beside the shortcut chip. The trigger is a user setting, never
 * hardcoded (mirrors PromptBlockEditor). Stored triggers are mixed — some
 * already carry the prefix — so strip one leading occurrence to keep the two
 * chips clean and non-duplicated. See DESIGN_SYSTEM.md (shortcut tag).
 */
function ShortcutTag({ trigger }: { trigger: string }) {
  const snippetTrigger =
    useSettingsStore((s) => s.profile?.trigger_snippet_seq) ||
    DEFAULT_TRIGGER_CONFIG.snippetTrigger;
  const shortcut = trigger.startsWith(snippetTrigger)
    ? trigger.slice(snippetTrigger.length)
    : trigger;
  return (
    <span className="flex min-w-0 items-start gap-1" translate="no">
      <code className="shrink-0 rounded-md bg-bg-alt px-2 py-0.5 font-mono text-xs font-semibold text-ink-muted">
        {snippetTrigger}
      </code>
      <code className="min-w-0 break-all rounded-md bg-primary-light px-2 py-0.5 font-mono text-xs font-semibold text-primary">
        {shortcut}
      </code>
    </span>
  );
}

function SortableColumnHeader({ column, label }: { column: SortColumn; label: string }) {
  const sortBy = useSnippetStore((s) => s.sortBy);
  const sortDir = useSnippetStore((s) => s.sortDir);
  const setSortBy = useSnippetStore((s) => s.setSortBy);
  const isActive = sortBy === column;
  const Icon = isActive ? (sortDir === 'asc' ? ArrowUp : ArrowDown) : ArrowUpDown;

  return (
    <button
      type="button"
      onClick={() => setSortBy(column)}
      className={cn(
        'inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider transition-colors',
        isActive ? 'text-primary' : 'text-ink-subtle hover:text-ink',
      )}
    >
      {label}
      <Icon className={cn('h-3 w-3', !isActive && 'opacity-40')} />
    </button>
  );
}

/**
 * How much room the list has. It decides which columns the list shows, so the
 * list always fits the space it is given and never scrolls sideways. Measured
 * on the list, not the screen: the sidebar and the folder rail both take room
 * from it.
 */
type ListWidth = 'wide' | 'medium' | 'narrow';
const WIDE_FROM = 960;
const MEDIUM_FROM = 560;

function useListWidth(): [(el: HTMLDivElement | null) => void, ListWidth] {
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const [width, setWidth] = useState<ListWidth>('wide');

  useLayoutEffect(() => {
    if (!el) return;
    const measure = () => {
      const px = el.clientWidth;
      setWidth(px >= WIDE_FROM ? 'wide' : px >= MEDIUM_FROM ? 'medium' : 'narrow');
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [el]);

  return [setEl, width];
}

const PAGE_SIZE_OPTIONS = [10, 25, 100] as const;
const snippetId = (row: SnippetRow): string => row.id;
type PageSize = (typeof PAGE_SIZE_OPTIONS)[number];

export function SnippetsTable() {
  // Held in place once a snippet is opened, so a save does not move the row
  // the person is about to click (lib/frozenOrder.ts).
  const editorOpen = useUiStore((s) => s.newSnippetOpen || s.editSnippetId !== null);
  const rows = useFrozenOrder(useFilteredSnippets(), editorOpen, useSnippetListView(), snippetId);
  // Collapse translated variants (sharing a base trigger) into one row each.
  const groups = useMemo(() => groupSnippetsByLanguage(rows), [rows]);
  const loading = useSnippetStore((s) => s.loading);
  // Status badges read the whole library, not the filtered page: "top" is
  // relative to every snippet the user owns, so paging or filtering never
  // changes which rows earn the trophy. Compared group-to-group, since a
  // translated snippet's expansions are spread across its variant rows.
  const library = useSnippetStore((s) => s.snippets);
  const libraryMax = useMemo(
    () =>
      groupSnippetsByLanguage(library).reduce(
        (max, group) => Math.max(max, sumUsage(group.variants)),
        0,
      ),
    [library],
  );
  // Validate once per data change rather than once per render.
  const issues = useMemo(() => {
    const map = new Map<string, TemplateValidation>();
    for (const snippet of library) {
      const result = validateSnippet(snippet);
      if (!result.ok) map.set(snippet.id, result);
    }
    return map;
  }, [library]);
  // The quality score of each snippet's weakest language, for the "Needs work"
  // badge. Waits for the shared "looks unfinished" rule, so the badge never
  // shows a score the editor would not.
  const { rule: unfinishedRule } = useUnfinishedRule();
  const weakScores = useMemo(() => {
    const map = new Map<string, LowestScore>();
    if (!unfinishedRule) return map;
    for (const snippet of library) {
      const lowest = lowestSnippetScore(snippet, unfinishedRule);
      if (lowest && snippetStatusWeak(lowest.score)) map.set(snippet.id, lowest);
    }
    return map;
  }, [library, unfinishedRule]);
  const pushSnippetToNotion = useSnippetStore((s) => s.pushSnippetToNotion);
  const notionPushingIds = useSnippetStore((s) => s.notionPushingIds);
  // Only the team whose Notion database the push writes to sees the column.
  const canPushNotion = useCanPushToNotion();
  const setFolder = useSnippetStore((s) => s.setSelectedFolder);
  const setLanguageFilter = useSnippetStore((s) => s.setLanguageFilter);
  const setLabelFilter = useSnippetStore((s) => s.setLabelFilter);
  const selectedIds = useSnippetStore((s) => s.selectedIds);
  const setSnippetsSelected = useSnippetStore((s) => s.setSnippetsSelected);
  const openEditSnippet = useUiStore((s) => s.openEditSnippet);
  const openNewSnippet = useUiStore((s) => s.openNewSnippet);
  // Labels are per row, like every other per-language column here: switching a
  // grouped row's language switches which variant's labels it shows.
  const labelCatalog = useLabelStore((s) => s.labels);
  const labelAssignments = useLabelStore((s) => s.snippetLabels);
  const resolveUserName = useUserNameResolver();
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [listRef, listWidth] = useListWidth();
  // Folder and Updated have a column of their own on a wide list, Shortcut and
  // Usage from a medium one. Below that, the same facts sit under the name.
  const showFolderAndUpdated = listWidth === 'wide';
  const showShortcutAndUsage = listWidth !== 'narrow';

  // Active language variant per group key — drives which variant's metadata and
  // edit target a grouped row shows. Defaults (no entry) resolve to EN/master.
  const [activeByKey, setActiveByKey] = useState<Record<string, SnippetLanguage>>({});

  // Pagination state
  const [pageSize, setPageSize] = useState<PageSize>(25);
  const [currentPage, setCurrentPage] = useState(1);

  // Read filter state to reset to page 1 whenever the visible set changes
  const filterFolder = useSnippetStore((s) => s.selectedFolderId);
  const filterLang = useSnippetStore((s) => s.languageFilter);
  const filterLabels = useSnippetStore((s) => s.labelFilter);
  const filterSortBy = useSnippetStore((s) => s.sortBy);
  const filterSortDir = useSnippetStore((s) => s.sortDir);

  useEffect(() => {
    setCurrentPage(1);
  }, [filterFolder, filterLang, filterLabels, filterSortBy, filterSortDir]);

  // Derived pagination values — paginate over groups, not raw rows.
  const totalGroups = groups.length;
  const totalPages = Math.max(1, Math.ceil(totalGroups / pageSize));
  const safePage = Math.min(currentPage, totalPages);
  const startIdx = (safePage - 1) * pageSize;
  const endIdx = Math.min(startIdx + pageSize, totalGroups);
  const pageGroups = groups.slice(startIdx, endIdx);

  // Selection operates on the underlying snippet rows. Checking a grouped row
  // selects every language variant it represents, so bulk move/delete act on
  // the whole snippet. Scoped to the current page.
  const pageVariantIds = pageGroups.flatMap((g) => g.variants.map((v) => v.id));
  const allSelected =
    pageVariantIds.length > 0 && pageVariantIds.every((id) => selectedIds.has(id));
  const someSelected = !allSelected && pageVariantIds.some((id) => selectedIds.has(id));

  const masterCheckboxRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (masterCheckboxRef.current) {
      masterCheckboxRef.current.indeterminate = someSelected;
    }
  }, [someSelected]);

  const activeMenuSnippet: SnippetRow | null =
    menu !== null ? rows.find((r) => r.id === menu.snippetId) ?? null : null;

  if (loading && rows.length === 0) {
    return (
      <div className="flex flex-col gap-2">
        {Array.from({ length: 6 }).map((_, i) => (
          <div
            key={i}
            className="h-12 animate-pulse rounded-[12px] border border-line bg-card"
          />
        ))}
      </div>
    );
  }

  if (library.length === 0) {
    return (
      <EmptyState
        icon={SnippetIcon}
        title="No snippets yet"
        description="A snippet holds text you type often. Create one, or start from the library."
        action={<LibraryEmptyActions section="snippets" newLabel="New snippet" onNew={openNewSnippet} />}
      />
    );
  }

  if (rows.length === 0) {
    return (
      <EmptyState
        icon={Search}
        title="No snippets match your filters"
        description="Try a different folder, or clear the filters."
        action={
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setFolder(null);
              setLanguageFilter(null);
              setLabelFilter([]);
            }}
          >
            Clear filters
          </Button>
        }
      />
    );
  }

  async function handleNotionPush(e: React.MouseEvent, id: string) {
    e.stopPropagation();
    try {
      await pushSnippetToNotion(id);
    } catch {
      // Error surfaces via store.error → page-level banner.
    }
  }

  function handleMasterChange() {
    setSnippetsSelected(pageVariantIds, !allSelected);
  }

  // The list always fits the room it has and never scrolls sideways. The
  // columns have set widths (table-fixed), so a long name is cut short instead
  // of widening the list, and on a narrower list the columns that no longer fit
  // hand their facts to the name cell (useListWidth above).
  //
  // Vertically it takes exactly the height of the rows it holds, and how many
  // rows are on screen is the reader's own choice: 10, 25 or 100 from the
  // footer below. The header scrolls away with the page like any other table's.
  return (
    <div ref={listRef} className="overflow-hidden rounded-[16px] border border-line bg-card">
      <table className="w-full table-fixed border-collapse text-sm">
        <thead>
          <tr className="text-left">
            {/* Master checkbox */}
            <th className="sticky top-0 z-10 w-10 border-b border-line bg-bg-alt px-3 py-3">
              <input
                ref={masterCheckboxRef}
                type="checkbox"
                checked={allSelected}
                onChange={handleMasterChange}
                aria-label="Select all visible snippets"
                className="h-4 w-4 cursor-pointer rounded accent-primary"
              />
            </th>
            <th className="sticky top-0 z-10 border-b border-line bg-bg-alt px-3 py-3 2xl:px-5">
              <SortableColumnHeader column="name" label="Name" />
            </th>
            {showShortcutAndUsage && (
              <th className="w-[20%] sticky top-0 z-10 border-b border-line bg-bg-alt px-3 py-3 2xl:px-5 text-[11px] font-semibold uppercase tracking-wider text-ink-subtle">
                Shortcut
              </th>
            )}
            {showFolderAndUpdated && (
              <>
                <th className="w-[13%] sticky top-0 z-10 border-b border-line bg-bg-alt px-3 py-3 2xl:px-5 text-[11px] font-semibold uppercase tracking-wider text-ink-subtle">
                  Folder
                </th>
                <th className="w-[19%] sticky top-0 z-10 border-b border-line bg-bg-alt px-3 py-3 2xl:px-5">
                  <SortableColumnHeader column="updated_at" label="Updated" />
                </th>
              </>
            )}
            {showShortcutAndUsage && (
              <th className="w-[92px] 2xl:w-[108px] sticky top-0 z-10 border-b border-line bg-bg-alt px-3 py-3 2xl:px-5 text-right">
                <SortableColumnHeader column="usage_count" label="Usage" />
              </th>
            )}
            {canPushNotion && (
              <th
                className="sticky top-0 z-10 w-14 border-b border-line bg-bg-alt px-3 py-3 2xl:w-16 2xl:px-4 text-center"
                title="Mirror snippets to your team's Notion database (not team sharing)"
              >
                <Send className="mx-auto h-3.5 w-3.5 text-ink-subtle" />
              </th>
            )}
            <th
              className="sticky top-0 z-10 w-[96px] border-b border-line bg-bg-alt pl-2 pr-4 py-3"
              aria-label="Actions"
            />
          </tr>
        </thead>
        <tbody>
          {pageGroups.map((group, i) => {
            // The active variant supplies every per-language column (shortcut,
            // folder, updated, usage) and is the edit / push / action
            // target. The displayed name comes from the master and stays put
            // when the user switches language.
            const activeLang = resolveActiveLanguage(group, activeByKey[group.key]);
            const row = resolveActiveVariant(group, activeLang);
            const trigger = row.triggers[0] ?? '';
            const isLast = i === pageGroups.length - 1;
            const multiLang = group.languages.length > 1;
            const displayName = multiLang ? baseSnippetName(group.master.name) : group.master.name;
            // Translations in one bodies map share a saved timestamp. Name
            // its actual scope instead of implying a per-translation edit.
            const updatedLanguages = group.languages.filter((lang) => group.byLang.get(lang)?.id === row.id);
            const updateScope = multiLang && updatedLanguages.length === group.languages.length
              ? 'All languages'
              : updatedLanguages.map((lang) => LANG_LABEL[lang]).join(' · ');
            const lastEditor = row.updated_by ? resolveUserName(row.updated_by) : 'Unknown';
            const variantIds = group.variants.map((v) => v.id);
            const isSelected = variantIds.every((id) => selectedIds.has(id));
            // Any language variant failing breaks the snippet — including one
            // the row isn't currently showing, which is exactly the case a user
            // cannot spot on their own.
            let issue: TemplateValidation | undefined;
            for (const variant of group.variants) {
              issue = issues.get(variant.id);
              if (issue) break;
            }
            // The weakest language across the group, the same way.
            let weak: LowestScore | undefined;
            for (const variant of group.variants) {
              const found = weakScores.get(variant.id);
              if (found && (!weak || found.score < weak.score)) weak = found;
            }
            // Expansions across every language variant — the row represents the
            // whole group, so the count it shows has to as well.
            const groupUsage = sumUsage(group.variants);
            // Pin is a group property: any variant pinned marks the whole group.
            const groupPinned = group.variants.some((v) => v.pinned);
            return (
              <tr
                key={group.key}
                draggable
                onDragStart={(e) => {
                  // Dragging a row inside a multi-selection moves the whole
                  // selection; otherwise just this group's language variants.
                  const ids =
                    isSelected && selectedIds.size > 0 ? [...selectedIds] : variantIds;
                  e.dataTransfer.setData(DND_SNIPPET, ids.join(','));
                  e.dataTransfer.effectAllowed = 'move';
                }}
                onClick={() => openEditSnippet(row.id, activeLang)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setMenu({ snippetId: row.id, language: activeLang, x: e.clientX, y: e.clientY });
                }}
                className={cn(
                  !isLast && 'border-b border-line',
                  'group cursor-pointer',
                  isSelected
                    ? 'bg-primary-light hover:bg-primary-light/80'
                    : 'hover:bg-bg-alt/60',
                  // Soft-disabled and archived snippets dim to ~50% so users
                  // can spot which rows are turned off at a glance without
                  // losing the data. Neither expands.
                  (!row.is_active || row.review_status === 'archived') && 'opacity-50',
                )}
                title={
                  !row.is_active
                    ? 'Disabled — will not expand in the extension'
                    : row.review_status === 'archived'
                      ? 'Archived — will not expand, and FiboChat ignores it'
                      : undefined
                }
              >
                {/* Checkbox cell — selects all language variants in the group */}
                <td
                  className="px-3 py-3"
                  onClick={(e) => e.stopPropagation()}
                >
                  <input
                    type="checkbox"
                    checked={isSelected}
                    onChange={() => setSnippetsSelected(variantIds, !isSelected)}
                    aria-label={`Select ${displayName}`}
                    className="h-4 w-4 cursor-pointer rounded accent-primary"
                  />
                </td>
                <td className="px-3 py-3 2xl:px-5">
                  <div className="flex items-center gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 truncate font-medium text-ink">
                        {groupPinned && (
                          <Pin
                            className="h-3 w-3 shrink-0 fill-primary text-primary"
                            aria-label="Pinned"
                          />
                        )}
                        <span className="truncate" translate="no" title={displayName}>{displayName}</span>
                        <ReviewStatusBadge status={row.review_status} />
                        {issue !== undefined ? (
                          <StatusBadge status="broken" detail={issue.message} />
                        ) : isTopByUsage(groupUsage, libraryMax) ? (
                          <StatusBadge
                            status="top"
                            detail={`expanded ${groupUsage.toLocaleString()} times`}
                          />
                        ) : weak !== undefined ? (
                          <StatusBadge
                            status="weak"
                            detail={`quality ${formatScore(weak.score)}/10${multiLang ? ` in ${LANG_LABEL[weak.language as Snippet['language']] ?? weak.language}` : ''}. Open it to see how to improve it.`}
                          />
                        ) : null}
                      </div>
                      <div className="flex items-center gap-1.5 pt-0.5 flex-wrap">
                        {row.is_formula ? <Badge variant="primary">formula</Badge> : null}
                        <SearchDetails
                          name={displayName}
                          labels={resolveLabels(row.id, labelAssignments, labelCatalog)}
                          labelCatalog={labelCatalog}
                          onRemoveLabel={(labelId) => {
                            const store = useLabelStore.getState();
                            return store.setSnippetLabels(row.id, (store.snippetLabels.get(row.id) ?? []).filter((id) => id !== labelId));
                          }}
                          keywords={row.alternative_queries}
                          languages={multiLang ? (
                            <LangSwitcher
                              group={group}
                              activeLang={activeLang}
                              onSelect={(lang) => setActiveByKey((prev) => ({ ...prev, [group.key]: lang }))}
                            />
                          ) : <LangPill lang={activeLang} />}
                        />
                      </div>
                      {/* When to use it: this language's note, else the first variant that has one. */}
                      <UsageDescription
                        value={row.usage_description ?? group.variants.find((v) => v.usage_description)?.usage_description}
                        className="pt-1"
                      />
                      {!showShortcutAndUsage && (
                        <div className="pt-1.5">
                          <ShortcutTag trigger={trigger} />
                        </div>
                      )}
                      {!showFolderAndUpdated && (
                        <p className="break-words pt-1 text-xs leading-5 text-ink-muted">
                          {row.folder_name ? <span translate="no">{row.folder_name} · </span> : null}
                          Edited {format(new Date(row.updated_at), 'MMM d, yyyy')}
                          {!showShortcutAndUsage && (
                            <>
                              <span translate="no"> · {groupUsage.toLocaleString()} </span>
                              {groupUsage === 1 ? 'use' : 'uses'}
                            </>
                          )}
                        </p>
                      )}
                    </div>
                  </div>
                </td>
                {showShortcutAndUsage && (
                  <td className="px-3 py-3 2xl:px-5">
                    <ShortcutTag trigger={trigger} />
                  </td>
                )}
                {showFolderAndUpdated && (
                  <>
                <td className="break-words px-3 py-3 2xl:px-5 text-ink-muted" translate="no">{row.folder_name ?? '-'}</td>
                <td
                  className="px-3 py-3 2xl:px-5 text-ink-muted"
                  title={`${updateScope}\n${attributionTitle(resolveUserName, row.user_id, row.updated_by, row.updated_at)}`}
                >
                  <span className="block text-sm font-medium leading-5">Last edited on {format(new Date(row.updated_at), 'MMM d, yyyy')}</span>
                  <span className="block max-w-64 break-words text-xs leading-5">
                    <span translate="no">{updateScope}</span>
                    {lastEditor !== 'Unknown' && (
                      <>
                        <span translate="no"> · </span>by<span translate="no"> {lastEditor}</span>
                      </>
                    )}
                  </span>
                </td>
                  </>
                )}
                {showShortcutAndUsage && (
                <td
                  translate="no"
                  className="px-3 py-3 2xl:px-5 text-right font-mono text-xs tabular-nums text-ink-muted"
                  title={
                    multiLang
                      ? `${groupUsage.toLocaleString()} expansions across ${group.languages.length} languages`
                      : undefined
                  }
                >
                  {groupUsage.toLocaleString()}
                </td>
                )}
                {canPushNotion && (
                  <td className="px-3 py-3 2xl:px-4 text-center">
                    {notionPushingIds.has(row.id) ? (
                      <Loader2 className="mx-auto h-4 w-4 animate-spin text-ink-subtle" />
                    ) : (
                      <button
                        type="button"
                        onClick={(e) => void handleNotionPush(e, row.id)}
                        aria-label={
                          row.notion_page_id
                            ? `Update ${displayName} in Notion`
                            : `Push ${displayName} to Notion`
                        }
                        title={
                          row.notion_page_id
                            ? "Mirrored to your team's Notion database. Click to update (not team sharing)"
                            : "Mirror to your team's Notion database (not team sharing)"
                        }
                        className={
                          'inline-flex h-8 w-8 items-center justify-center rounded-[8px] transition-colors ' +
                          (row.notion_page_id
                            ? 'bg-primary-light text-primary hover:bg-primary-light/70'
                            : 'text-ink-subtle opacity-0 hover:bg-primary-light hover:text-primary focus-visible:opacity-100 group-hover:opacity-100')
                        }
                      >
                        <Send className="h-4 w-4" />
                      </button>
                    )}
                  </td>
                )}
                <td
                  className="pl-2 pr-4 py-3"
                  onClick={(e) => e.stopPropagation()}
                >
                  <SnippetRowActions snippet={row} language={activeLang} variantIds={variantIds} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {/* Pagination footer — WordPress-style */}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-line bg-bg-alt px-5 py-2.5">
        {/* Left: range + total */}
        <span className="text-xs text-ink-subtle tabular-nums">
          {totalGroups === 0 ? '0 snippets' : (
            <>
              {startIdx + 1}–{endIdx} of {totalGroups} snippet{totalGroups === 1 ? '' : 's'}
            </>
          )}
        </span>

        {/* Center: per-page selector */}
        <div className="flex items-center gap-1">
          {PAGE_SIZE_OPTIONS.map((n) => (
            <button
              key={n}
              type="button"
              onClick={() => { setPageSize(n); setCurrentPage(1); }}
              className={cn(
                'min-w-[32px] rounded-[6px] px-2 py-1 text-xs font-medium tabular-nums transition-colors',
                pageSize === n
                  ? 'bg-primary text-white'
                  : 'text-ink-muted hover:bg-line hover:text-ink',
              )}
              aria-label={`Show ${n} per page`}
              aria-pressed={pageSize === n}
            >
              {n}
            </button>
          ))}
          <span className="ml-1 text-xs text-ink-subtle">/ page</span>
        </div>

        {/* Right: prev / page indicator / next */}
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
            disabled={safePage === 1}
            aria-label="Previous page"
            className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] text-ink-muted transition-colors hover:bg-line hover:text-ink disabled:pointer-events-none disabled:opacity-30"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <span className="text-xs tabular-nums text-ink-subtle">
            {safePage} / {totalPages}
          </span>
          <button
            type="button"
            onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
            disabled={safePage === totalPages}
            aria-label="Next page"
            className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] text-ink-muted transition-colors hover:bg-line hover:text-ink disabled:pointer-events-none disabled:opacity-30"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      {menu !== null && activeMenuSnippet !== null && (
        <SnippetContextMenu
          snippet={activeMenuSnippet}
          language={menu.language}
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
        />
      )}
    </div>
  );
}
