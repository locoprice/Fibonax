import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from 'react';
import { AlertCircle, AlertTriangle, Check, Copy, Maximize2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { LinkReadError, linkReadApi } from '@/lib/api/linkReadApi';
import { LayoutFrame } from '@/features/snippets/LayoutFrame';
import { FillProgress } from '@/features/snippets/FillProgress';
import { isEmailLayout } from '@/lib/emailLayout';
import {
  backwardDates,
  clockValue,
  dayValue,
  fillForm,
  fillFormApi,
  formulaEngine,
  importProblemText,
  inlineSnippet,
  linkNote,
  linkSummary,
  linkText,
  layoutFragment,
  linkUrl,
  loadFillFormEngine,
  otherPlaceholder,
  formattedNote,
  pictureText,
  readFromPage,
  runFormButton,
  unfinishedItems,
  unfinishedShown,
  unfinishedWords,
  type SbDayMode,
  type SbFillField,
  type SbFillFormViewModel,
  type SbImportRow,
  type SbLinkResult,
  type SbPicture,
  type SbSeasonView,
  type SbUnfinishedItem,
} from '@/lib/fillFormEngine';
import { seasonCalendar, subscribeSeasonCalendar } from '@/lib/season';
import { myDetails, subscribeMyDetails } from '@/lib/myDetails';
import { textColorOf, TEXT_COLORS } from '@/lib/textColors';

/**
 * Live preview of a snippet body — the fields it asks for, and the message it
 * produces once they are answered.
 *
 * Replaces the standalone Composer view in `Sprintbrain.html`: same three
 * panes, same shared engine, but reading the snippet being edited instead of
 * something pasted into a second app. Nothing here decides what a field is —
 * `extension/shared/fill-form.js` answers that for all four fill surfaces and
 * this component only draws the view model it returns.
 */

/** Matches the composer's rebuild delay — a parse per keystroke buys nothing. */
const REBUILD_DELAY_MS = 150;

/**
 * The seasonal line of the text, above the checks under the result, where it
 * stays in view. In season: what goes in
 * ("Christmas wishes included") with the button that leaves it out this once,
 * the row every fill surface shows (`seasonNote` in fill-form-ui.js). Out of
 * season only this preview speaks: the line prints nothing today, and when the
 * next occasion starts. The words are the shared module's, and may hold a name
 * the person wrote, so the page translator leaves them alone.
 */
function SeasonLine({ season, onToggle }: { season: SbSeasonView; onToggle: () => void }) {
  if (!season.active) {
    return (
      <p className="text-[11px] leading-relaxed text-ink-subtle" translate="no">
        {season.note}
      </p>
    );
  }
  return (
    <div
      className={cn(
        'flex min-w-0 items-center justify-between gap-2 rounded-[12px] border py-1 pl-3 pr-1',
        season.off ? 'border-line' : 'border-primary/25 bg-primary-light',
      )}
      translate="no"
    >
      <span
        role="status"
        className={cn(
          'min-w-0 break-words text-[11px] leading-snug',
          season.off ? 'text-ink-subtle' : 'font-semibold text-primary',
        )}
      >
        {season.label}
      </span>
      <button
        type="button"
        onClick={onToggle}
        className="shrink-0 rounded-[10px] px-2 py-1.5 text-[11px] font-semibold text-primary transition-colors hover:bg-card focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
      >
        {season.action}
      </button>
    </div>
  );
}

/** How the choices of a `{formmenu:}` are shown, by whether it takes several. */
function optionInputType(field: SbFillField): 'checkbox' | 'radio' {
  return field.multiple ? 'checkbox' : 'radio';
}

/**
 * The HTML input type for a non-menu field. A number is a text box with the
 * number keypad: type="number" lets the browser drop a comma or a second dot
 * as it is typed ("1,5" became 15), so the engine never saw what was written.
 */
function inputType(field: SbFillField): string {
  switch (field.type) {
    case 'date':
      return 'date';
    case 'time':
      return 'time';
    case 'datetime':
      return 'datetime-local';
    default:
      return 'text';
  }
}

/** `PRICE_PER_UNIT` reads as a label, not as a variable name. */
function fieldLabel(key: string): string {
  return key.replace(/_/g, ' ');
}

/** How wide each picture size draws in the result, as in the email. */
const PICTURE_WIDTH: Record<SbPicture['size'], string> = {
  small: 'w-[160px]',
  medium: 'w-[320px]',
  full: 'w-full',
};

/** A picture in the result, at its size; its description where it will not load. */
function PreviewPicture({ picture }: { picture: SbPicture }) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <span className="my-1 inline-block rounded-lg border border-dashed border-line px-2.5 py-1.5 font-sans text-[11px] text-ink-subtle">
        {pictureText('missing', 1)}
        {picture.alt ? `: ${picture.alt}` : ''}
      </span>
    );
  }
  return (
    <img
      src={picture.src}
      alt={picture.alt}
      onError={() => setFailed(true)}
      className={cn('my-1 inline-block h-auto max-w-full rounded align-bottom', PICTURE_WIDTH[picture.size])}
    />
  );
}

/**
 * A formatted text as it will look, drawn from the shared engine's safe copy
 * of the layout (lines, lists, marks, colours, https pictures), never from its
 * HTML. A text colour from the palette shows in the body box's shade of it,
 * so it stays readable on the dark theme; Copy still gives the email's.
 */
function LayoutResult({ html }: { html: string }) {
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const fragment = layoutFragment(html);
    if (!ref.current || !fragment) return;
    fragment.querySelectorAll<HTMLElement>('[style]').forEach((el) => {
      const color = textColorOf(el.style.color);
      if (!color) return;
      el.style.removeProperty('color');
      el.classList.add(...TEXT_COLORS[color].text.split(' '));
    });
    ref.current.replaceChildren(fragment);
  }, [html]);
  return (
    <div
      ref={ref}
      className={cn(
        'whitespace-normal font-sans text-sm [&_ol]:list-decimal [&_ol]:pl-5 [&_ul]:list-disc [&_ul]:pl-5',
        '[&_.ff-pic]:my-1 [&_.ff-pic]:inline-block [&_.ff-pic]:h-auto [&_.ff-pic]:max-w-full [&_.ff-pic]:rounded',
        '[&_.ff-pic--small]:w-[160px] [&_.ff-pic--medium]:w-[320px] [&_.ff-pic--full]:w-full',
      )}
    />
  );
}

