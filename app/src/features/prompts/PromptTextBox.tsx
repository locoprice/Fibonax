import {
  forwardRef,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type FormEvent,
  type KeyboardEvent,
  type MouseEvent,
} from 'react';
import { blankSegments } from '@/lib/promptBlanks';
import { cn } from '@/lib/utils';

export interface PromptTextBoxHandle {
  /** The caret or selection, in characters of the text. Kept while focus is in a window. */
  selection(): { start: number; end: number };
  /** Puts the caret at a character of the text and the focus in the box. */
  focusAt(offset: number): void;
}

interface PromptTextBoxProps {
  id: string;
  /** Id of the words above the box, which name it. */
  labelledBy: string;
  value: string;
  /** The named blanks of the whole prompt, so one asked for in another part shows here too. */
  titles: ReadonlyMap<string, string>;
  placeholder: string;
  autoFocus?: boolean;
  onChange: (text: string) => void;
  onFocus: () => void;
  /** Ctrl+Z once nothing typed here is left to undo: the last blank added, saved or removed. */
  onUndoOther: () => void;
}

/** The text at one point of its history, and where the caret was. */
interface Moment {
  text: string;
  at: number;
}

const HISTORY_MAX = 200;

const CHIP =
  'mx-px inline-block max-w-full cursor-default select-none truncate rounded-[6px] bg-primary-light px-1.5 align-bottom text-xs font-semibold leading-5 text-primary';

function chipElement(raw: string, title: string): HTMLElement {
  const chip = document.createElement('span');
  chip.contentEditable = 'false';
  chip.dataset.blank = raw;
  chip.className = CHIP;
  chip.textContent = title;
  return chip;
}

/**
 * Draws the text: plain words, with every blank as a chip. A last empty line
 * only shows, and only takes the caret, with a break after it, so the box
 * always ends in one, marked so it is never read as text.
 */
function render(root: HTMLElement, text: string, titles: ReadonlyMap<string, string>) {
  root.replaceChildren(
    ...blankSegments(text, titles).map((segment) =>
      segment.kind === 'text' ? document.createTextNode(segment.text) : chipElement(segment.raw, segment.title),
    ),
  );
  closeWithBreak(root);
}

function closeWithBreak(root: HTMLElement) {
  root.querySelectorAll<HTMLElement>('br[data-tail]').forEach((br) => {
    if (br !== root.lastChild) br.removeAttribute('data-tail');
  });
  const last = root.lastChild;
  if (last instanceof HTMLElement && last.dataset.tail !== undefined) return;
  const br = document.createElement('br');
  br.dataset.tail = '';
  root.appendChild(br);
}

/** Reads the box, or a piece of it, back as text, whatever shape an edit left it in. */
function read(root: Node): string {
  let out = '';
  const walk = (node: Node) => {
    node.childNodes.forEach((child) => {
      if (child.nodeType === Node.TEXT_NODE) {
        out += child.nodeValue ?? '';
        return;
      }
      if (!(child instanceof HTMLElement)) return;
      if (child.dataset.blank !== undefined) {
        out += child.dataset.blank;
        return;
      }
      if (child.tagName === 'BR') {
        if (child.dataset.tail === undefined) out += '\n';
        return;
      }
      if ((child.tagName === 'DIV' || child.tagName === 'P') && out !== '' && !out.endsWith('\n')) out += '\n';
      walk(child);
    });
  };
  walk(root);
  return out.replace(/\u00A0/g, ' ');
}

/** The blanks drawn in the box, to compare with the ones its text holds. */
function drawn(root: HTMLElement): string {
  return Array.from(root.querySelectorAll<HTMLElement>('[data-blank]'), (chip) => `${chip.dataset.blank}=${chip.textContent}`).join('\n');
}

function expected(text: string, titles: ReadonlyMap<string, string>): string {
  return blankSegments(text, titles)
    .flatMap((segment) => (segment.kind === 'blank' ? [`${segment.raw}=${segment.title}`] : []))
    .join('\n');
}

/** Characters of the text before a point in the box. */
function offsetAt(root: HTMLElement, node: Node, offset: number): number {
  const range = document.createRange();
  range.setStart(root, 0);
  range.setEnd(node, offset);
  return read(range.cloneContents()).length;
}