/** The title a row shows: a stored display name, the prose before it, else the key. */
function rowTitle(field: SbFillField): string {
  return field.label || field.before.replace(/^[\s>→\-·]+/, '').replace(/[\s:：-]+$/, '') || fieldLabel(field.key);
}

/** The Link box's one line: what it is doing, or what came of it. */
interface LinkStatus {
  tone: 'idle' | 'busy' | 'done' | 'error';
  text: string;
}

const LINK_IDLE: LinkStatus = { tone: 'idle', text: '' };

/** The note under a field after a read, and whether it asks the operator to act. */
interface FieldNote {
  text: string;
  warn: boolean;
}

/** `record` without `keys`, or `record` itself when it holds none of them. */
function withoutKeys<T>(record: Record<string, T>, keys: readonly string[]): Record<string, T> {
  if (!keys.some((key) => key in record)) return record;
  const next = { ...record };
  for (const key of keys) delete next[key];
  return next;
}

/** "Looks like a placeholder" → "looks like a placeholder", after a quote. */
function lowerFirst(text: string): string {
  return text ? text.charAt(0).toLowerCase() + text.slice(1) : text;
}

/** The note Fix it puts under a box: what was wrong in it. */
function flagText(items: readonly SbUnfinishedItem[]): string {
  return items
    .map((item) => (item.kind === 'empty' ? item.reason : `“${item.text}”: ${lowerFirst(item.reason)}`))
    .join(' · ');
}

interface SnippetPreviewProps {
  /** The body being edited, in the active language slot. */
  body: string;
  /** Its formatted layout (Bold, lists); none while nothing is formatted. */
  layout?: string | null;
  /** Language code, or '' for a Multi body which carries no single language. */
  lang: string;
  /** The snippet's "Warn me if it looks unfinished" switch, saved with it. */
  checkUnfinished: boolean;
  onCheckUnfinishedChange: (on: boolean) => void;
  /** Puts the caret in the body: a gap written in the snippet is fixed there. */
  onEditBody: () => void;
  /** The library a snippet inside this one ({import: ::sig}) is taken from. */
  library?: readonly SbImportRow[];
  /** This snippet's own shortcuts, so it cannot take itself in. */
  self?: readonly string[];
}

const NO_ROWS: readonly SbImportRow[] = [];
const NO_SHORTCUTS: readonly string[] = [];

export function SnippetPreview({
  body,
  layout = null,
  lang,
  checkUnfinished,
  onCheckUnfinishedChange,
  onEditBody,
  library = NO_ROWS,
  self = NO_SHORTCUTS,
}: SnippetPreviewProps) {
  // Ready at once when an earlier preview already loaded the engine, so a
  // reopened editor draws its form without a "Starting" flash.
  const [engineReady, setEngineReady] = useState(
    () => fillFormApi() !== null && formulaEngine() !== null,
  );
  const [expanded, setExpanded] = useState(false);
  // The result in a window of its own, at the width an email is read at.
  const [fullSize, setFullSize] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const previewRef = useRef<HTMLElement | null>(null);
  const [engineError, setEngineError] = useState<string | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  // Formats picked in a field's Adjust panel. Beside `values` rather than in
  // it: the same kind of answer, given while the form is open and never saved.
  const [fmts, setFmts] = useState<Record<string, string>>({});
  // Menus whose Other choice is ticked, with what its box holds. Apart from
  // `values` so Other stays ticked while its box is still empty.
  const [others, setOthers] = useState<Record<string, string>>({});
  const [buttonErrors, setButtonErrors] = useState<string[]>([]);
  const [copied, setCopied] = useState<'idle' | 'done' | 'failed'>('idle');
  // The body lags the textarea by one debounce, so typing does not re-parse on
  // every keystroke. Everything below reads this, never the raw prop.
  const [debouncedBody, setDebouncedBody] = useState(body);
  const [debouncedLayout, setDebouncedLayout] = useState(layout);
  // Fill from link. `linked` marks the fields whose value came from a page and
  // nobody has touched since; `linkResults` keeps how each field fared on the
  // last read, for the note beside it. Both lose a field the moment it is
  // edited by hand.
  const [linked, setLinked] = useState<Record<string, boolean>>({});
  const [linkResults, setLinkResults] = useState<Record<string, SbLinkResult>>({});
  const [linkInput, setLinkInput] = useState('');
  const [linkStatus, setLinkStatus] = useState<LinkStatus>(LINK_IDLE);
  // Before it goes out: what Copy found unfinished, while the person decides,
  // and the boxes Fix it marked, each with what was wrong in it.
  const [copyCheck, setCopyCheck] = useState<SbUnfinishedItem[] | null>(null);
  const [flagged, setFlagged] = useState<Record<string, string>>({});

  const copyTimer = useRef<number | null>(null);
  // Which read is the latest. A reply to an older one, or one landing after
  // the editor closed, is dropped: its page belongs to a Fill nobody is
  // waiting for any more.
  const linkSeq = useRef(0);
  const linkInputRef = useRef<HTMLInputElement | null>(null);
  const linkButtonRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadFillFormEngine()
      .then(() => {
        if (!cancelled) setEngineReady(true);
      })
      .catch(() => {
        if (!cancelled) {
          setEngineError(
            'The preview engine could not be loaded. Reload the page to try again.',
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedBody(body);
      setDebouncedLayout(layout);
    }, REBUILD_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [body, layout]);

  useEffect(
    () => () => {
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
    },
    [],
  );

  // The editor closing drops a page still on its way: nobody is waiting for it.
  useEffect(
    () => () => {
      linkSeq.current += 1;
    },
    [],
  );

  // A body edit can retire a field; its stale entry must not keep resolving.
  useEffect(() => {
    setButtonErrors([]);
    setCopyCheck(null);
  }, [debouncedBody]);

  // The seasonal line: left out this once, as Leave out does on every fill
  // surface, and the person's occasions, so the preview is worked out again
  // the moment Your occasions saves a change.
  const [seasonOff, setSeasonOff] = useState(false);
  const occasions = useSyncExternalStore(subscribeSeasonCalendar, seasonCalendar, seasonCalendar);
  // Your details ({my: …}): read only so a new answer works the preview out again.
  const details = useSyncExternalStore(subscribeMyDetails, myDetails, myDetails);

  // A snippet inside this one ({import: ::sig}) is put in place first, by the
  // code the extension and the phone run, so its fields join this form and
  // the result is what will be sent.
  const source = useMemo(
    () =>
      engineReady
        ? inlineSnippet(debouncedBody, debouncedLayout ?? null, library, { lang, self })
        : { body: debouncedBody, html: debouncedLayout ?? null, problems: [], changed: false },
    [engineReady, debouncedBody, debouncedLayout, library, lang, self],
  );
  const importNotes = useMemo(() => source.problems.map(importProblemText).filter(Boolean), [source]);

  const view: SbFillFormViewModel | null = useMemo(() => {
    if (!engineReady) return null;
    return details && fillForm(source.body, values, { lang, fieldFmt: fmts, linked, other: others, formatted: source.html, seasonOff, occasions });
  }, [details,engineReady, source, values, fmts, lang, linked, others, seasonOff, occasions]);

  // A page arrives after the Fill that asked for it, and is read against the
  // form on screen THEN: the body may have changed while it loaded.
  const viewRef = useRef<SbFillFormViewModel | null>(view);
  useEffect(() => {
    viewRef.current = view;
  }, [view]);

  // A field edited by hand no longer holds the page's answer, so its badge and
  // its note go at once, and so does the mark Fix it put on it. A warning still
  // open from Copy no longer describes the form, so it goes too.
  const unlink = useCallback((keys: readonly string[]) => {
    setLinked((prev) => withoutKeys(prev, keys));
    setLinkResults((prev) => withoutKeys(prev, keys));
    setFlagged((prev) => withoutKeys(prev, keys));
    setCopyCheck(null);
  }, []);

  // Puts a write into the form, then empties every other closing date it left
  // before its opening one: the two steps a hand edit runs on every fill
  // surface. The write's own keys are kept as written, so a date typed digit
  // by digit is never wiped mid-way. Returns the keys it emptied, which no
  // longer hold anything the write or a page put there.
  const commitValues = useCallback(
    (fields: readonly SbFillField[], write: Readonly<Record<string, string>>): string[] => {
      const held: Record<string, string> = {};
      for (const field of fields) held[field.key] = field.value;
      const emptied = backwardDates(fields, { ...held, ...write }, Object.keys(write));
      const next: Record<string, string> = { ...write };
      for (const key of emptied) next[key] = '';
      setValues((prev) => ({ ...prev, ...next }));
      return emptied;
    },
    [],
  );

  const setValue = useCallback(
    (key: string, value: string) => {
      const emptied = commitValues(view?.fields ?? [], { [key]: value });
      unlink([key, ...emptied]);
    },
    [view, commitValues, unlink],
  );

  const setFormat = useCallback((key: string, format: string) => {
    setFmts((prev) => ({ ...prev, [key]: format }));
  }, []);

  const toggleOption = useCallback(
    (field: SbFillField, option: string, checked: boolean) => {
      if (!field.multiple) {
        // One answer: picking an option unticks Other.
        setOthers((prev) => withoutKeys(prev, [field.key]));
        setValue(field.key, option);
        return;
      }
      const next = checked
        ? [...field.picks, option]
        : field.picks.filter((p) => p !== option);
      // A multi-choice menu resolves from one ", "-joined value, the same shape
      // the other fill surfaces store.
      setValue(field.key, next.join(', '));
    },
    [setValue],
  );

  // The Other choice: ticking it opens its box, and what is typed there is the
  // answer. On a single-choice menu it stands in for the options.
  const toggleOther = useCallback(
    (field: SbFillField, checked: boolean) => {
      setOthers((prev) =>
        checked ? { ...prev, [field.key]: field.otherText } : withoutKeys(prev, [field.key]),
      );
      unlink([field.key]);
    },
    [unlink],
  );

  const setOtherText = useCallback(
    (field: SbFillField, text: string) => {
      setOthers((prev) => ({ ...prev, [field.key]: text }));
      unlink([field.key]);
    },
    [unlink],
  );

  const handleButton = useCallback(
    (buttonId: string) => {
      if (!view) return;
      const effective: Record<string, string> = {};
      for (const field of view.fields) effective[field.key] = field.value;

      const { values: written, errors } = runFormButton(
        source.body,
        buttonId,
        effective,
      );

      const unknown: string[] = [];
      const applied: Record<string, string> = {};
      for (const [name, value] of Object.entries(written)) {
        const target = view.fields.find((f) => f.key === name);
        if (!target) {
          unknown.push(`No field called ${name}`);
          continue;
        }
        if (target.type === 'dd' && target.multiple) {
          unknown.push(`${name} is a multi-choice menu`);
          continue;
        }
        if (target.type === 'dd' && !target.options.includes(value)) {
          unknown.push(`${name} has no option "${value}"`);
          continue;
        }
        applied[name] = value;
      }

      const emptied = commitValues(view.fields, applied);
      // A menu set to one of its options no longer holds a typed answer.
      setOthers((prev) => withoutKeys(prev, Object.keys(applied)));
      unlink([...Object.keys(applied), ...emptied]);
      setButtonErrors([...errors, ...unknown]);
    },
    [view, source, commitValues, unlink],
  );

  // Fill from link: read the page, then put each value the page settles into
  // its field the way the operator could have typed or picked it. Nothing is
  // inserted or copied: the operator reviews the form, as after any edit.
  async function handleFillFromLink() {
    // Every Fill supersedes the one before it, even one refused right here: a
    // page still loading for the previous link is no longer the one wanted.
    linkSeq.current += 1;
    const seq = linkSeq.current;
    const { url, problem } = linkUrl(linkInput);
    if (problem) {
      setLinkStatus({ tone: 'error', text: linkText(problem) });
      return;
    }
    // Disabling the focused button would drop the focus out of the panel.
    if (document.activeElement === linkButtonRef.current) linkInputRef.current?.focus();
    setLinkStatus({ tone: 'busy', text: linkText('reading') });

    let pieces: string[];
    try {
      pieces = (await linkReadApi.readLink(url, navigator.language || '')).pieces;
    } catch (err) {
      if (seq !== linkSeq.current) return;
      if (!(err instanceof LinkReadError)) {
        console.error('Fill from link: the read did not finish', err);
      }
      setLinkStatus({
        tone: 'error',
        text: err instanceof LinkReadError ? err.message : linkText('failed'),
      });
      return;
    }
    if (seq !== linkSeq.current) return;

    const fields = viewRef.current?.fields ?? [];
    const read = readFromPage(fields, pieces);
    // Written the way a hand edit is, ordering included: a closing date the
    // page's opening one now falls after is emptied, as on every surface.
    const emptied = commitValues(fields, read.values);
    // A menu the page settles holds one of its options, not a typed answer.
    setOthers((prev) => withoutKeys(prev, Object.keys(read.values)));
    // Each read starts the marks over: a field this page did not settle keeps
    // its value, but nothing on it says this page put it there. An emptied
    // date holds nothing from the page either; its note stays.
    const marks: Record<string, boolean> = {};
    for (const key of Object.keys(read.values)) {
      if (!emptied.includes(key)) marks[key] = true;
    }
    const results: Record<string, SbLinkResult> = {};
    for (const result of read.results) results[result.key] = result;
    setLinked(marks);
    setLinkResults(results);
    setLinkStatus({ tone: 'done', text: linkSummary(read) });
  }

  // Opens the row's section and puts the caret in its control.
  function focusRow(key: string) {
    const row = Array.from(previewRef.current?.querySelectorAll<HTMLElement>('[data-fill-key]') ?? []).find((el) => el.dataset.fillKey === key);
    let parent = row?.parentElement;
    while (parent && parent !== previewRef.current) { if (parent instanceof HTMLDetailsElement) parent.open = true; parent = parent.parentElement; }
    row?.querySelector<HTMLElement>('input, summary, select')?.focus();
  }

  /** Copies the result. False when something in the panel has to be seen to first. */
  async function handleCopy(): Promise<boolean> {
    if (!view?.preview && !view?.parts) return true;
    setAttempted(true);
    if (view.errors?.length) {
      focusRow(view.errors[0]?.key ?? '');
      return false;
    }
    // The same check the page, the popup and the phone run before the text
    // goes out, with the same words.
    if (checkUnfinished) {
      const found = unfinishedItems(view.preview, view.fields);
      if (found.length > 0) {
        setCopyCheck(found);
        return false;
      }
    }
    await copyNow();
    return true;
  }

  // Fix it: each box the warning named is marked with what was wrong in it and
  // the caret goes to the first. A gap written in the snippet itself is fixed
  // in the body, so the caret goes there instead.
  function fixUnfinished(found: readonly SbUnfinishedItem[]) {
    setCopyCheck(null);
    const byKey = new Map<string, SbUnfinishedItem[]>();
    for (const item of found) {
      if (item.key) byKey.set(item.key, [...(byKey.get(item.key) ?? []), item]);
    }
    if (byKey.size === 0) {
      onEditBody();
      return;
    }
    const marks: Record<string, string> = {};
    for (const [key, items] of byKey) marks[key] = flagText(items);
    setFlagged(marks);
    focusRow(byKey.keys().next().value ?? '');
  }

  // An email layout is drawn whole, in a frame of its own; the bar's lines and
  // lists are rebuilt from the engine's safe copy.
  const emailLayout = useMemo(() => isEmailLayout(view?.formatted), [view?.formatted]);

  async function copyNow() {
    if (!view?.preview && !view?.parts) return;
    if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
    try {
      // With pictures, the formatted copy goes too: an email takes the
      // pictures, a chat the text alone.
      if (view.formatted) {
        await navigator.clipboard.write([
          new ClipboardItem({
            'text/plain': new Blob([view.preview], { type: 'text/plain' }),
            'text/html': new Blob([view.formatted], { type: 'text/html' }),
          }),
        ]);
      } else {
        await navigator.clipboard.writeText(view.preview);
      }
      setCopied('done');
    } catch {
      // The browser refused the clipboard — say so rather than looking idle.
      setCopied('failed');
    }
    copyTimer.current = window.setTimeout(() => setCopied('idle'), 1800);
  }

  const fields = view?.fields ?? [];
  const buttons = view?.buttons ?? [];
  const hasBody = debouncedBody.trim().length > 0;
  // What the text says while it is written. Empty boxes are left out here:
  // every box is empty before anyone fills the preview, and saying so for each
  // one would bury the gap that matters. Copy names them.
  const written = useMemo(
    () =>
      view && checkUnfinished
        ? unfinishedItems(view.preview, view.fields).filter((item) => item.kind !== 'empty')
        : [],
    [view, checkUnfinished],
  );

  const hasResult = !!(view?.preview || view?.parts || view?.formatted);

  // The result as it is drawn, in the panel (an email shrunk to fit) and in
  // the full-size window (the email at the width it is read at).
  function resultContent(fit: boolean): ReactNode {
    if (view?.formatted && !view.parts) {
      return emailLayout ? (
        <LayoutFrame html={view.formatted} fitWidth={fit ? EMAIL_WIDTH : undefined} />
      ) : (
        <LayoutResult html={view.formatted} />
      );
    }
    if (view?.parts) {
      return view.parts.map((part, i) =>
        'picture' in part ? (
          <PreviewPicture key={`${i} ${part.picture.src}`} picture={part.picture} />
        ) : (
          <span key={i}>{part.text}</span>
        ),
      );
    }
    return view?.preview || 'The finished message appears here as you type.';
  }

  const copyLabel = copied === 'done' ? 'Copied' : copied === 'failed' ? 'Blocked' : 'Copy';
  const copyClass = cn(
    'inline-flex items-center gap-1 rounded-md border border-line bg-card px-2 py-1 text-[11px] font-medium text-ink-muted transition-colors',
    'hover:border-primary/30 hover:text-primary disabled:opacity-40 disabled:hover:border-line disabled:hover:text-ink-muted',
    copied === 'failed' && 'border-danger/40 text-danger',
  );
  const copyIcon = copied === 'done' ? <Check className="h-3 w-3" aria-hidden /> : <Copy className="h-3 w-3" aria-hidden />;

  return (
    <aside
      ref={previewRef}
      aria-label="Live preview"
      onKeyDown={(e) => { if (expanded && e.key === 'Escape') { e.stopPropagation(); setExpanded(false); } }}
      // Matches the dialog's insert rail on the other side, so the editor
      // sits between two equal columns instead of off-centre.
      className={cn("flex shrink-0 overflow-hidden bg-bg", expanded ? "absolute inset-4 z-50 flex-row rounded-2xl border border-line shadow-xl" : "w-[260px] flex-col")}
    >
      {/* ── Values ── */}
      {/* Takes the larger share: this pane is the one being operated, and a
          form of six fields should not need scrolling to reach half of them. */}
      {/* With nothing to fill it shrinks to its one line, so the result gets the room. */}
      <div className={cn('flex min-h-0 min-w-0 flex-col border-b border-r border-line', !expanded && fields.length === 0 && !view?.linkable ? 'flex-none' : 'flex-[1.4]')}>
        <div className="flex shrink-0 items-center gap-2 px-4 pb-2 pt-4">
          <p className="text-[10px] font-semibold uppercase tracking-widest text-ink-muted">
            Fill in
          </p>
          <button type="button" onClick={() => setExpanded((v) => !v)} aria-expanded={expanded} className="ml-auto rounded-lg px-2 py-2 text-xs text-primary focus-visible:outline focus-visible:outline-2">
            {expanded ? 'Close expanded view' : 'Expand'}
          </button>
          {fields.length > 0 && (
            <span className={PILL}>
              {fields.length} {fields.length === 1 ? 'field' : 'fields'}
            </span>
          )}
        </div>

        {/* Only for a snippet whose fields say where their values are on a
            page. Every other snippet's preview is exactly what it was. Above
            the fields and outside their scroll, so the line saying what the
            read did stays in view while the filled fields are checked. */}
        {view?.linkable && (
          <PreviewLinkBox
            value={linkInput}
            onChange={setLinkInput}
            onFill={handleFillFromLink}
            status={linkStatus}
            inputRef={linkInputRef}
            buttonRef={linkButtonRef}
          />
        )}

        {/* How far along a long form is. Above the fields and outside their
            scroll, like the Link box, so it stays in view. */}
        <FillProgress progress={view?.progress} />

        {/* A snippet inside this one that cannot go in: said to the author
            here, since it prints nothing when the snippet is used. */}
        {importNotes.length > 0 && (
          <div role="status" className="mx-4 mb-2 rounded-[10px] border border-warning-deep/30 bg-warning-deep/10 px-3 py-2">
            {importNotes.map((note) => (
              <p key={note} className="flex items-start gap-1.5 text-[11px] leading-snug text-ink">
                <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0 text-warning-deep" aria-hidden />
                <span translate="no">{note}</span>
              </p>
            ))}
          </div>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
          {engineError ? (
            <p className="flex items-start gap-1.5 text-[11px] leading-relaxed text-danger">
              <AlertCircle className="mt-px h-3 w-3 shrink-0" aria-hidden />
              {engineError}
            </p>
          ) : !engineReady ? (
            <p className="text-[11px] leading-relaxed text-ink-subtle">
              Starting the preview…
            </p>
          ) : fields.length === 0 ? (
            <p className="text-[11px] leading-relaxed text-ink-subtle">
              {hasBody
                ? 'This snippet has no fields to fill — the result is below.'
                : 'Add a field or a formula and it appears here to try out.'}
            </p>
          ) : (
            <div className="flex flex-col gap-2.5" translate="no">
              {(view?.sections ?? [{ title: 'Fields', keys: fields.map((f) => f.key) }]).map((section) => (
                <details key={section.title} open className="rounded-xl border border-line bg-card">
                  <summary className="cursor-pointer px-3 py-3 text-xs font-semibold text-ink-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">{section.title}</summary>
                  <div className={cn('grid gap-4 p-3', expanded ? 'grid-cols-2' : 'grid-cols-1')}>
                    {section.keys.map((key) => fields.find((f) => f.key === key)).filter((f): f is SbFillField => !!f).map((field) => (
                      <div key={field.key} data-fill-key={field.key}>
                        <PreviewField field={field} note={attempted && field.error ? {text: field.error, warn: true} : flagged[field.key] ? {text: flagged[field.key] ?? '', warn: true} : fieldNote(linkResults[field.key])}
                          onChange={(value) => setValue(field.key, value)} onFormat={(format) => setFormat(field.key, format)}
                          onToggleOption={(option, checked) => toggleOption(field, option, checked)}
                          onToggleOther={(checked) => toggleOther(field, checked)} onOtherText={(text) => setOtherText(field, text)} />
                      </div>
                    ))}
                  </div>
                </details>
              ))}

              {buttons.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {buttons.map((button) => (
                    <button
                      key={button.id}
                      type="button"
                      onClick={() => handleButton(button.id)}
                      className="rounded-lg border border-primary/30 bg-primary-light px-2.5 py-1.5 text-xs font-semibold text-primary transition-colors hover:border-primary/60"
                    >
                      {button.label}
                    </button>
                  ))}
                </div>
              )}

              {buttonErrors.length > 0 && (
                <p className="text-[11px] leading-relaxed text-danger">
                  {buttonErrors.join(' · ')}
                </p>
              )}
            </div>
          )}
        </div>
      </div>

      {/* ── Result ── */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="flex shrink-0 items-center gap-2 px-4 pb-2 pt-4">
          <p className="text-[10px] font-semibold uppercase tracking-widest text-ink-muted">
            Result
          </p>
          <button
            type="button"
            onClick={() => setFullSize(true)}
            disabled={!hasResult}
            className={cn(copyClass, 'ml-auto')}
          >
            <Maximize2 className="h-3 w-3" aria-hidden />
            View full size
          </button>
          <button
            type="button"
            onClick={() => void handleCopy()}
            disabled={!view?.preview && !view?.parts}
            className={copyClass}
          >
            {copyIcon}
            {copyLabel}
          </button>
        </div>

        <div className="min-h-[140px] flex-1 overflow-y-auto px-4 pb-4">
          <div
            className={cn(
              'min-h-[max(100%,120px)] whitespace-pre-wrap break-words rounded-[10px] border border-line bg-card px-3 py-2.5 font-mono text-xs leading-relaxed',
              hasResult ? 'text-ink' : 'italic text-ink-subtle',
            )}
            translate={hasResult ? 'no' : undefined}
          >
            {resultContent(true)}
          </div>
          {view && formattedNote(view, 'copy') && (
            <p className="mt-2 text-[11px] leading-relaxed text-ink-subtle">{formattedNote(view, 'copy')}</p>
          )}
        </div>

        {/* ── Before it goes out ── */}
        <div className="flex shrink-0 flex-col gap-2.5 border-t border-line px-4 py-3">
          {/* Outside the result's scroll, so what the season adds is always in view. */}
          {view?.season && (
            <SeasonLine season={view.season} onToggle={() => setSeasonOff((off) => !off)} />
          )}
          {copyCheck ? (
            <UnfinishedList
              title={unfinishedWords('title')}
              items={copyCheck}
              fields={fields}
              actions={
                <div className="flex items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setCopyCheck(null);
                      void copyNow();
                    }}
                    className="rounded-md border border-line bg-card px-2 py-1 text-[11px] font-medium text-ink transition-colors hover:border-primary/30 hover:text-primary"
                  >
                    {unfinishedWords('copy-anyway')}
                  </button>
                  <button
                    type="button"
                    autoFocus
                    onClick={() => fixUnfinished(copyCheck)}
                    className="rounded-md bg-primary px-2.5 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-primary-dark"
                  >
                    {unfinishedWords('fix')}
                  </button>
                </div>
              }
            />
          ) : (
            written.length > 0 && (
              <UnfinishedList title={unfinishedWords('preview-title')} items={written} fields={fields} />
            )
          )}
          <label className="flex cursor-pointer items-start gap-2 text-[11px] leading-snug text-ink">
            <input
              type="checkbox"
              checked={checkUnfinished}
              onChange={(e) => {
                onCheckUnfinishedChange(e.target.checked);
                setCopyCheck(null);
              }}
              className="mt-px h-3.5 w-3.5 shrink-0 cursor-pointer accent-primary"
            />
            <span>
              <span className="font-medium">{unfinishedWords('setting')}</span>
              <span className="mt-0.5 block text-[10px] text-ink-subtle">{unfinishedWords('setting-hint')}</span>
            </span>
          </label>
        </div>
      </div>

      <Dialog open={fullSize} onOpenChange={setFullSize}>
        <DialogContent className="flex max-h-[90vh] max-w-[760px] flex-col gap-3 p-5">
          <div className="flex shrink-0 items-center gap-2 pr-8">
            <DialogTitle className="text-sm">Result</DialogTitle>
            <DialogDescription className="sr-only">The finished message at full size.</DialogDescription>
            <button
              type="button"
              // A gap or a missing answer is shown in the panel, so the window steps aside for it.
              onClick={() => void handleCopy().then((copiedNow) => { if (!copiedNow) setFullSize(false); })}
              disabled={!view?.preview && !view?.parts}
              className={cn(copyClass, 'ml-auto')}
            >
              {copyIcon}
              {copyLabel}
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            <div
              className="whitespace-pre-wrap break-words rounded-[10px] border border-line bg-bg px-3 py-2.5 font-mono text-xs leading-relaxed text-ink"
              translate={hasResult ? 'no' : undefined}
            >
              {resultContent(false)}
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </aside>
  );
}

/** The width an email layout is drawn at before the panel shrinks it to fit. */
const EMAIL_WIDTH = 640;

interface UnfinishedListProps {
  title: string;
  items: readonly SbUnfinishedItem[];
  fields: readonly SbFillField[];
  actions?: ReactNode;
}

/**
 * What looks unfinished, in the words and order every surface uses: the piece,
 * then why, then which box it is in when it sits in one.
 */
function UnfinishedList({ title, items, fields, actions }: UnfinishedListProps) {
  const limit = unfinishedShown();
  const shown = items.slice(0, limit);
  return (
    <div role="status" className="rounded-[10px] border border-warning-deep/30 bg-warning-deep/10 px-3 py-2.5">
      <p className="flex items-center gap-1.5 text-[11px] font-semibold text-ink">
        <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-warning-deep" aria-hidden />
        {title}
      </p>
      <ul className="mt-1.5 flex max-h-40 flex-col gap-1.5 overflow-y-auto">
        {shown.map((item) => {
          const field = item.key ? fields.find((f) => f.key === item.key) : undefined;
          const where =
            field && item.kind !== 'empty'
              ? ` · ${unfinishedWords('in-field', { title: rowTitle(field) })}`
              : '';
          return (
            <li key={`${item.kind}:${item.key}:${item.start}:${item.text}`} className="min-w-0">
              <span
                className={cn(
                  'block break-words text-[11px] font-semibold text-ink',
                  item.kind !== 'empty' && 'font-mono',
                )}
              >
                {item.text}
              </span>
              <span className="block text-[10px] text-ink-muted">
                {item.reason}
                {where}
              </span>
            </li>
          );
        })}
      </ul>
      {items.length > shown.length && (
        <p className="mt-1.5 text-[10px] text-ink-muted">
          {unfinishedWords('more', { n: items.length - shown.length })}
        </p>
      )}
      {actions}
    </div>
  );
}

/** The count pill beside Values, and the "From link" badge: one look for both. */
const PILL =
  'rounded-full border border-primary/25 bg-primary-light px-2 py-px text-[10px] font-semibold text-primary';

/**
 * A field's note after a read. "None on the page" is an answer, so it stays
 * quiet; "Not on the page" and "Unclear" ask the operator to fill it in, so
 * they carry the warning tone.
 */
function fieldNote(result: SbLinkResult | undefined): FieldNote | null {
  const text = linkNote(result);
  if (!text || !result) return null;
  return { text, warn: result.status !== 'filled' };
}

interface PreviewLinkBoxProps {
  value: string;
  onChange: (value: string) => void;
  onFill: () => void;
  status: LinkStatus;
  inputRef: RefObject<HTMLInputElement>;
  buttonRef: RefObject<HTMLButtonElement>;
}

/**
 * The Link box: paste a link to a page and the fields that say where their
 * values are fill themselves from it. Same parts, same words and same order on
 * all four fill surfaces; the words come from `linkText`.
 *
 * Not a field. Its value never reaches the form, the preview or the count
 * beside Values, and it carries none of a field's styling.
 */
function PreviewLinkBox({ value, onChange, onFill, status, inputRef, buttonRef }: PreviewLinkBoxProps) {
  const busy = status.tone === 'busy';
  return (
    <div
      aria-busy={busy}
      className="mx-4 mb-3 flex shrink-0 flex-col rounded-[10px] border border-line bg-bg-alt px-2.5 py-2"
    >
      <label
        htmlFor="sb-preview-link"
        className="mb-1.5 text-[10px] font-semibold uppercase tracking-wide text-ink-subtle"
      >
        {linkText('box-label')}
      </label>
      <div className="flex items-center gap-1.5">
        <input
          id="sb-preview-link"
          ref={inputRef}
          type="url"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          value={value}
          placeholder={linkText('box-placeholder')}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return;
            // The panel sits inside the snippet form: Enter here reads the
            // page and never saves the snippet.
            e.preventDefault();
            onFill();
          }}
          className={cn(
            'h-8 min-w-0 flex-1 rounded-lg border border-line bg-card px-2.5 text-[11px] text-ink transition-colors',
            'placeholder:text-ink-subtle focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20',
          )}
        />
        <button
          ref={buttonRef}
          type="button"
          onClick={onFill}
          disabled={busy}
          className={cn(
            'h-8 shrink-0 rounded-lg border border-primary/30 bg-primary-light px-3 text-xs font-semibold text-primary transition-colors',
            'hover:border-primary/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40',
            'disabled:cursor-default disabled:opacity-50 disabled:hover:border-primary/30',
          )}
        >
          {linkText('box-button')}
        </button>
      </div>
      {/* Always in the page, so a screen reader is listening before the first
          message arrives. Empty, it takes no room. */}
      <p
        role="status"
        aria-live="polite"
        className={cn(
          'text-[11px] leading-snug',
          status.text !== '' && 'mt-1.5',
          status.tone === 'error' ? 'text-danger' : 'text-ink-muted',
        )}
      >
        {status.text}
      </p>
    </div>
  );
}