/** The point in the box of a character of the text; inside a chip, the point after it. */
function pointAt(root: HTMLElement, offset: number): { node: Node; offset: number } {
  let left = offset;
  for (let i = 0; i < root.childNodes.length; i++) {
    const child = root.childNodes[i] as Node;
    if (child.nodeType === Node.TEXT_NODE) {
      const length = (child.nodeValue ?? '').length;
      if (left <= length) return { node: child, offset: left };
      left -= length;
      continue;
    }
    if (left === 0) return { node: root, offset: i };
    const holder = document.createElement('div');
    holder.appendChild(child.cloneNode(true));
    const length = read(holder).length;
    if (left < length) return { node: root, offset: i + 1 };
    left -= length;
  }
  // Before the closing break, where the last line is.
  return { node: root, offset: Math.max(0, root.childNodes.length - 1) };
}

/**
 * A text box of the prompt editor. It holds plain text, grows with it, and
 * shows each blank as a chip with its name: typing cannot break one, and
 * nobody meets the code behind it. Copy and cut take the code along, so a
 * sentence moved to another part keeps its blanks.
 */
export const PromptTextBox = forwardRef<PromptTextBoxHandle, PromptTextBoxProps>(function PromptTextBox(
  { id, labelledBy, value, titles, placeholder, autoFocus = false, onChange, onFocus, onUndoOther },
  ref,
) {
  const rootRef = useRef<HTMLDivElement>(null);
  const selRef = useRef({ start: value.length, end: value.length });
  const [empty, setEmpty] = useState(value === '');
  // What Ctrl+Z walks back through. The browser keeps a history of its own, but
  // loses it whenever the box is drawn again, which every new blank does.
  const historyRef = useRef<{ past: Moment[]; future: Moment[]; typing: boolean }>({ past: [], future: [], typing: false });
  // The text as last typed or drawn, whether the next text to arrive was typed
  // here, and the caret a step of the history asks for.
  const textRef = useRef(value);
  const typedRef = useRef(false);
  const caretRef = useRef<number | null>(null);

  function readSelection(): { start: number; end: number } | null {
    const root = rootRef.current;
    const sel = window.getSelection();
    if (!root || !sel || sel.rangeCount === 0) return null;
    const range = sel.getRangeAt(0);
    if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return null;
    const start = offsetAt(root, range.startContainer, range.startOffset);
    return { start, end: range.collapsed ? start : offsetAt(root, range.endContainer, range.endOffset) };
  }

  function placeCaret(offset: number) {
    const root = rootRef.current;
    const sel = window.getSelection();
    if (!root || !sel) return;
    const point = pointAt(root, offset);
    const range = document.createRange();
    range.setStart(point.node, point.offset);
    sel.removeAllRanges();
    sel.addRange(range);
    selRef.current = { start: offset, end: offset };
  }

  // The box itself is the source while it is typed in. It is drawn again only
  // when the text was changed elsewhere, or when a blank appeared, went or was
  // renamed, and then the caret goes back where it was.
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    setEmpty(value === '');
    const caret = caretRef.current;
    caretRef.current = null;
    // A change made elsewhere starts the history again: a renamed blank sits in
    // other boxes too, and going back past it here would undo half of it.
    if (value !== textRef.current && !typedRef.current) {
      historyRef.current = { past: [], future: [], typing: false };
    }
    typedRef.current = false;
    textRef.current = value;
    if (root.lastChild && read(root) === value && drawn(root) === expected(value, titles)) return;
    const at = document.activeElement === root ? readSelection() : null;
    render(root, value, titles);
    if (at) placeCaret(Math.min(caret ?? at.end, value.length));
  }, [value, titles]);

  useLayoutEffect(() => {
    if (!autoFocus) return;
    rootRef.current?.focus();
    placeCaret(rootRef.current ? read(rootRef.current).length : 0);
  }, [autoFocus]);

  useImperativeHandle(ref, () => ({
    selection: () => {
      keepSelection();
      return selRef.current;
    },
    focusAt: (offset: number) => {
      rootRef.current?.focus();
      placeCaret(offset);
    },
  }));

  function keepSelection() {
    const now = readSelection();
    if (now) selRef.current = now;
  }

  function send(text: string) {
    textRef.current = text;
    typedRef.current = true;
    onChange(text);
  }

  /** Hands over what the box now says. Letters typed in one go are one step of the history. */
  function takeEdit(typedLetter: boolean) {
    const root = rootRef.current;
    if (!root) return;
    closeWithBreak(root);
    const before: Moment = { text: textRef.current, at: selRef.current.end };
    keepSelection();
    const text = read(root);
    setEmpty(text === '');
    if (text === before.text) return;
    const history = historyRef.current;
    if (!typedLetter || !history.typing) history.past = [...history.past, before].slice(-HISTORY_MAX);
    history.future = [];
    history.typing = typedLetter;
    send(text);
  }

  function handleInput(e: FormEvent<HTMLDivElement>) {
    const input = e.nativeEvent as InputEvent;
    // Half a composed letter is not text yet: handled when the letter is done.
    if (input.isComposing) {
      setEmpty(false);
      return;
    }
    takeEdit(input.inputType === 'insertText' && (input.data ?? '').length === 1 && input.data !== ' ');
  }

  function stepBack(forward: boolean) {
    const history = historyRef.current;
    const from = forward ? history.future : history.past;
    const to = from.pop();
    history.typing = false;
    if (!to) {
      if (!forward) onUndoOther();
      return;
    }
    (forward ? history.past : history.future).push({ text: textRef.current, at: selRef.current.end });
    caretRef.current = to.at;
    send(to.text);
  }

  function handleKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.nativeEvent.isComposing) return;
    const key = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && !e.altKey && (key === 'z' || key === 'y')) {
      e.preventDefault();
      stepBack(key === 'y' || e.shiftKey);
      return;
    }
    if (e.key !== 'Enter') return;
    e.preventDefault();
    document.execCommand('insertLineBreak');
  }

  // Text goes in as text: whatever formatting it was copied with stays behind.
  // Put in directly and in one piece, so one Ctrl+Z takes all of it out again.
  function handlePaste(e: ClipboardEvent<HTMLDivElement>) {
    e.preventDefault();
    const pasted = e.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n');
    const sel = window.getSelection();
    if (!pasted || !sel || !readSelection()) return;
    const range = sel.getRangeAt(0);
    range.deleteContents();
    const node = document.createTextNode(pasted);
    range.insertNode(node);
    sel.collapse(node, pasted.length);
    takeEdit(false);
  }

  function handleCopy(e: ClipboardEvent<HTMLDivElement>) {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return;
    e.preventDefault();
    e.clipboardData.setData('text/plain', read(sel.getRangeAt(0).cloneContents()));
    if (e.type === 'cut') document.execCommand('delete');
  }

  // A chip is one piece: clicking it puts the caret after it.
  function handleClick(e: MouseEvent<HTMLDivElement>) {
    const chip = (e.target as HTMLElement).closest('[data-blank]');
    if (!chip) return;
    const range = document.createRange();
    range.setStartAfter(chip);
    range.collapse(true);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
    keepSelection();
  }

  return (
    <div
      ref={rootRef}
      id={id}
      role="textbox"
      tabIndex={0}
      aria-multiline="true"
      aria-labelledby={labelledBy}
      aria-placeholder={placeholder}
      data-placeholder={placeholder}
      contentEditable
      suppressContentEditableWarning
      spellCheck
      translate="no"
      onInput={handleInput}
      onCompositionEnd={() => takeEdit(false)}
      onKeyDown={handleKeyDown}
      onKeyUp={keepSelection}
      onMouseUp={keepSelection}
      onPaste={handlePaste}
      onCopy={handleCopy}
      onCut={handleCopy}
      onDrop={(e) => e.preventDefault()}
      onClick={handleClick}
      onFocus={onFocus}
      onBlur={keepSelection}
      className={cn(
        'relative min-h-[89px] w-full whitespace-pre-wrap break-words rounded-[12px] border border-line bg-card px-3 py-2.5 text-sm leading-relaxed text-ink focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20',
        empty &&
          'before:pointer-events-none before:absolute before:left-3 before:right-3 before:top-2.5 before:text-ink-subtle before:content-[attr(data-placeholder)]',
      )}
    />
  );
});