interface PreviewFieldProps {
  field: SbFillField;
  /** What the last page read said about this field, or null. */
  note: FieldNote | null;
  onChange: (value: string) => void;
  onFormat: (format: string) => void;
  onToggleOption: (option: string, checked: boolean) => void;
  onToggleOther: (checked: boolean) => void;
  onOtherText: (text: string) => void;
}

/** A field's title, with "From link" beside it while it holds the page's answer. */
function FieldTitle({ label, fromLink }: { label: string; fromLink: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="text-[10px] font-medium uppercase tracking-wide text-ink-subtle">
        {label}
      </span>
      {fromLink && <span className={PILL}>{linkText('from-link')}</span>}
    </div>
  );
}

function FieldNoteLine({ note }: { note: FieldNote | null }) {
  if (!note) return null;
  return (
    <p
      className={cn(
        'text-[11px] leading-snug',
        note.warn ? 'font-semibold text-warning-deep' : 'text-ink-subtle',
      )}
    >
      {note.text}
    </p>
  );
}

/**
 * One row of the fill form. The prose either side of the token comes with the
 * field, so a row reads the way the body does; a choice list is block level and
 * takes its context above and below instead of beside it.
 */
function PreviewField({
  field,
  note,
  onChange,
  onFormat,
  onToggleOption,
  onToggleOther,
  onOtherText,
}: PreviewFieldProps) {
  // A stored display name wins; otherwise the key, humanised.
  const label = rowTitle(field);

  if (field.type === 'dd') {
    const type = optionInputType(field);
    return (
      <div className="flex flex-col gap-1">
        <FieldTitle label={label + (field.required ? ' *' : '')} fromLink={field.fromLink} />
        {/* Keep multiple-choice and Other controls inside a compact menu. */}
        <details className="rounded-lg border border-line bg-card" onKeyDown={(e) => {
          if (e.key === 'Escape' && e.currentTarget.open) {
            e.stopPropagation(); e.currentTarget.open = false;
            e.currentTarget.querySelector('summary')?.focus();
          }
        }}>
          <summary aria-label={`${label} — choices`} className="min-h-11 cursor-pointer px-3 py-2 text-xs text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">{field.value || (field.otherOn ? field.other : 'Choose an option')}</summary>
          <div className="flex flex-col gap-0.5 p-2">
          {field.options.map((option) => {
            const checked = field.picks.includes(option);
            return (
              <label
                key={option}
                className={cn(
                  'flex cursor-pointer items-center gap-2 rounded-lg px-1.5 py-1 text-xs transition-colors hover:bg-bg-alt',
                  checked ? 'font-semibold text-primary' : 'text-ink',
                )}
              >
                <input
                  type={type}
                  // Radios need a group name or two menus share a group.
                  name={type === 'radio' ? `sb-preview-${field.key}` : undefined}
                  checked={checked}
                  onChange={(e) => { onToggleOption(option, e.target.checked); if (!field.multiple) { const menu = e.currentTarget.closest('details'); if (menu) { menu.open = false; menu.querySelector('summary')?.focus(); } } }}
                  className="h-3.5 w-3.5 shrink-0 accent-primary"
                />
                <span className="min-w-0 break-words">{option}</span>
              </label>
            );
          })}
          {/* The Other choice: last, like the overlay, the popup and the
              phone. Ticked, it opens a box whose text is the answer. */}
          {field.other && (
            <label
              className={cn(
                'flex cursor-pointer items-center gap-2 rounded-lg px-1.5 py-1 text-xs transition-colors hover:bg-bg-alt',
                field.otherOn ? 'font-semibold text-primary' : 'text-ink',
              )}
            >
              <input
                type={type}
                name={type === 'radio' ? `sb-preview-${field.key}` : undefined}
                checked={field.otherOn}
                onChange={(e) => onToggleOther(e.target.checked)}
                className="h-3.5 w-3.5 shrink-0 accent-primary"
              />
              <span className="min-w-0 break-words">{field.other}</span>
            </label>
          )}
          {field.other && field.otherOn && (
            <input
              type="text"
              // Opened by ticking Other, so the caret goes straight in.
              autoFocus
              aria-label={field.other}
              value={field.otherText}
              placeholder={otherPlaceholder()}
              onChange={(e) => onOtherText(e.target.value)}
              className={cn(
                'ml-6 min-w-0 rounded-lg border border-line bg-card px-2.5 py-1.5 text-xs font-bold text-ink transition-colors',
                'placeholder:font-normal placeholder:text-ink-subtle focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20',
              )}
            />
          )}
          </div>
        </details>
        <FieldNoteLine note={note} />
      </div>
    );
  }

  // A long text: several lines, the row's whole width. Enter starts a new line.
  if (field.long) {
    return (
      <div className="flex flex-col gap-1">
        <FieldTitle label={label + (field.required ? ' *' : '')} fromLink={field.fromLink} />
        <textarea
          rows={3}
          aria-label={label}
          value={field.value}
          placeholder={label}
          onChange={(e) => onChange(e.target.value)}
          translate="no"
          className={cn(
            'min-h-16 w-full min-w-0 resize-y rounded-lg border border-line bg-card px-2.5 py-1.5 text-xs font-bold text-ink transition-colors',
            'placeholder:font-normal placeholder:text-ink-subtle focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20',
          )}
        />
        <FieldNoteLine note={note} />
      </div>
    );
  }

  const type = inputType(field);
  return (
    <div className="flex flex-col gap-1">
      <FieldTitle label={label + (field.required ? ' *' : '')} fromLink={field.fromLink} />
      <div className="flex flex-wrap items-center gap-1.5">
        <input
          type={type}
          aria-label={label}
          aria-invalid={!!(note?.warn && field.error)}
          {...(field.type === 'number' ? { inputMode: 'decimal' as const } : {})}
          {...(field.min ? { min: field.min } : {})}
          value={field.value}
          placeholder={label}
          onChange={(e) => onChange(e.target.value)}
          style={field.cols ? { width: `${field.cols}ch`, maxWidth: '100%' } : undefined}
          className={cn(
            'min-w-0 rounded-lg border border-line bg-card px-2.5 py-1.5 text-xs text-ink transition-colors',
            'placeholder:text-ink-subtle focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20',
            // What the person types is bold and in full ink, so it stands apart
            // from the snippet's own words around it, which stay muted and
            // regular. The hint stays regular, so an empty box never looks
            // filled. Same on all four fill surfaces; picked values (dates)
            // keep their own look.
            type === 'text' ? 'font-bold placeholder:font-normal' : '',
            // A floor, not a width: long surrounding prose would otherwise
            // squeeze a flex-1 input down to a few characters. The row wraps,
            // so the prose gives way and takes the line above instead.
            field.cols ? '' : 'flex-1 min-w-[7rem]',
          )}
        />
      </div>
      <FieldNoteLine note={note} />
      <PreviewAdjust field={field} onValue={onChange} onFormat={onFormat} />
    </div>
  );
}

const ADJ_CONTROL =
  'h-7 min-w-0 flex-1 rounded-lg border border-line bg-card px-2 text-[11px] text-ink ' +
  'focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20';
const ADJ_LABEL =
  'w-11 shrink-0 text-[10px] font-semibold uppercase tracking-wide text-ink-subtle';

interface PreviewAdjustProps {
  field: SbFillField;
  onValue: (value: string) => void;
  onFormat: (format: string) => void;
}

/**
 * The Date/Time builder's three decisions — which format, which day, what time
 * on it — offered again while the form is open, so a date that is nearly right
 * does not have to be typed out by hand.
 *
 * What each control MEANS is decided in `extension/shared/fill-form.js`; this
 * only draws it, in the same words and the same order as the builder in the
 * rail. Day and Clock write a value the operator could have picked by hand, so
 * they go through `onValue` and everything downstream reads them as ordinary
 * answers. Only Format is held apart: it changes how the value prints, not what
 * the value is.
 *
 * Collapsed behind one link. Nearly every fill wants the day the field already
 * opens on, and three rows under every date would push a short form off screen
 * for a choice most people never make.
 */
function PreviewAdjust({ field, onValue, onFormat }: PreviewAdjustProps) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<SbDayMode>('none');
  const [amount, setAmount] = useState('1');
  const [unit, setUnit] = useState('D');
  const [back, setBack] = useState(false);
  const [named, setNamed] = useState('');

  const adjust = field.adjust;
  if (!adjust) return null;

  const namedValue = named || adjust.days[0]?.value || '';

  // Every control recomputes the whole choice, because the answer is the four
  // of them together: changing the unit with an amount already typed must move
  // the date, not wait for the amount to be retyped.
  function applyDay(next: {
    mode?: SbDayMode;
    amount?: string;
    unit?: string;
    back?: boolean;
    named?: string;
  }) {
    const value = dayValue(
      field.type,
      {
        mode: next.mode ?? mode,
        amount: next.amount ?? amount,
        unit: next.unit ?? unit,
        back: next.back ?? back,
        named: next.named ?? namedValue,
      },
      field.value,
    );
    // '' means the engine has not loaded. Writing it would clear a date the
    // operator already set, which is worse than the control doing nothing.
    if (value) onValue(value);
  }

  function applyClock(hour: string, minute: string) {
    const value = clockValue(field.type, hour, minute, field.value);
    if (value) onValue(value);
  }

  return (
    <div className="flex flex-col">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className={cn(
          'self-start px-1 py-0.5 text-[10px] font-semibold transition-colors',
          open ? 'text-primary' : 'text-ink-subtle hover:text-primary',
        )}
      >
        Options {open ? '▴' : '▾'}
      </button>

      {open && (
        <div className="mt-1 flex flex-col gap-1.5 rounded-lg border border-line bg-bg-alt px-2 py-2">
          {adjust.formats.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className={ADJ_LABEL}>Format</span>
              <select
                value={field.format}
                onChange={(e) => onFormat(e.target.value)}
                className={ADJ_CONTROL}
              >
                {adjust.formats.map((f) => (
                  <option key={f.value || 'raw'} value={f.value}>
                    {f.label} · {f.sample}
                  </option>
                ))}
              </select>
            </div>
          )}

          {adjust.modes.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className={ADJ_LABEL}>Day</span>
              <select
                value={mode}
                onChange={(e) => {
                  const next = e.target.value as SbDayMode;
                  setMode(next);
                  applyDay({ mode: next });
                }}
                className={ADJ_CONTROL}
              >
                {adjust.modes.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>

              {/* Only one of the two shapes is ever an answer, so the other is
                  not on screen at all rather than sitting there disabled. */}
              {mode === 'fixed' && (
                <div className="flex w-full items-center gap-1.5">
                  <input
                    type="number"
                    min={1}
                    step={1}
                    value={amount}
                    onChange={(e) => {
                      setAmount(e.target.value);
                      applyDay({ amount: e.target.value });
                    }}
                    className={cn(ADJ_CONTROL, 'w-14 flex-none')}
                  />
                  <select
                    value={unit}
                    onChange={(e) => {
                      setUnit(e.target.value);
                      applyDay({ unit: e.target.value });
                    }}
                    className={ADJ_CONTROL}
                  >
                    {adjust.units.map((u) => (
                      <option key={u.value} value={u.value}>
                        {u.label}
                      </option>
                    ))}
                  </select>
                  <label className="flex shrink-0 cursor-pointer items-center gap-1 text-[11px] text-ink-muted">
                    <input
                      type="checkbox"
                      checked={back}
                      onChange={(e) => {
                        setBack(e.target.checked);
                        applyDay({ back: e.target.checked });
                      }}
                      className="h-3 w-3 accent-primary"
                    />
                    backwards
                  </label>
                </div>
              )}

              {mode === 'named' && (
                <select
                  value={namedValue}
                  onChange={(e) => {
                    setNamed(e.target.value);
                    applyDay({ named: e.target.value });
                  }}
                  className={cn(ADJ_CONTROL, 'w-full flex-none')}
                >
                  {adjust.days.map((d) => (
                    <option key={d.value} value={d.value}>
                      {d.label}
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}

          {adjust.hours.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className={ADJ_LABEL}>Clock</span>
              <select
                value={adjust.hour}
                onChange={(e) => applyClock(e.target.value, adjust.minute)}
                className={ADJ_CONTROL}
              >
                {adjust.hours.map((h) => (
                  <option key={h} value={h}>
                    {h}
                  </option>
                ))}
              </select>
              <span className="shrink-0 text-[11px] text-ink-subtle">:</span>
              <select
                value={adjust.minute}
                onChange={(e) => applyClock(adjust.hour, e.target.value)}
                className={ADJ_CONTROL}
              >
                {adjust.minutes.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
