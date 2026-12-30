import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CalendarClock,
  CalendarRange,
  Eye,
  History,
  Info,
  Languages,
  PanelRightClose,
  PanelRightOpen,
  Pencil,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tooltip } from '@/components/ui/tooltip';
import { nameFromEvent, sanitizeName } from '@/lib/nameText';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Segmented } from '@/components/ui/segmented';
import { Toggle, ToggleGroup } from '@/components/ui/toggle';
import { AssetAboutButton } from '@/components/shared/AssetAboutButton';
import { ReviewStatusMenu } from '@/components/shared/ReviewStatusMenu';
import { TeamLastUseLine } from '@/components/shared/TeamLastUseLine';
import { UsageDescriptionField } from '@/components/shared/UsageDescriptionField';
import { ProSoon, ProSoonLock, PRO_SOON_CONTROL } from '@/components/shared/ProSoon';
import { isProFeatureAvailable } from '@/lib/proFeatures';
import {
  DraftFromTextButton,
  DraftNotice,
  type DraftNoticeState,
} from '@/components/shared/DraftWithAi';
import { snippetDraftFields, type DraftResult } from '@/lib/aiDraft';
import { findSimilar, snippetCandidates } from '@/lib/draftSimilar';
import { useDraftStore } from '@/stores/draftStore';
import { useReviewApprover } from '@/lib/useReviewApprover';
import { LabelPicker } from '@/features/labels/LabelPicker';
import { LabelSuggestions } from '@/features/labels/LabelSuggestions';
import { FormButtonDialog } from '@/features/snippets/FormButtonDialog';
import { FormCalculatorDialog } from '@/features/snippets/FormCalculatorDialog';
import { ConditionList, FormConditionDialog, RuleSummary } from '@/features/snippets/FormConditionDialog';
import { FormDateDialog } from '@/features/snippets/FormDateDialog';
import { FormulaListSection, ItemListSection } from '@/features/snippets/formulaDialogParts';
import { FormPriceLineDialog } from '@/features/snippets/FormPriceLineDialog';
import { FormInterestDialog } from '@/features/snippets/FormInterestDialog';
import type { InterestKind } from '@/lib/formulaToken';
import { FormDateRangeDialog } from '@/features/snippets/FormDateRangeDialog';
import { FormMenuDialog } from '@/features/snippets/FormMenuDialog';
import { FormNumberDialog } from '@/features/snippets/FormNumberDialog';
import { FormPictureDialog } from '@/features/snippets/FormPictureDialog';
import { FormattedBodyBox, type BodyBoxHandle, type MakeFieldRequest } from '@/features/snippets/FormattedBodyBox';
import { FormTextDialog } from '@/features/snippets/FormTextDialog';
import { FormTimeDialog } from '@/features/snippets/FormTimeDialog';
import { OccasionsDialog } from '@/features/snippets/OccasionsDialog';
import { SnippetPreview } from '@/features/snippets/SnippetPreview';
import { SnippetQualityButton } from '@/features/snippets/SnippetQualityButton';
import { SEASONAL_TOKEN } from '@/lib/season';
import { MY_DETAIL_WORDS, myToken } from '@/lib/myDetails';
import { otherRowForLanguage, snippetGroupKey } from '@/lib/snippetGrouping';
import { cn, countCharacters, countWords } from '@/lib/utils';
import { findMenuTokenAt, nextMenuName } from '@/lib/formMenuToken';
import {
  bareShortcut,
  bodyItems,
  buildImportToken,
  CURSOR_TOKEN,
  importShortcutOf,
  changedSpan,
  itemTitle,
  readersOf,
  renameInBody,
  tokenName,
  type BodyItem,
  type BodyItemKind,
} from '@/lib/bodyItems';
import { buildFormTextToken, nextTextName } from '@/lib/formTextToken';
import {
  findRuleAt,
  rulesInBody,
  summarizeEntry,
  summarizeRule,
  type RuleInBody,
} from '@/lib/conditionRule';
import { buildFormNumberToken, DEFAULT_CURRENCY, nextNumberName, type CurrencyCode } from '@/lib/formNumberToken';
import { numberFromSample } from '@/lib/emailLayout';
import {
  buildFormDateToken,
  dateFormatOptions,
  DEFAULT_DATE_FORMAT,
  DEFAULT_TIME_FORMAT,
  nextDateName,
  TIME_FORMAT_OPTIONS,
  type DateFormat,
  type TimeFormat,
} from '@/lib/formDateToken';
import { fieldNameFromWords } from '@/lib/linkFieldName';
import { linkValue, parseLinkRule, readLinkAttr } from '@/lib/linkRule';
import { clearBodySlot, rowBodies, setBodySlot } from '@/lib/snippetBodies';
import { translateApi, type TranslateTarget } from '@/lib/api/translateApi';
import {
  DEFAULT_TRIGGER_CONFIG,
  deriveTriggerFromName,
  sanitizeTriggerInput,
} from '@/lib/triggerUtils';
import { slotMismatchMessage, snippetMismatch } from '@/lib/languageDetect';
import {
  checkLanguageSync,
  languageName,
  languageStatusLabel,
  languageSyncNotice,
  languageUpdateTimes,
  siblingLanguages,
  TRANSLATION_LANGUAGES,
  type LanguageTimes,
} from '@/lib/languageSync';
import { useLanguageHistory } from '@/lib/useLanguageHistory';
import { useSnippetStore } from '@/stores/snippetStore';
import { useUiStore } from '@/stores/uiStore';
import { useMinWidth } from '@/lib/useViewportGate';
import { useLabelStore } from '@/stores/labelStore';
import { useSettingsStore } from '@/stores/settingsStore';
import type { SnippetBodies, SnippetRow } from '@/types/database';
import {
  snippetFormSchema,
  type SnippetFormValues,
} from '@/types/schemas';

// Each language is a first-class picker option with its own color (FR re-added v2.88.0).
const LANG_PICKER: SnippetFormValues['language'][] = ['EN', 'IT', 'ES', 'FR', 'MULTI'];

// The width at which the dialog can afford its third panel: 839px of rail and
// editor plus the preview's 321px, with 94vw to spare for the backdrop.
const PREVIEW_MIN_WIDTH = 1280;

/**
 * Alternative queries are stored on the row being edited, not on the language
 * group, which is the one thing about the field a user cannot see.
 */
const VARIANT_HINT =
  'These queries belong to this language variant only. To use the same ones in ' +
  'EN, IT or ES, open each variant and save. The language picker fires as soon ' +
  'as any variant matches.';

/**
 * What Multi is for, on the button itself. The four language slots explain
 * themselves; Multi does not, and the two things a user cannot guess are that
 * it holds a single mixed body and that no language check runs on it.
 */
const MULTI_HINT =
  'One body, any mix of languages. No language check here. ' +
  'Use EN, IT, ES or FR for separate translations.';

// The body placeholder's opening word in the language the tab is set to, so an
// empty EN slot doesn't sit there suggesting "Dear" for an Italian message.
// Same address words as GENDER_WORDS' unmarked (masculine) form in
// extension/formula-engine.js (Caro / Querido / Cher) — reused, not invented,
// so the placeholder and the {gender:} chip never disagree on the word.
// MULTI carries no single language, so it falls back to English like
// {greeting} does for the same slot.
const BODY_PLACEHOLDER: Record<SnippetFormValues['language'], string> = {
  EN:    'Dear {first_name}, …',
  IT:    'Caro {first_name}, …',
  ES:    'Querido {first_name}, …',
  FR:    'Cher {first_name}, …',
  MULTI: 'Dear / Caro / Querido {first_name}, …',
};

// Inline hex OK per CLAUDE.md — mirrors SnippetsTable.tsx language palette
const LANG_CONFIG: Record<
  SnippetFormValues['language'],
  { fg: string; bg: string; bdr: string; label: string }
> = {
  EN:    { fg: '#1B4FD8', bg: '#EEF2FF', bdr: '#BED0FF', label: 'EN' },
  IT:    { fg: '#15803D', bg: '#F0FDF4', bdr: '#86EFAC', label: 'IT' },
  ES:    { fg: '#C2410C', bg: '#FFF7ED', bdr: '#FDBA74', label: 'ES' },
  FR:    { fg: '#0D9488', bg: '#F0FDFA', bdr: '#99F6E4', label: 'FR' },
  MULTI: { fg: '#7C3AED', bg: '#F5F3FF', bdr: '#C4B5FD', label: 'Multi' },
};

type FieldErrors = Partial<Record<keyof SnippetFormValues, string>>;

const EMPTY_FORM: SnippetFormValues = {
  name: '',
  trigger: '',
  content: '',
  bodies: {},
  bodies_html: {},
  folder_id: null,
  language: 'EN',
  pinned: false,
  alternative_queries: [],
  usage_description: null,
  check_unfinished: true,
};

/**
 * How long the body must sit still before the language check gives a verdict.
 *
 * The check needs a few words before it says anything, so running it per
 * keystroke would judge half-typed sentences and flash a message the next
 * letter retracts. Waiting for a pause means the verdict lands between
 * thoughts rather than mid-word.
 */
const LANGUAGE_CHECK_DELAY_MS = 500;

// The rail was a row of Quick Insert chips until v3.14.4: one token per chip,
// its whole explanation in a hover title. Every one of them is now a toggle
// that says what the token does before it writes it, which is why no chip list
// survives here.
//
// Everything the rail offers has to read as built for the reader's own trade,
// whichever that is: a clinic, a repair shop and a law firm each open it and
// find their own words. So nothing here names an industry (see the root
// CLAUDE.md).
//
// Names the chip rail once shipped and no longer does: guest_name and
// property_name went in v2.150.0, then `nights`, `phone` and `review_link`.
// None of them meant anything to the engine — each resolved to a plain text
// field the {formtext} builder writes by name — and bodies already holding
// {phone_number} or {review_link} keep working untouched, since an unrecognised
// name has always fallen through to a text field.

const SIDEBAR_LABEL = 'text-[10px] font-semibold text-ink-muted uppercase tracking-widest';

// Avada centres tooltip text inside 200px, so this says what a field IS and
// sends the reader to the group for the rest. Each group already carries its
// own description and per-input instructions; repeating them here would give
// us two copies to keep in step and an unreadable wall of centred text.
const FIELDS_HINT =
  'A field is a blank you fill in when the snippet expands. Insert one from a group below and it becomes a box in the fill form. Open a group to see what it does.';

// The other three groups answer the same question about themselves, in the same
// three beats: what the thing is, what it does to the message, and where to
// look next. Each opens with the line that used to sit under the heading in
// the rail itself — the rail is 260px wide and every line spent explaining it
// is a line the toggles do not get, so the explanation lives on hover and the
// column stays a column of things you can click.
const ACTIONS_HINT =
  'Clicked while filling. Never printed. An action changes the values in the form as you work, so a figure you would otherwise reach for a calculator to get lands in one click. Open one below to see what it does.';
const MATH_HINT =
  'Calculated for you. A discounted price, a total, an average: math resolves as the snippet expands, from the numbers filled in. Open one below to see what it does.';
const LOGIC_HINT =
  'Worked out on its own. A line that shows or hides depending on an answer, the greeting the hour calls for: logic resolves as the snippet expands. Open one below to see what it does.';
const PICTURES_HINT =
  'Shown, not typed. A logo, a map or a photo goes into an email with the text. Chats and plain text boxes get the text only.';

// The four inputs the menu builder actually offers, so the rail explains the
// dialog before it opens rather than after.
// A number field is the one type that carries a guarantee rather than a
// picker: whatever is typed is a number by the time a formula reads it, or the
// formula refuses to answer instead of quietly treating it as zero.
const NUMBER_FIELDS: { label: string; hint: string }[] = [
  { label: 'Name',
    hint: 'What the field is called in the fill form, and how a formula refers to it. Arrives prefilled with the next free NUM_n.' },
  { label: 'Format',
    hint: 'Plain, Currency or Percent. It changes how the value prints, never the number a formula reads.' },
  { label: 'Default',
    hint: 'Optional. Left blank the field opens empty, which is not the same as starting at 0.' },
  { label: 'From a link',
    hint: 'Optional. The number before a word on a pasted web page, added up wherever it appears, or the number after a label.' },
];

// The three inputs FormButtonDialog offers, named as it names them, so opening
// the builder holds no surprises. `What it does` keeps the builder's own
// wording rather than a tidier one-word label: it is the input that decides
// whether the button does anything at all.
const BUTTON_FIELDS: { label: string; hint: string }[] = [
  { label: 'Label',
    hint: 'The text on the button. Left blank it reads Run.' },
  { label: 'What it does',
    hint: 'Each line sets one field to the result of an expression. Later lines see the earlier results, so one can feed the next.' },
  { label: 'Spacing',
    hint: 'Whether the button trims the space around it. On a line of its own it leaves a blank line behind unless it does.' },
];

// Fill from a pasted link sits under Actions, beside Button: two numbered
// steps (the word on the page, the kind of field), one Add field button, and
// the list of fields that already read a page. It carried a tick box and four
// Add buttons under about 140 words of explanation until v3.88.0, and before
// v3.84.0 it only described the feature, with nothing to press. The tick box
// in each field's own window stays as it was, for a field already in the
// snippet.
type PageFieldKind = 'text' | 'number' | 'date' | 'menu';

const PAGE_KIND_OPTIONS: readonly { value: PageFieldKind; label: string }[] = [
  { value: 'text', label: 'Text' },
  { value: 'number', label: 'Number' },
  { value: 'date', label: 'Date' },
  { value: 'menu', label: 'Choice' },
];

const PAGE_KINDS: readonly BodyItemKind[] = ['text', 'number', 'date', 'time', 'menu'];
const PAGE_NOUN = { one: 'field fills from the link', many: 'fields fill from the link' };
const PAGE_KIND_WORD: Record<string, string> = {
  text: 'Text',
  number: 'Number',
  date: 'Date',
  time: 'Time',
  menu: 'Choice',
};

/** The `link=` rule a field token carries, in its written spelling, or ''. */
function pageRuleOf(item: BodyItem): string {
  const start = item.raw.indexOf(':') + 1;
  const close = item.raw.lastIndexOf('}');
  return start === 0 || close < start ? '' : readLinkAttr(item.raw.slice(start, close));
}

function readsPage(item: BodyItem): boolean {
  return pageRuleOf(item) !== '';
}

/** "Text · after Customer", or what a count adds up. */
function pageDetail(item: BodyItem): string {
  const rule = parseLinkRule(pageRuleOf(item));
  const kind = PAGE_KIND_WORD[item.kind] ?? '';
  if (!rule) return kind;
  const words = rule.words.join(' or ');
  return rule.mode === 'before' ? `${kind} · adds up the numbers before ${words}` : `${kind} · after ${words}`;
}

const MENU_FIELDS: { label: string; hint: string }[] = [
  { label: 'Values',
    hint: 'The options the menu offers. Tick one to preselect it.' },
  { label: 'Selection',
    hint: 'Single Choice fills as radio buttons, Multiple Choice as checkboxes.' },
  { label: 'Name',
    hint: 'Optional. Only needed if the body reads the choice back; leave it blank and the menu still works.' },
  { label: 'From a link',
    hint: 'Optional. Picks the option a pasted web page names after a label. A page naming something else leaves the choice to you.' },
];

// One date and one time, each with the format it prints in. The group used to
// offer a fixed {start_date} and {end_date} instead, which answered the wrong
// question twice: both were plain calendars, neither could say how the date
// should read, and a snippet needing three dates had nothing to insert. A range
// is now what it always was underneath — the same field inserted twice, DATE_1
// opening it and DATE_2 closing it.
//
// The formats are the engine's own DATE_FORMATS / TIME_FORMATS. Samples rather
// than pattern strings do the explaining: the two numeric orders are
// indistinguishable on paper until you see a day past the twelfth in the first
// slot, which is exactly the mistake this dropdown exists to prevent.
const DATE_TIME_FIELDS: { label: string; hint: string }[] = [
  { label: 'Date',
    hint: 'Opens a calendar when the snippet expands. Insert it twice for a range — the second one arrives as DATE_2.' },
  { label: 'Time',
    hint: 'Opens a clock. 12-hour prints the AM or PM alongside, so a time can never be read as the wrong half of the day.' },
  { label: 'Format',
    hint: 'How the value prints. It changes the reading, never the value: a formula and {datetimediff} still see the date the picker set.' },
  { label: 'Automatic',
    hint: 'Not a field — a date worked out at expansion, with the time pinned. Count forward from today, or land on a named day like next Monday.' },
  { label: 'Range',
    hint: 'Two dates and the span between them. 1 to 3 September is 2 apart and 3 counting both ends; you pick which, and type the word after it.' },
];

// Every formula window reads its snippet's formulas the same way, so each
// toggle explains it the same way.
const FORMULA_REMOVE = {
  label: 'Remove',
  hint: 'The window shows how many formulas the snippet has. Manage lists them, each with Remove and Undo.',
};

// The Math section: one toggle per formula, each button opening its own window,
// the way the field toggles above read. A new formula is one entry here. The
// Calculator's By hand is the engine's own vocabulary
// (extension/formula-engine.js: FUNS, safeEval), for anything no window writes.
type FormulaWindow = 'price' | 'calculator' | InterestKind;

const MATH_FORMULAS: readonly {
  label: string;
  description: string;
  actions: readonly { window: FormulaWindow; label: string }[];
  fields: { label: string; hint: string }[];
}[] = [
  {
    label: 'Price line',
    description:
      'One line of a quote worked out from a price, so nobody does the arithmetic by hand. Adds the price box if the snippet has none.',
    actions: [{ window: 'price', label: 'Build the line' }],
    fields: [
      { label: 'Works out',
        hint: 'Minus a discount, plus a fee, a deposit, what the client saves, or the saving in %.' },
      FORMULA_REMOVE,
    ],
  },
  {
    label: 'Calculator',
    description:
      'Works out a number from figures filled in when the snippet expands, and prints the working: 100 - 25 - 5 = 70.',
    actions: [
      { window: 'calculator', label: 'Build the calculation' },
      { window: 'breakEven', label: 'Break-even point' },
    ],
    fields: [
      { label: 'Works out',
        hint: 'Add, subtract, multiply, divide, average, percent of, or percent change.' },
      { label: 'Break-even point',
        hint: 'How many units to sell to cover every cost, and the revenue they bring: 10000 / (50 - 30) = 500 (500 × 50 = 25000). Prints a short message when a number is missing, negative, or the price does not cover the cost.' },
      FORMULA_REMOVE,
      { label: 'By hand',
        hint: 'Type {= } yourself for anything else: + - * / with brackets, round(X, 2), avg(), min(), max(), abs(), floor(), ceil() and pow(X, N).' },
    ],
  },
  {
    label: 'Interest',
    description:
      'Interest on a principal, what a run of equal or growing payments is worth today, or the schedule of a loan, from numbers filled in when the snippet expands. Prints the working and the answers.',
    actions: [
      { window: 'simple', label: 'Simple interest' },
      { window: 'compound', label: 'Compound interest' },
      { window: 'annuity', label: 'Present value' },
      { window: 'geometric', label: 'Geometric progression' },
      { window: 'amortization', label: 'Amortization' },
    ],
    fields: [
      { label: 'Simple',
        hint: 'The interest and the total: 1000 × 5% × 3 = 150 (1000 + 150 = 1150).' },
      { label: 'Compound',
        hint: 'The final amount and the interest earned, added 12 times a year unless changed: 1000 × (1 + 5% / 12)^(12 × 3) = 1161.47 (+161.47).' },
      { label: 'Present value',
        hint: 'What equal payments, each made at the end of its period, are worth today: 100 × (1 - (1 + 5%)^-10) / 5% = 772.17.' },
      { label: 'Geometric progression',
        hint: 'What payments that grow by the same percentage each period are worth today. A rate of 5% and growth of 3% over 10 periods, starting at 100, is 874.76. Prints a short message when a number is missing or out of range.' },
      { label: 'Amortization',
        hint: 'A table of a loan repaid in equal payments, yearly unless changed: one line for each payment with the payment, the interest, the part repaid and what is still owed. The last payment is adjusted so the balance ends at 0.00.' },
      FORMULA_REMOVE,
    ],
  },
];

// A show or hide rule as the window reads it back, so the entry shows what
// one looks like before the window opens. Generic on purpose (🌍).
const RULE_EXAMPLE = summarizeRule({
  field: 'PLAN',
  operator: 'equals',
  value: 'annual',
  action: 'show',
  content: 'Two months free.',
  otherwise: '',
});

// A > 0 is the safest opening condition to hand someone: it is true of any
// filled number field, so the inserted block prints its text rather than
// vanishing while the author is still reading it.
const CONDITION_TOKEN = '{if:A > 0}text{endif}';

// The parts of a conditional block. The nesting note is not a style
// preference: resolveBody closes a block at the FIRST {endif} it finds
// (extension/formula-engine.js), so an inner block ends the outer one early.
const CONDITION_FIELDS: { label: string; hint: string }[] = [
  { label: 'Condition',
    hint: 'What has to be true. Numbers compare with >, <, >=, <=, == and !=; text with = or != against a value in quotes, like PLAN = "annual".' },
  { label: 'Branches',
    hint: 'Optional. {elseif: …} adds another case and {else} covers the rest. The first one that is true prints, and the others are dropped.' },
  { label: 'End',
    hint: '{endif} closes the block, and the first one found closes it — so a block cannot sit inside another. Leave it out and the text never prints.' },
];

const GREETING_TOKEN = '{greeting}';

// What each window and panel section lists, and what its count line calls them.
// Module-level so the lists keep one identity across renders.
const TEXT_KINDS: readonly BodyItemKind[] = ['text'];
const NUMBER_KINDS: readonly BodyItemKind[] = ['number'];
const MENU_KINDS: readonly BodyItemKind[] = ['menu'];
const BUTTON_KINDS: readonly BodyItemKind[] = ['button'];
const DATE_KINDS: readonly BodyItemKind[] = ['date', 'time'];
const AUTO_KINDS: readonly BodyItemKind[] = ['auto'];
const GREETING_KINDS: readonly BodyItemKind[] = ['greeting'];
const SEASONAL_KINDS: readonly BodyItemKind[] = ['seasonal'];
const CURSOR_KINDS: readonly BodyItemKind[] = ['cursor'];
const MINE_KINDS: readonly BodyItemKind[] = ['mine'];
const PICTURE_KINDS: readonly BodyItemKind[] = ['picture'];
const TEXT_NOUN = { one: 'text field', many: 'text fields' };
const NUMBER_NOUN = { one: 'number field', many: 'number fields' };
const MENU_NOUN = { one: 'choice field', many: 'choice fields' };
const BUTTON_NOUN = { one: 'button', many: 'buttons' };
const DATE_NOUN = { one: 'date or time field', many: 'date and time fields' };
const AUTO_NOUN = { one: 'automatic date', many: 'automatic dates' };
const GREETING_NOUN = { one: 'greeting', many: 'greetings' };
const SEASONAL_NOUN = { one: 'seasonal line', many: 'seasonal lines' };
const CURSOR_NOUN = { one: 'cursor position', many: 'cursor positions' };
const IMPORT_KINDS: readonly BodyItemKind[] = ['import'];
const IMPORT_NOUN = { one: 'snippet inside', many: 'snippets inside' };
const MINE_NOUN = { one: 'detail', many: 'details' };
const PICTURE_NOUN = { one: 'picture', many: 'pictures' };
const RANGE_NOUN = { one: 'date range count', many: 'date range counts' };
const isRangeCount = (expression: string) => /^datespan\(/i.test(expression);

// Hours, languages and options are the engine's own (GREETING_WORDS,
// sbGreetingSlot, sbResolveGreetingToken). The four thresholds are worth
// printing rather than summarising as "the time of day": whether 18:00 reads as
// afternoon or evening is exactly what an author checking this wants to know.
const GREETING_FIELDS: { label: string; hint: string }[] = [
  { label: 'Time',
    hint: 'Read from the clock where the snippet expands: morning from 5, afternoon from 12, evening from 18, night from 22.' },
  { label: 'Language',
    hint: 'Follows the snippet’s own language — English, Italian, Spanish or French. Force one with {greeting: lang=ES}.' },
  { label: 'Wording',
    hint: 'Optional. Replace any of the four with your own, like {greeting: morning=Hi there}. Declared empty, it prints nothing.' },
];


const FIELD_LABEL = 'block text-xs font-medium text-ink-muted mb-1.5';
const SELECT_CLASS =
  'h-10 w-full rounded-[10px] border border-line bg-card px-3 text-sm text-ink focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 disabled:opacity-50';

/**
 * Keyword → candidate alternative queries map.
 * Patterns match against the snippet name + trigger; matching suggestions are
 * shown as one-click chips below the tag input (auto-suggest feature).
 */
const KEYWORD_SUGGESTIONS: Array<{ pattern: RegExp; suggestions: string[] }> = [
  { pattern: /quote|estimate|preventivo|presup/i,  suggestions: ['quote', 'estimate', 'preventivo'] },
  { pattern: /avail|disponib/i,                    suggestions: ['availability', 'no availability', 'disponibilità'] },
  { pattern: /appointment|schedul/i,               suggestions: ['appointment', 'schedule', 'appuntamento'] },
  { pattern: /follow.?up/i,                        suggestions: ['follow up', 'follow-up', 'reminder'] },
  { pattern: /welcome|greet/i,                     suggestions: ['welcome', 'benvenuto', 'bienvenido'] },
  { pattern: /cancel|withdraw/i,                   suggestions: ['cancellation', 'refund', 'cancel'] },
  { pattern: /payment|invoice|receipt/i,           suggestions: ['payment', 'invoice', 'pagamento'] },
  { pattern: /discount|offer|sale/i,               suggestions: ['discount', 'offer', 'sconto'] },
  { pattern: /review|feedback/i,                   suggestions: ['review', 'feedback', 'recensione'] },
  { pattern: /info(rmation)?/i,                    suggestions: ['information', 'details', 'info'] },
  { pattern: /address|location/i,                  suggestions: ['address', 'location', 'directions'] },
  { pattern: /urgency|timer|countdown/i,           suggestions: ['urgent', 'limited time', 'last minute'] },
];

/**
 * What a save of this form would write, as one comparable string. Which
 * language is on screen is left out: looking at another language is no change.
 */
function formFingerprint(form: SnippetFormValues, labelIds: readonly string[]): string {
  const filled = (map: SnippetBodies): string[][] =>
    Object.entries(map)
      .filter(([, text]) => (text ?? '') !== '')
      .sort(([a], [b]) => a.localeCompare(b));
  return JSON.stringify([
    form.name,
    form.trigger,
    form.folder_id,
    form.pinned,
    form.alternative_queries,
    form.usage_description,
    form.check_unfinished,
    filled(setBodySlot(form.bodies, form.language, form.content)),
    filled(form.bodies_html ?? {}),
    [...labelIds].sort(),
  ]);
}

/**
 * The create/edit snippet dialog — two-panel layout (main editor + options sidebar).
 *
 * Open-state is driven by the UI store:
 *   - `newSnippetOpen === true`  → create mode
 *   - `editSnippetId` is a UUID  → edit mode, form is pre-populated
 *
 * The header "New snippet" button opens the dialog via the <DialogTrigger> wrapper.
 */
export function NewSnippetDialog() {
  const newOpen  = useUiStore((s) => s.newSnippetOpen);
  const editId   = useUiStore((s) => s.editSnippetId);
  const openNew  = useUiStore((s) => s.openNewSnippet);
  const closeNew = useUiStore((s) => s.closeNewSnippet);
  const closeEdit = useUiStore((s) => s.closeEditSnippet);
  const openEdit  = useUiStore((s) => s.openEditSnippet);

  const folders      = useSnippetStore((s) => s.folders);
  const snippets     = useSnippetStore((s) => s.snippets);
  const addSnippet              = useSnippetStore((s) => s.addSnippet);
  const editSnippetWithRevision = useSnippetStore((s) => s.editSnippetWithRevision);
  const removeSnippet           = useSnippetStore((s) => s.removeSnippet);
  const setReviewStatus         = useSnippetStore((s) => s.setReviewStatus);
  const isApprover              = useReviewApprover();
  const setSnippetLabels        = useLabelStore((s) => s.setSnippetLabels);
  const labels                  = useLabelStore((s) => s.labels);

  const openHistory = useUiStore((s) => s.openHistory);

  // Live preview panel — remembered per device, so closing it makes it stay closed.
  const previewWanted  = useUiStore((s) => s.snippetPreviewOpen);
  // Three panels need 1156px and a 1024px screen gives the dialog 963, which
  // left the editor 439px — the panel being edited, squeezed by the two that
  // frame it. Below 1280 the preview stands down. The stored preference is
  // untouched, so it comes back the moment the window is wide enough.
  const previewFits    = useMinWidth(PREVIEW_MIN_WIDTH);
  const previewOpen    = previewWanted && previewFits;
  const setPreviewOpen = useUiStore((s) => s.setSnippetPreviewOpen);

  // Snippet trigger prefix (e.g. "::") — a user setting, never hardcoded.
  // Shown as a leading affix on the Trigger field so the full shortcut
  // (prefix + token) is obvious at a glance. Mirrors ShortcutTag in SnippetsTable.
  const snippetPrefix =
    useSettingsStore((s) => s.profile?.trigger_snippet_seq) ||
    DEFAULT_TRIGGER_CONFIG.snippetTrigger;

  const editingSnippet = useMemo(
    () => (editId ? snippets.find((s) => s.id === editId) ?? null : null),
    [editId, snippets],
  );
  const mode: 'create' | 'edit' = editingSnippet ? 'edit' : 'create';
  const open = mode === 'edit' ? editingSnippet !== null : newOpen;

  const [form, setForm] = useState<SnippetFormValues>(EMPTY_FORM);
  // Counts the bodies loaded into the box, so a new opening reloads it.
  const [bodyLoads, setBodyLoads] = useState(0);
  // Labels are an association, not snippet content: they save alongside the
  // snippet but never enter the revision RPC, so assigning one doesn't create a
  // version entry. Hence local state rather than a SnippetFormValues field.
  const [labelIds, setLabelIds] = useState<string[]>([]);
  // Last trigger the name filled in. The trigger keeps following the name only
  // while it still equals this — the moment it doesn't, the user has typed
  // their own and owns it. A ref, not state: nothing renders from it.
  const autoTriggerRef = useRef('');
  const [altQueryDraft, setAltQueryDraft] = useState('');
  const [errors, setErrors] = useState<FieldErrors>({});
  // Language verdict for the slot currently on screen, recomputed as the user
  // types. Separate from `errors` because nothing here came from a submit: it
  // must not survive a language switch or block anything on its own.
  const [liveLanguageError, setLiveLanguageError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // Draft with AI: what the notice says, and whether a new snippet came from a
  // draft, in which case it is saved as AI generated rather than approved.
  const [draftNotice, setDraftNotice] = useState<DraftNoticeState | null>(null);
  const [aiDrafted, setAiDrafted] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  // Clear is armed by the first click and fires on the second, the same
  // two-step Delete uses. Wiping a translation is not undoable from here.
  const [confirmClear, setConfirmClear] = useState(false);
  // Translate: in flight, and the last failure. Overwriting a translation that
  // already has text is armed by a first click the same way Clear is, since it
  // replaces work the user may have written by hand.
  const [translating, setTranslating] = useState(false);
  const [translateError, setTranslateError] = useState<string | null>(null);
  const [confirmTranslate, setConfirmTranslate] = useState(false);
  // Save pauses once when it would leave a language with the old text, and goes
  // through on the next click: the same two steps Clear and Delete use.
  const [syncArmed, setSyncArmed] = useState(false);
  // Dropdown-menu field builder — writes a {formmenu:} token at the cursor.
  const [menuFieldOpen, setMenuFieldOpen] = useState(false);
  // Body caret, tracked so the menu chip can offer Edit when it sits inside a
  // {formmenu:} token. React's onSelect fires on plain caret moves, not only
  // on selections, which is what makes this cheap enough to keep in state.
  const [caret, setCaret] = useState(0);
  // The element a window is changing (a field, a button, an automatic date),
  // or null while it builds a new one. Held in state so the object stays
  // referentially stable while the window is open: rebuilding it per render
  // would reseed the window and wipe the edit.
  const [itemEdit, setItemEdit] = useState<BodyItem | null>(null);
  // Date or time field window, opened by Edit in the panel's list. New ones
  // are inserted straight from the panel.
  const [dateFieldOpen, setDateFieldOpen] = useState(false);
  // The last change a window saved, so the body's footer can offer Undo. Shown
  // only while the body is still exactly what that save left.
  const [lastSave, setLastSave] = useState<{
    note: string;
    start: number;
    length: number;
    text: string;
    after: string;
  } | null>(null);
  // Date-range builder — writes two dates and the span between them.
  const [dateRangeOpen, setDateRangeOpen] = useState(false);
  // Automatic-date builder — writes a {time:} token at the cursor. A dialog and
  // not a rail control: the day and the time are two independent decisions and
  // want two columns, which 260px cannot give them.
  const [autoDateOpen, setAutoDateOpen] = useState(false);
  // Your occasions: the calendar every seasonal line prints from. A seasonal
  // line's Edit opens it too, since the line has nothing of its own to change.
  const [occasionsOpen, setOccasionsOpen] = useState(false);
  // One cursor position per snippet: the engine reads the first and no other.
  // Snippet inside a snippet: every other snippet can go in, by its shortcut.
  // The one being edited is left out, so it can never take itself in.
  const importLibrary = useMemo(
    () => snippets.filter((s) => s.id !== editingSnippet?.id),
    [snippets, editingSnippet],
  );
  const importChoices = useMemo(
    () =>
      importLibrary
        .filter((s) => (s.triggers[0] ?? '').trim() !== '')
        .map((s) => {
          const t = (s.triggers[0] ?? '').trim();
          return { id: s.id, name: s.name || t, shortcut: t.startsWith(snippetPrefix) ? t : `${snippetPrefix}${t}` };
        })
        .sort((a, b) => a.name.localeCompare(b.name)),
    [importLibrary, snippetPrefix],
  );
  const [importPick, setImportPick] = useState('');
  const importSelf = useMemo(
    () => [form.trigger, ...(editingSnippet?.triggers ?? [])].filter((t) => t.trim() !== ''),
    [form.trigger, editingSnippet],
  );
  // The second line of an import's row: which snippet it puts in, or that
  // none has that shortcut.
  const importDetail = useCallback(
    (item: BodyItem) => {
      const key = bareShortcut(importShortcutOf(item.raw));
      if (key !== '' && importSelf.some((t) => bareShortcut(t) === key)) return 'This snippet itself: left out';
      const hit = importLibrary.find((s) => s.triggers.some((t) => bareShortcut(t) === key));
      return hit ? `Puts in “${hit.name || importShortcutOf(item.raw)}”` : 'No snippet has this shortcut';
    },
    [importLibrary, importSelf],
  );
  const hasCursorMark = useMemo(
    () => bodyItems(form.content).some((i) => i.kind === 'cursor'),
    [form.content],
  );
  // What {my: …} prints for the person writing, shown beside each detail.
  const myDetailsNow = useSettingsStore((s) => s.myDetails);
  const openOccasions = useCallback(() => setOccasionsOpen(true), []);
  // Date/Time builder — the format each of the two tokens is written with.
  // Inline state rather than a dialog: one dropdown is not worth a modal, and
  // seeing the choice next to the button is the whole point of it.
  const [dateFormat, setDateFormat] = useState<DateFormat>(DEFAULT_DATE_FORMAT);
  const [timeFormat, setTimeFormat] = useState<TimeFormat>(DEFAULT_TIME_FORMAT);
  // The word before the value on a pasted page, for the next field added from
  // the Fill from a pasted link entry, and the kind of field it becomes. The
  // word is cleared once a field takes it: a word belongs to one field, and
  // two fields reading the same word would always fill with the same answer.
  const [pageWords, setPageWords] = useState('');
  const [pageKind, setPageKind] = useState<PageFieldKind>('text');
  // Add field pressed with no word typed, so nothing to read.
  const [pageLinkError, setPageLinkError] = useState(false);
  // The rule and the name a Choice added from that entry starts with, handed
  // to its window.
  const [menuLink, setMenuLink] = useState('');
  const [menuName, setMenuName] = useState('');
  // The name, default and currency a Text or Number field made of a value in
  // an email layout starts with, handed to its window and cleared as it closes.
  const [fieldSeed, setFieldSeed] = useState<{ name: string; default: string; currency: CurrencyCode | null } | null>(null);
  // Text-field builder — writes a {formtext:} token at the cursor.
  const [textFieldOpen, setTextFieldOpen] = useState(false);
  // Number-field builder — writes a number token at the cursor. Its own type in
  // the rail; that it shares {formtext:}'s spelling is an engine constraint.
  const [numberFieldOpen, setNumberFieldOpen] = useState(false);
  // Action-button builder — writes a {button}…{/button} token at the cursor.
  const [actionButtonOpen, setActionButtonOpen] = useState(false);
  // Add a picture — uploads one and writes a {picture:} token at the cursor.
  const [pictureOpen, setPictureOpen] = useState(false);
  // Which formula window is open: a line of a quote from a price, or a calculator.
  const [formulaWindow, setFormulaWindow] = useState<FormulaWindow | null>(null);
  // Show or hide builder — writes an {if:} block at the cursor, or rewrites the
  // one the cursor sits in. Held in state for the same reason as itemEdit.
  const [ruleOpen, setRuleOpen] = useState(false);
  const [ruleEdit, setRuleEdit] = useState<RuleInBody | null>(null);

  // Read from the field itself: which saved percentages a window offers, and
  // whether it sits inside a condition, depend on exactly where the answer lands.
  function openFormulaWindow(which: FormulaWindow) {
    if (contentRef.current) setCaret(contentRef.current.selectionStart);
    setFormulaWindow(which);
  }

  // Auto-suggestions: derived from snippet name + trigger. Suggestions from
  // matching keyword rules that haven't been added yet are shown as one-click chips.
  const suggestedQueries = useMemo<string[]>(() => {
    const corpus = `${form.name} ${form.trigger}`.toLowerCase();
    if (!corpus.trim()) return [];
    const seen = new Set(form.alternative_queries);
    const out: string[] = [];
    for (const { pattern, suggestions } of KEYWORD_SUGGESTIONS) {
      if (pattern.test(corpus)) {
        for (const s of suggestions) {
          if (!seen.has(s) && !out.includes(s)) out.push(s);
        }
      }
    }
    return out.slice(0, 6); // cap at 6 so the UI stays compact
  }, [form.name, form.trigger, form.alternative_queries]);

  // Conflict detection: flag any tag that matches another snippet's primary trigger.
  const conflictingQueries = useMemo<Set<string>>(() => {
    const conflicts = new Set<string>();
    for (const tag of form.alternative_queries) {
      const collision = snippets.find(
        (s) => s.id !== editingSnippet?.id && s.triggers[0]?.toLowerCase() === tag.toLowerCase(),
      );
      if (collision) conflicts.add(tag);
    }
    return conflicts;
  }, [form.alternative_queries, snippets, editingSnippet]);

  // Reset form whenever the dialog opens (either mode) or the edit target changes.
  // The form is seeded once per open snippet, keyed on its id rather than the
  // row object: a change made while the editor is open (the review status menu
  // patches the row in the store) must not wipe text that is still unsaved.
  const editingSnippetRef = useRef(editingSnippet);
  editingSnippetRef.current = editingSnippet;
  const editingSnippetId = editingSnippet?.id ?? null;
  // What the form held when it was loaded, so opening another row can tell
  // whether that would throw away unsaved changes.
  const seededFormRef = useRef('');

  useEffect(() => {
    if (!open) return;
    const editingSnippet = editingSnippetRef.current;
    setErrors({});
    setSubmitError(null);
    setConfirmDelete(false);
    setConfirmClear(false);
    setSyncArmed(false);
    setAltQueryDraft('');
    setDraftNotice(null);
    setAiDrafted(false);
    // A new form starts with the trigger unclaimed, so the name may fill it.
    autoTriggerRef.current = '';
    if (editingSnippet) {
      // The bodies map drives the textarea: the snippet's per-language map, with
      // a legacy row (no `bodies` yet) surfacing its single body under the
      // active language.
      const initialBodies: SnippetFormValues['bodies'] = rowBodies(editingSnippet);
      // The language the person was looking at, when the row holds it.
      const asked = useUiStore.getState().editSnippetLanguage;
      const openOn =
        asked !== null && (initialBodies[asked] ?? '') !== '' ? asked : editingSnippet.language;
      const seeded: SnippetFormValues = {
        name:                 editingSnippet.name,
        trigger:              sanitizeTriggerInput(editingSnippet.triggers[0] ?? ''),
        content:              initialBodies[openOn] ?? '',
        bodies:               initialBodies,
        bodies_html:          editingSnippet.bodies_html ?? {},
        folder_id:            editingSnippet.folder_id,
        language:             openOn,
        pinned:               editingSnippet.pinned,
        alternative_queries:  editingSnippet.alternative_queries,
        usage_description:    editingSnippet.usage_description,
        check_unfinished:     editingSnippet.check_unfinished,
      };
      setForm(seeded);
      // Read once on open: the picker owns the draft from here, so a
      // background refresh can't stomp an in-progress edit.
      const seededLabels = useLabelStore.getState().snippetLabels.get(editingSnippet.id) ?? [];
      setLabelIds(seededLabels);
      seededFormRef.current = formFingerprint(seeded, seededLabels);
      // An AI update drafted from a new snippet's "Update it instead": shown
      // over the saved text, unsaved. The trigger, folder and labels stay the
      // snippet's own: people already type that trigger, and its language
      // variants are grouped by it.
      const handed = useDraftStore.getState().take('snippet', editingSnippet.id);
      if (handed?.kind === 'snippet') {
        const { title, body, language } = handed.draft;
        setForm((prev) => ({
          ...prev,
          name: sanitizeName(title),
          content: body,
          bodies: { ...prev.bodies, [language]: body },
          language,
        }));
        setDraftNotice({ mode: 'update', changes: handed.changes, text: '', similar: [] });
      }
    } else {
      // A snippet joined from the Suggestions on Analytics opens here, unsaved.
      // The trigger follows the name until the person types their own. Closing
      // the dialog clears the seed, so the next New snippet starts empty.
      const seed = useUiStore.getState().newSnippetSeed;
      setForm(seed ? { ...seed, name: sanitizeName(seed.name) } : EMPTY_FORM);
      autoTriggerRef.current = seed ? seed.trigger : '';
      setLabelIds([]);
    }
    // Every opening is a new body on screen: the box reloads from its layout.
    setBodyLoads((n) => n + 1);
  }, [open, editingSnippetId]);

  // Check the body against its own flag while it is being written, so a wrong
  // language is caught in the sentence that caused it rather than sprung at
  // save time — by then the user has finished, and the fix is a re-read of
  // text they thought was done.
  //
  // Only the slot on screen is judged here: an error about a variant the user
  // cannot see has nothing to act on, so the other slots stay with the submit
  // guard, which can switch the picker to them.
  const bodyText = form.content;
  const bodyLanguage = form.language;
  useEffect(() => {
    const pending = slotMismatchMessage(bodyText, bodyLanguage);
    // Only a complaint waits for the pause. Clearing is immediate, so text
    // that stops being wrong — reworded, emptied, or a language switch landing
    // on a slot whose body already fits — drops the message on the spot rather
    // than half a second later.
    if (pending === null) {
      setLiveLanguageError(null);
      return;
    }
    const timer = window.setTimeout(() => setLiveLanguageError(pending), LANGUAGE_CHECK_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [bodyText, bodyLanguage]);

  // One fault, one presentation. A submit error wins because it can be a
  // schema complaint the live check knows nothing about (an empty body); with
  // none pending, the live verdict speaks. Both render the same — a wrong
  // language blocks the save whether it was noticed while typing or at submit.
  const contentError = errors.content ?? liveLanguageError;

  // Keeping the language versions in step. What is saved is compared with what
  // the draft would save, so a language edited alone shows at once, before Save.
  // Older snippets keep one language per row. Those rows cannot change from
  // here, so their text counts as it stands.
  const savedBodies = useMemo<SnippetBodies>(
    () => (editingSnippet ? rowBodies(editingSnippet) : {}),
    [editingSnippet],
  );
  const siblings = useMemo(
    () => (editingSnippet ? siblingLanguages(editingSnippet, snippets) : []),
    [editingSnippet, snippets],
  );
  // Languages this snippet takes from another row, and which row that is.
  const otherRows = useMemo(() => {
    const found = new Map<SnippetFormValues['language'], SnippetRow>();
    if (!editingSnippet) return found;
    for (const language of LANG_PICKER) {
      const holder = otherRowForLanguage(editingSnippet, snippets, language);
      if (holder !== null) found.set(language, holder);
    }
    return found;
  }, [editingSnippet, snippets]);
  const languageSync = useMemo(() => {
    if (!editingSnippet) return null;
    const elsewhere: SnippetBodies = Object.fromEntries(siblings.map((s) => [s.language, s.text]));
    const draft = setBodySlot(form.bodies, form.language, form.content);
    return checkLanguageSync({ ...elsewhere, ...savedBodies }, { ...elsewhere, ...draft });
  }, [editingSnippet, siblings, savedBodies, form.bodies, form.language, form.content]);
  const behind = languageSync?.behind ?? [];
  const syncKey = behind.join(',');
  // A pause the person confirmed belongs to the languages it named. When they
  // change, so do the stakes, and Save asks again.
  useEffect(() => {
    setSyncArmed(false);
  }, [syncKey]);
  const syncNotice = languageSync ? languageSyncNotice(languageSync) : null;
  const syncText =
    syncNotice !== null && syncArmed ? `${syncNotice} Save anyway to keep it.` : syncNotice;
  // The first language behind that can be changed from this editor. One in
  // another row needs that row opened, and one already on screen needs no button.
  const updateTarget = behind.find(
    (language) =>
      language !== form.language &&
      !otherRows.has(language) &&
      (savedBodies[language] ?? '').trim() !== '',
  );
  const savedLanguageCount = TRANSLATION_LANGUAGES.filter(
    (language) => (savedBodies[language] ?? '').trim() !== '',
  ).length;
  // When each language was last updated. It needs the saved versions, which a
  // snippet with a single language has no use for.
  const history = useLanguageHistory(editingSnippetId, mode === 'edit' && savedLanguageCount > 1);
  const languageTimes = useMemo<LanguageTimes>(() => {
    const times: LanguageTimes =
      history && editingSnippet ? languageUpdateTimes(history, editingSnippet) : {};
    for (const sibling of siblings) times[sibling.language] = sibling.updatedAt;
    return times;
  }, [history, editingSnippet, siblings]);

  // Derived, not state: recomputing a split on every keystroke is cheaper than
  // keeping a second copy of the body in sync with it. Counts the active
  // language's body, so it follows the language pill on a translated snippet.
  const bodyWordCount = countWords(form.content);
  const bodyCharCount = countCharacters(form.content);

  // The Quality window's "reads a lot like" note compares against every other
  // snippet, one per group, leaving out this snippet's own translations.
  const qualityOthers = useMemo(() => {
    const own = editingSnippet ? snippetGroupKey(editingSnippet) : null;
    return snippetCandidates(own ? snippets.filter((s) => snippetGroupKey(s) !== own) : snippets);
  }, [snippets, editingSnippet]);

  // Translate fills a slot from the English body: offered on IT/ES/FR only. EN
  // is the source, and MULTI is a deliberate mix with no single target.
  const translateSlot =
    form.language === 'IT' || form.language === 'ES' || form.language === 'FR';
  const translateAvailable = isProFeatureAvailable('translate');
  const picturesAvailable = isProFeatureAvailable('snippetPictures');

  const contentRef = useRef<BodyBoxHandle | null>(null);

  // The box reports the layout of the language on screen after every change;
  // a language with nothing formatted has none.
  const updateLayout = useCallback((html: string | null) => {
    setForm((prev) => ({ ...prev, bodies_html: setBodySlot(prev.bodies_html ?? {}, prev.language, html ?? '') }));
  }, []);

  // Insert `value` at the textarea cursor (or append if focus is elsewhere),
  // then re-focus so the user can keep typing without losing position.
  function insertAtCursor(value: string) {
    const el = contentRef.current;
    if (!el) {
      setForm((prev) => {
        const next = prev.content + value;
        return {
          ...prev,
          content: next,
          bodies: { ...prev.bodies, [prev.language]: next },
        };
      });
      return;
    }
    const start = el.selectionStart ?? el.value.length;
    const end   = el.selectionEnd   ?? el.value.length;
    const next  = el.value.slice(0, start) + value + el.value.slice(end);
    setForm((prev) => ({
      ...prev,
      content: next,
      bodies: { ...prev.bodies, [prev.language]: next },
    }));
    // Restore cursor right after the inserted text on the next frame.
    setCaret(start + value.length);
    requestAnimationFrame(() => {
      el.focus();
      const pos = start + value.length;
      el.setSelectionRange(pos, pos);
    });
    if (errors.content) setErrors((prev) => ({ ...prev, content: undefined }));
  }

  // Swap the text between `start` and `end` for `value` — the edit path for a
  // token already in the body. Mirrors insertAtCursor's state update and caret
  // restore, so an edit and an insert leave the editor in the same shape.
  function replaceRange(start: number, end: number, value: string) {
    const el = contentRef.current;
    const source = el ? el.value : form.content;
    const next = source.slice(0, start) + value + source.slice(end);
    setForm((prev) => ({
      ...prev,
      content: next,
      bodies: { ...prev.bodies, [prev.language]: next },
    }));
    setCaret(start + value.length);
    if (el) {
      requestAnimationFrame(() => {
        // preventScroll: a plain focus() while a formula window is still open
        // (Remove, Undo) snaps the body back to its first line, and the author
        // loses their place in a long snippet.
        el.focus({ preventScroll: true });
        const pos = start + value.length;
        el.setSelectionRange(pos, pos);
      });
    }
    if (errors.content) setErrors((prev) => ({ ...prev, content: undefined }));
  }

  // The {formmenu:} token the caret is sitting in, if any — this is what turns
  // the chip from "insert a menu" into "edit this menu".
  const menuAtCaret = useMemo(() => findMenuTokenAt(form.content, caret), [form.content, caret]);

  // What the Date button will write next. Shown under the two dropdowns so the
  // author reads the token, and the name it claims, before it is in the body.
  const dateTokenPreview = useMemo(
    () =>
      buildFormDateToken({
        name: nextDateName(form.content, 'date'),
        kind: 'date',
        format: dateFormat,
      }),
    [form.content, dateFormat],
  );

  // The Date and Time buttons.
  function insertDateField(kind: 'date' | 'time') {
    insertAtCursor(
      buildFormDateToken({
        name: nextDateName(form.content, kind),
        kind,
        format: kind === 'time' ? timeFormat : dateFormat,
      }),
    );
  }

  function changePageWords(raw: string) {
    // `;` `{` `}` and line breaks would end or split the token, so they never get in.
    setPageWords(raw.replace(/[;{}\r\n]/g, ''));
    setPageLinkError(false);
  }

  /**
   * The Fill from a pasted link entry's Add field: a new field named after the
   * word it reads (CUSTOMER from "Customer"), under a generic name when the
   * word makes none. Choice opens its window with the word and the name filled
   * in, since a menu is nothing without its options.
   */
  function addPageField() {
    const link = linkValue(`after:${pageWords}`);
    if (link === '') {
      setPageLinkError(true);
      return;
    }
    const body = form.content;
    if (pageKind === 'menu') {
      setItemEdit(null);
      setMenuLink(link);
      setMenuName(fieldNameFromWords(pageWords, body, ''));
      setMenuFieldOpen(true);
      return;
    }
    insertAtCursor(
      pageKind === 'text'
        ? buildFormTextToken({ name: fieldNameFromWords(pageWords, body, nextTextName(body)), default: '', link })
        : pageKind === 'number'
          ? buildFormNumberToken({
              name: fieldNameFromWords(pageWords, body, nextNumberName(body)),
              format: 'plain',
              currency: DEFAULT_CURRENCY,
              default: '',
              link,
            })
          : buildFormDateToken({
              name: fieldNameFromWords(pageWords, body, nextDateName(body, 'date')),
              kind: 'date',
              format: dateFormat,
              link,
            }),
    );
    setPageWords('');
  }

  /**
   * A value selected in an email layout becomes a field in its place, named
   * after the words beside it (CUSTOMER from "Customer:"). Text and Number
   * open their window with the value as the default, an amount's currency
   * read off its sign; a Date goes straight in, as the Date button's does; a
   * Choice opens its window, since a menu is nothing without its options. The
   * box keeps the selection, so the window's Insert lands where the value was.
   */
  function makeField({ kind, sample, label }: MakeFieldRequest) {
    const body = form.content;
    setItemEdit(null);
    if (kind === 'date') {
      insertAtCursor(
        buildFormDateToken({ name: fieldNameFromWords(label, body, nextDateName(body, 'date')), kind: 'date', format: dateFormat }),
      );
      return;
    }
    if (kind === 'menu') {
      setMenuName(fieldNameFromWords(label, body, ''));
      setMenuFieldOpen(true);
      return;
    }
    if (kind === 'number') {
      const amount = numberFromSample(sample);
      setFieldSeed({ name: fieldNameFromWords(label, body, nextNumberName(body)), default: amount.value, currency: amount.currency });
      setNumberFieldOpen(true);
      return;
    }
    setFieldSeed({ name: fieldNameFromWords(label, body, nextTextName(body)), default: sample, currency: null });
    setTextFieldOpen(true);
  }

  /** Opens the window that changes `item`, from the Fill from a pasted link list. */
  function openItemWindow(item: BodyItem) {
    setItemEdit(item);
    if (item.kind === 'text') setTextFieldOpen(true);
    else if (item.kind === 'number') setNumberFieldOpen(true);
    else if (item.kind === 'date' || item.kind === 'time') setDateFieldOpen(true);
    else if (item.kind === 'menu') setMenuFieldOpen(true);
  }

  // The rule the caret sits in, when the builder can edit it. A condition typed
  // by hand in another shape is left to the body.
  const ruleAtCaret = useMemo(() => {
    const entry = findRuleAt(form.content, caret);
    return entry && entry.rule ? entry : null;
  }, [form.content, caret]);

  // Every condition in the body, listed in plain words under the toggle.
  const bodyRules = useMemo(() => rulesInBody(form.content), [form.content]);

  function openRuleBuilder(entry: RuleInBody | null) {
    if (contentRef.current) setCaret(contentRef.current.selectionStart);
    setRuleEdit(entry);
    setRuleOpen(true);
  }

  function openMenuBuilder() {
    const item = menuAtCaret
      ? bodyItems(form.content).find((i) => i.kind === 'menu' && i.start === menuAtCaret.start)
      : undefined;
    setItemEdit(item && item.cfg ? item : null);
    setMenuFieldOpen(true);
  }

  // A window closing ends whatever it was changing, so the next opening
  // starts on a new element.
  function windowOpenChange(set: (open: boolean) => void) {
    return (next: boolean) => {
      set(next);
      if (!next) setItemEdit(null);
    };
  }

  /** Swaps the body for `next`, changing only the stretch that differs, and offers Undo. */
  function commitBody(next: string, note: string) {
    const source = contentRef.current ? contentRef.current.value : form.content;
    const span = changedSpan(source, next);
    if (span.start === span.end && span.text === '') return;
    replaceRange(span.start, span.end, span.text);
    setLastSave({
      note,
      start: span.start,
      length: span.text.length,
      text: source.slice(span.start, span.end),
      after: next,
    });
  }

  function undoLastSave() {
    if (lastSave && form.content === lastSave.after) {
      replaceRange(lastSave.start, lastSave.start + lastSave.length, lastSave.text);
    }
    setLastSave(null);
  }

  /**
   * Puts a changed element back where it sits now. Removing another one while
   * the window was open can move it, so it is found again by its text; gone
   * altogether, the change goes in as a new element. A renamed field takes the
   * formulas and rules that read it along to the new name.
   */
  function saveItem(target: BodyItem, token: string) {
    const source = contentRef.current ? contentRef.current.value : form.content;
    const here =
      source.slice(target.start, target.end) === target.raw
        ? target
        : bodyItems(source)
            .filter((i) => i.raw === target.raw)
            .sort((a, b) => Math.abs(a.start - target.start) - Math.abs(b.start - target.start))[0];
    if (!here) {
      insertAtCursor(token);
      return;
    }
    let next = source.slice(0, here.start) + token + source.slice(here.end);
    const renamed = tokenName(token);
    if (here.name !== '' && renamed !== '' && renamed !== here.name) {
      next = renameInBody(next, here.name, renamed, here.start, here.start + token.length);
    }
    commitBody(next, `Saved ${renamed || itemTitle(here)}.`);
  }

  /** A formula window's Save: the changed formula goes back, with Undo under the body. */
  function saveFormula(start: number, end: number, text: string) {
    commitBody(form.content.slice(0, start) + text + form.content.slice(end), 'Saved the formula.');
  }

  /** What every builder window's Insert or Save does. */
  function submitItem(token: string) {
    if (itemEdit) saveItem(itemEdit, token);
    else insertAtCursor(token);
  }

  /** How many other parts read the element being changed, for the rename note. */
  const editReaders = itemEdit ? readersOf(form.content, itemEdit.name, itemEdit.start, itemEdit.end) : 0;

  /** The list a window shows above its form: its own kind of element. */
  function itemList(kinds: readonly BodyItemKind[], noun: { one: string; many: string }) {
    return (
      <ItemListSection
        body={form.content}
        onReplace={replaceRange}
        kinds={kinds}
        noun={noun}
        onEdit={setItemEdit}
        editing={itemEdit}
      />
    );
  }

  const handleOpenChange = useCallback(
    (next: boolean) => {
      if (next) {
        if (mode === 'create') openNew();
      } else {
        if (mode === 'edit') closeEdit();
        else closeNew();
      }
    },
    [mode, openNew, closeEdit, closeNew],
  );

  function updateField<K extends keyof SnippetFormValues>(
    key: K,
    value: SnippetFormValues[K],
  ) {
    setForm((prev) => ({ ...prev, [key]: value }));
    if (errors[key]) setErrors((prev) => ({ ...prev, [key]: undefined }));
  }

  /**
   * Typing a name fills the trigger in, the way ACF fills Field Name from Field
   * Label — but only until the user takes the trigger over, and only on a new
   * snippet. An existing trigger is muscle memory and the grouping key for
   * language variants; renaming it because someone fixed a typo in the title
   * would silently break both.
   *
   * Clearing the trigger hands it back to the name, so there is a way out that
   * isn't "reopen the dialog".
   */
  function handleNameChange(value: string) {
    const syncing =
      mode === 'create' &&
      (form.trigger === '' || form.trigger === autoTriggerRef.current);
    const derived = syncing ? deriveTriggerFromName(value) : null;
    if (derived !== null) autoTriggerRef.current = derived;

    setForm((prev) => ({
      ...prev,
      name: value,
      ...(derived !== null ? { trigger: derived } : {}),
    }));
    if (errors.name) setErrors((prev) => ({ ...prev, name: undefined }));
    if (derived !== null && errors.trigger) {
      setErrors((prev) => ({ ...prev, trigger: undefined }));
    }
  }

  // Typing in the textarea writes to BOTH the active language slot and the
  // `content` mirror so the rest of the form (validation, submit) stays
  // consistent without re-reading bodies[language] everywhere.
  function updateBody(value: string) {
    setForm((prev) => ({
      ...prev,
      content: value,
      bodies: setBodySlot(prev.bodies, prev.language, value),
    }));
    if (errors.content) setErrors((prev) => ({ ...prev, content: undefined }));
    // Typing disarms Clear: one left armed from before the edit would otherwise
    // wipe text the user has just written on a single click.
    if (confirmClear) setConfirmClear(false);
    // Same reasoning for Translate, which also overwrites the slot.
    if (confirmTranslate) setConfirmTranslate(false);
    if (translateError) setTranslateError(null);
  }

  // Switching language: snapshot the current textarea into the OLD language's
  // slot, then load the NEW language's slot into the textarea. Untouched
  // languages keep whatever they had — no silent overwrites.
  function changeLanguage(nextLang: SnippetFormValues['language']) {
    setForm((prev) => {
      if (prev.language === nextLang) return prev;
      // setBodySlot, not a spread: a slot the user emptied must leave the map
      // rather than travel with it as '' and come back as a blank translation.
      const snapshot = setBodySlot(prev.bodies, prev.language, prev.content);
      return {
        ...prev,
        language: nextLang,
        bodies: snapshot,
        content: snapshot[nextLang] ?? '',
      };
    });
    if (errors.language) setErrors((prev) => ({ ...prev, language: undefined }));
    if (errors.content) setErrors((prev) => ({ ...prev, content: undefined }));
    setConfirmClear(false);
    setConfirmTranslate(false);
    setTranslateError(null);
  }

  // A language button. Older snippets keep each language in its own row, and a
  // language another row supplies is edited there: text typed here instead would
  // never be the text a trigger inserts. Opening that row replaces this form, so
  // unsaved changes are saved first.
  function pickLanguage(nextLang: SnippetFormValues['language']) {
    if (nextLang === form.language) return;
    const holder = otherRows.get(nextLang);
    if (holder === undefined) {
      changeLanguage(nextLang);
      return;
    }
    if (formFingerprint(form, labelIds) !== seededFormRef.current) {
      setSubmitError(`Save your changes first, then open ${LANG_CONFIG[nextLang].label}.`);
      return;
    }
    openEdit(holder.id, nextLang);
  }

  /**
   * Wipe the language currently on screen. The slot is deleted from `bodies`,
   * not blanked, so the save writes a row that never carried the translation
   * and every reader (extension, mobile, Notion push) sees one fewer language.
   * Other languages are untouched, and nothing is written until Save.
   */
  function clearActiveLanguage() {
    setForm((prev) => ({
      ...prev,
      content: '',
      bodies: clearBodySlot(prev.bodies, prev.language),
    }));
    setErrors((prev) => ({ ...prev, content: undefined }));
    setLiveLanguageError(null);
    setConfirmClear(false);
    setConfirmTranslate(false);
    setTranslateError(null);
    contentRef.current?.focus();
  }

  /**
   * Fill the language on screen by translating the English body (TRANSLATE-001).
   *
   * English is the source, always: it is the language the product treats as
   * primary, and translating a translation compounds whatever the first pass
   * got wrong. So the button reads from `bodies.EN` rather than from whatever
   * happens to be in the textarea.
   *
   * Placeholders are protected server-side — the model never sees a
   * Fibonax token, and a reply that altered one is refused before it
   * reaches this function. That is why the result can be written straight into
   * the slot with no further checking here.
   *
   * Nothing is saved. The translation lands in the textarea as a draft the user
   * reads, edits and then saves, exactly as if they had typed it.
   */
  async function translateFromEnglish() {
    if (!translateAvailable) return;
    const target = form.language;
    if (target === 'EN' || target === 'MULTI') return;

    const source = (form.bodies.EN ?? '').trim();
    if (source.length === 0) return;

    // Overwriting existing text takes two clicks, the same as Clear. The first
    // click only arms it.
    if (form.content.length > 0 && !confirmTranslate) {
      setConfirmTranslate(true);
      return;
    }

    setTranslating(true);
    setTranslateError(null);
    setConfirmTranslate(false);
    try {
      const translated = await translateApi.translateBody(source, target as TranslateTarget);
      updateBody(translated);
      contentRef.current?.focus();
    } catch (err) {
      setTranslateError(err instanceof Error ? err.message : 'Translation failed. Try again.');
    } finally {
      setTranslating(false);
    }
  }

  // A new draft replaces what the form holds: the person asked for it, and
  // nothing has been saved yet.
  function applyDraft(result: DraftResult, text: string) {
    if (result.kind !== 'snippet') return;
    const fields = snippetDraftFields(result.draft, {
      folders,
      labels,
      takenTriggers: snippets.map((s) => s.triggers[0] ?? ''),
    });
    setForm((prev) => ({
      ...prev,
      name: sanitizeName(fields.name),
      trigger: fields.trigger,
      content: fields.content,
      bodies: { [fields.language]: fields.content },
      language: fields.language,
      folder_id: fields.folderId ?? prev.folder_id,
    }));
    // The trigger follows the name until the person types their own.
    autoTriggerRef.current = fields.trigger;
    setLabelIds(fields.labelIds);
    setErrors({});
    setAiDrafted(true);
    setDraftNotice({
      mode: 'new',
      changes: '',
      text,
      similar: findSimilar(
        { title: result.draft.title, text: result.draft.body, token: result.draft.trigger },
        snippetCandidates(snippets),
      ),
    });
  }

  function openExisting(id: string) {
    closeNew();
    openEdit(id);
  }

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setSubmitError(null);

    const parsed = snippetFormSchema.safeParse(form);
    if (!parsed.success) {
      const next: FieldErrors = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path[0] as keyof SnippetFormValues | undefined;
        if (key && !next[key]) next[key] = issue.message;
      }
      setErrors(next);
      return;
    }

    // Guard the language flag before the body reaches a reader. Returns null
    // for a MULTI snippet, which is a deliberate mix and has no single correct
    // language — see snippetMismatch.
    const mismatch = snippetMismatch(
      parsed.data.language,
      parsed.data.bodies,
      parsed.data.content,
    );
    if (mismatch !== null) {
      // Bring the offending slot on screen. Saving writes every language at
      // once, so the fault can sit in a variant the user isn't looking at, and
      // an error about text they cannot see is not an error they can fix.
      if (mismatch.slot !== form.language) changeLanguage(mismatch.slot);
      setErrors({ content: mismatch.message });
      return;
    }

    // A save that edits one language and leaves the others as they were pauses
    // once, so old text in the other languages is a choice and not an oversight.
    if (mode === 'edit' && behind.length > 0 && !syncArmed) {
      setSyncArmed(true);
      return;
    }

    setSaving(true);
    // The snippet this save belongs to. The person can open another one while
    // it is on its way (the search window, a click that closed the editor); the
    // answer then closes or reports on this one only, never the one now open.
    const savedId = mode === 'edit' && editingSnippet ? editingSnippet.id : null;
    const stillOpen = () => useUiStore.getState().editSnippetId === savedId;
    try {
      if (savedId !== null) {
        // Every explicit "Save changes" creates a revision entry so the full
        // history is preserved. editSnippet is no longer called from the dialog.
        // No note is passed: the version list already names the editor, the
        // time and the diff. Restore still writes its own note (see
        // snippetStore.restoreRevision).
        await editSnippetWithRevision(savedId, parsed.data);
        await setSnippetLabels(savedId, labelIds);
        if (stillOpen()) closeEdit();
      } else {
        const created = await addSnippet(
          parsed.data,
          aiDrafted ? { reviewStatus: 'ai_generated' } : undefined,
        );
        // Only after the row exists — the link table has an FK to snippets.
        await setSnippetLabels(created.id, labelIds);
        closeNew();
      }
    } catch (err) {
      // Moved on to another snippet: the page's own banner reports it, since
      // this form now holds a different snippet.
      if (savedId === null || stillOpen()) {
        setSubmitError(err instanceof Error ? err.message : 'Save failed');
      }
    } finally {
      setSaving(false);
    }
  }

  async function onDelete() {
    if (!editingSnippet) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setSaving(true);
    setSubmitError(null);
    try {
      await removeSnippet(editingSnippet.id);
      closeEdit();
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Delete failed');
      setConfirmDelete(false);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <Button variant="primary">
          <Plus className="h-4 w-4" />
          New snippet
        </Button>
      </DialogTrigger>

      {/*
        Override the component defaults: p-6 → p-0, gap-4 → gap-0, grid → flex
        flex-col, and max-w-lg via the inline maxWidth below.

        Height is FIXED (not max-) so the flex column always fills it and the
        body textarea absorbs the slack. The left rail scrolls when it has to:
        with several groups open it overflows even a full-height dialog.

        Opening the preview grows the dialog by 321px while the preview panel
        itself takes only 261px (it matches the 260px insert rail), so the 60px
        difference falls to the editor: opening the preview costs the body
        textarea nothing and the two rails frame it evenly.
        Both widths stay under 94vw; on a screen too narrow to hold the third
        panel the center panel gives up the difference, which is what the
        toggle is for — and the choice is remembered per device.
      */}
      <DialogContent
        className="p-0 gap-0 flex flex-col overflow-hidden h-[min(94vh,1020px)]"
        // Width = the panels actually on screen: the 260px insert rail, the
        // editor, and 321px more when the preview is open (see above: the
        // preview itself is 261px of that). An inline value rather than two
        // Tailwind classes: it is one sum, and it beats the component's own
        // max-w default without a cn() override.
        style={{ maxWidth: `min(94vw, ${839 + (previewOpen ? 321 : 0)}px)` }}
      >

        {/* ── Dialog header ── */}
        {/* Title and description share one line — the description is a short
            aside, and stacking it cost a full row of dialog height. */}
        <DialogHeader className="shrink-0 flex-row items-baseline gap-3 px-6 pt-4 pb-3 pr-14 border-b border-line">
          <DialogTitle className="shrink-0">
            {mode === 'edit' ? 'Edit snippet' : 'Create snippet'}
          </DialogTitle>
          <DialogDescription className="min-w-0 truncate">
            {mode === 'edit'
              ? 'Changes sync across every device.'
              : 'Give the snippet a name, a trigger, and a body. It will sync immediately.'}
          </DialogDescription>

          {/* About — behind an icon rather than a block in the rail, which
              returns that space to the controls used on every edit. */}
          {mode === 'edit' && editingSnippet && (
            <AssetAboutButton
              noun="snippet"
              assetId={editingSnippet.id}
              createdBy={editingSnippet.user_id}
              updatedBy={editingSnippet.updated_by}
              updatedAt={editingSnippet.updated_at}
            />
          )}
          {mode === 'create' && (
            <DraftFromTextButton
              kind="snippet"
              noun="snippet"
              folders={folders.map((f) => f.name)}
              labels={labels.map((l) => l.name)}
              disabled={saving}
              onDrafted={applyDraft}
            />
          )}
          {mode === 'edit' && editingSnippet && (
            <ReviewStatusMenu
              noun="snippet"
              status={editingSnippet.review_status}
              reviewedBy={editingSnippet.reviewed_by}
              reviewedAt={editingSnippet.reviewed_at}
              approver={isApprover(editingSnippet.organization_id, editingSnippet.user_id)}
              onChange={(next) => setReviewStatus(editingSnippet.id, next)}
            />
          )}

          {/* Preview toggle. Sits before the dialog's own close button, which
              the header's pr-14 already reserves room for. */}
          <button
            type="button"
            onClick={() => setPreviewOpen(!previewWanted)}
            aria-pressed={previewOpen}
            disabled={!previewFits}
            title={previewFits ? undefined : 'The window is too narrow for the preview panel'}
            className="ml-auto self-center shrink-0 inline-flex h-8 items-center gap-1.5 rounded-[10px] border border-line bg-card px-2.5 text-xs font-medium text-ink-muted transition-colors hover:border-primary/30 hover:text-primary"
          >
            {previewOpen ? (
              <PanelRightClose className="h-3.5 w-3.5" aria-hidden />
            ) : (
              <PanelRightOpen className="h-3.5 w-3.5" aria-hidden />
            )}
            Preview
          </button>
        </DialogHeader>

        {/* ── Two-panel body ── */}
        {/*
          The <form> wraps both panels. The footer Submit button links to it via
          form="snippet-form" (HTML5 form association).
        */}
        <form
          id="snippet-form"
          onSubmit={onSubmit}
          noValidate
          className="flex flex-1 overflow-hidden min-h-0"
        >
          {/* ── LEFT PANEL: insert chips ── */}
          {/* The three groups sit here rather than under the body. At 260px
              they stack in one column, and the editor keeps the vertical space
              they used to take from it. Nothing else lives in this rail — it is
              the insert vocabulary and only that. It still shows its scrollbar:
              with several groups open it can genuinely overflow, and hidden
              chrome would leave a group silently out of reach. */}
          <ToggleGroup className="w-[260px] shrink-0 overflow-y-auto flex flex-col bg-bg">

            {/* Fields */}
            <div className="p-4 border-b border-line">
              <div className="flex items-center gap-1.5">
                <p className={SIDEBAR_LABEL}>Fields</p>
                <Tooltip
                  label={FIELDS_HINT}
                  placement="right"
                  className="flex items-center text-ink-subtle hover:text-ink transition-colors"
                >
                  <Info className="h-3 w-3" aria-hidden />
                </Tooltip>
              </div>

              <Toggle
                label="Date/Time"
                className="mb-2.5 mt-2.5"
                footer={
                  <div className="flex flex-col gap-2">
                    {/* Two rows, each a format and the button that inserts it.
                        The format sits beside the button rather than behind a
                        second dialog: there is one decision to make here, and it
                        is worth seeing before the token lands in the body.

                        The row wraps rather than squeezing. What a format option
                        says is its sample — "Month / Day / Year · 09/04/2026" —
                        and the two numeric orders are indistinguishable until you
                        read one, so a select narrow enough to clip it is worse
                        than a button on its own line. 260px of rail wraps; the
                        wider surface keeps both on one line. */}
                    <div className="flex flex-wrap items-end gap-1.5">
                      <div className="min-w-[180px] flex-1">
                        <label htmlFor="sb-date-format" className={FIELD_LABEL}>
                          Date format
                        </label>
                        <select
                          id="sb-date-format"
                          value={dateFormat}
                          disabled={saving}
                          onChange={(e) => setDateFormat(e.target.value as DateFormat)}
                          className={cn(SELECT_CLASS, 'h-8 px-1.5 text-[11px]')}
                        >
                          {/* Written out is sampled in the snippet's language:
                              the one format whose words follow it. */}
                          {dateFormatOptions(form.language).map((o) => (
                            <option key={o.value} value={o.value}>
                              {o.label} · {o.sample}
                            </option>
                          ))}
                        </select>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant="primary"
                        disabled={saving}
                        onClick={() => insertDateField('date')}
                      >
                        <Plus className="mr-1 h-3 w-3" />
                        Date
                      </Button>
                    </div>

                    <div className="flex flex-wrap items-end gap-1.5">
                      <div className="min-w-[180px] flex-1">
                        <label htmlFor="sb-time-format" className={FIELD_LABEL}>
                          Time format
                        </label>
                        <select
                          id="sb-time-format"
                          value={timeFormat}
                          disabled={saving}
                          onChange={(e) => setTimeFormat(e.target.value as TimeFormat)}
                          className={cn(SELECT_CLASS, 'h-8 px-1.5 text-[11px]')}
                        >
                          {TIME_FORMAT_OPTIONS.map((o) => (
                            <option key={o.value} value={o.value}>
                              {o.label} · {o.sample}
                            </option>
                          ))}
                        </select>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant="primary"
                        disabled={saving}
                        onClick={() => insertDateField('time')}
                      >
                        <Plus className="mr-1 h-3 w-3" />
                        Time
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="primary"
                        disabled={saving}
                        onClick={() => setAutoDateOpen(true)}
                      >
                        <CalendarClock className="mr-1 h-3 w-3" />
                        Automatic
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="primary"
                        disabled={saving}
                        onClick={() => setDateRangeOpen(true)}
                      >
                        <CalendarRange className="mr-1 h-3 w-3" />
                        Range
                      </Button>
                    </div>

                    {/* What the next Date button will write. The author sees the
                        token before it is in the body, the same promise the
                        number and menu builders make in their own dialogs. */}
                    <p className="font-mono text-[10px] leading-tight text-ink-subtle break-all">
                      {dateTokenPreview}
                    </p>
                  </div>
                }
              >
                <p className="text-[11px] text-ink-subtle leading-tight">
                  A date fills as a calendar and a time as a clock, then prints in the
                  format you pick here. Formatting is what the reader sees and nothing
                  more: a formula and{' '}
                  <code className="font-mono text-primary/80">{'{datetimediff}'}</code>{' '}
                  still read the value the picker set. For a range, insert Date twice —
                  the second one arrives as{' '}
                  <code className="font-mono text-primary/80">DATE_2</code>.
                </p>
                <dl className="mt-2 flex flex-col gap-1.5">
                  {DATE_TIME_FIELDS.map((f) => (
                    <div key={f.label}>
                      <dt className="font-mono text-[10px] text-ink">{f.label}</dt>
                      <dd className="text-[11px] text-ink-subtle leading-tight">{f.hint}</dd>
                    </div>
                  ))}
                </dl>
                {/* Dates and times are inserted straight from here, so they are
                    changed and removed from here too. */}
                <div className="mt-2.5">
                  <ItemListSection
                    body={form.content}
                    onReplace={replaceRange}
                    kinds={DATE_KINDS}
                    noun={DATE_NOUN}
                    onEdit={(item) => {
                      setItemEdit(item);
                      setDateFieldOpen(true);
                    }}
                  />
                </div>
              </Toggle>

              <Toggle
                label="Text"
                className="mb-2.5"
                footer={
                  <Button
                    type="button"
                    size="sm"
                    variant="primary"
                    disabled={saving}
                    onClick={() => setTextFieldOpen(true)}
                  >
                    <Plus className="mr-1 h-3 w-3" />
                    Name and insert
                  </Button>
                }
              >
                <p className="text-[11px] text-ink-subtle leading-tight">
                  One line someone types in when the snippet expands. Unlike a date, a
                  text field is nothing without a name: an unnamed{' '}
                  <code className="font-mono text-primary/80">{'{formtext:}'}</code> is
                  dropped when the snippet runs, which is why the button below asks for
                  the name first instead of pasting a bare token.
                </p>
                <dl className="mt-2 flex flex-col gap-1.5">
                  <div>
                    <dt className="font-mono text-[10px] text-ink">Name</dt>
                    <dd className="text-[11px] text-ink-subtle leading-tight">
                      What the field is called in the fill form. Arrives prefilled with the
                      next free TEXT_n, so you can accept it or type your own.
                    </dd>
                  </div>
                  <div>
                    <dt className="font-mono text-[10px] text-ink">Default</dt>
                    <dd className="text-[11px] text-ink-subtle leading-tight">
                      Optional. Prefills the box, so the common answer is already there and
                      only the exception needs typing.
                    </dd>
                  </div>
                  <div>
                    <dt className="font-mono text-[10px] text-ink">Long text</dt>
                    <dd className="text-[11px] text-ink-subtle leading-tight">
                      Optional. A taller box for several lines, like a note or an address.
                    </dd>
                  </div>
                  <div>
                    <dt className="font-mono text-[10px] text-ink">Person name</dt>
                    <dd className="text-[11px] text-ink-subtle leading-tight">
                      Optional. A name typed in lowercase gets its capitals when the snippet
                      expands, following the snippet&apos;s language.
                    </dd>
                  </div>
                  <div>
                    <dt className="font-mono text-[10px] text-ink">From a link</dt>
                    <dd className="text-[11px] text-ink-subtle leading-tight">
                      Optional. Takes the text after a label on a web page pasted in the fill
                      form. To add up a count from the page, use a Number field.
                    </dd>
                  </div>
                </dl>
              </Toggle>

              {/* Number is its own field type, not a setting inside Text. The
                  two share a token spelling underneath because the engine reads
                  a fixed nine-character prefix and could not take a new one
                  without 24 call sites moving together — an engine constraint,
                  and not something an author should ever have to think about. */}
              <Toggle
                label="Number"
                className="mb-2.5"
                footer={
                  <Button
                    type="button"
                    size="sm"
                    variant="primary"
                    disabled={saving}
                    onClick={() => setNumberFieldOpen(true)}
                  >
                    <Plus className="mr-1 h-3 w-3" />
                    Name and insert
                  </Button>
                }
              >
                <p className="text-[11px] text-ink-subtle leading-tight">
                  A quantity — a price, a count, a duration. Unlike a text field it is
                  guaranteed to be a number by the time a formula reads it, so{' '}
                  <code className="font-mono text-primary/80">{'{=TOTAL * 2}'}</code>{' '}
                  either works or says why. Typed as{' '}
                  <code className="font-mono text-primary/80">1.200,50</code> or{' '}
                  <code className="font-mono text-primary/80">1,200.50</code>, it reads the
                  same either way.
                </p>
                <dl className="mt-2 flex flex-col gap-1.5">
                  {NUMBER_FIELDS.map((f) => (
                    <div key={f.label}>
                      <dt className="font-mono text-[10px] text-ink">{f.label}</dt>
                      <dd className="text-[11px] text-ink-subtle leading-tight">{f.hint}</dd>
                    </div>
                  ))}
                </dl>
              </Toggle>

              {/* The builder opens a dialog instead of pasting a literal: the
                  options have to exist before the token means anything. With the
                  caret inside a menu the same button edits it, so changing the
                  choices never means retyping raw token text. */}
              <Toggle
                label="Choice"
                className="mb-2.5"
                footer={
                  <Button
                    type="button"
                    size="sm"
                    variant="primary"
                    disabled={saving}
                    onClick={openMenuBuilder}
                  >
                    {menuAtCaret ? (
                      <Pencil className="mr-1 h-3 w-3" />
                    ) : (
                      <Plus className="mr-1 h-3 w-3" />
                    )}
                    {menuAtCaret ? 'Edit this menu' : 'Build the menu'}
                  </Button>
                }
              >
                <p className="text-[11px] text-ink-subtle leading-tight">
                  A list of options, picked when the snippet expands. Every option is
                  listed in the fill form rather than hidden behind a dropdown, so the
                  choice is visible without opening anything.
                </p>
                <dl className="mt-2 flex flex-col gap-1.5">
                  {MENU_FIELDS.map((f) => (
                    <div key={f.label}>
                      <dt className="font-mono text-[10px] text-ink">{f.label}</dt>
                      <dd className="text-[11px] text-ink-subtle leading-tight">{f.hint}</dd>
                    </div>
                  ))}
                </dl>
              </Toggle>

              {/* What the account already knows: filled in for whoever uses the
                  snippet, so a signature signs for every member of the team. */}
              <Toggle
                label="Your details"
                className="mb-2.5"
                footer={
                  <div className="flex flex-wrap gap-1.5">
                    {MY_DETAIL_WORDS.map((d) => (
                      <Button
                        key={d.word}
                        type="button"
                        size="sm"
                        variant="primary"
                        disabled={saving}
                        onClick={() => insertAtCursor(myToken(d.word))}
                      >
                        <Plus className="mr-1 h-3 w-3" />
                        {d.label}
                      </Button>
                    ))}
                  </div>
                }
              >
                <p className="text-[11px] text-ink-subtle leading-tight">
                  Filled in from the account of whoever uses the snippet. Nothing to type: a
                  signature signs for every person in your team.
                </p>
                <dl className="mt-2 flex flex-col gap-1.5" translate="no">
                  {MY_DETAIL_WORDS.map((d) => (
                    <div key={d.word}>
                      <dt className="font-mono text-[10px] text-ink">{d.label}</dt>
                      <dd className="text-[11px] text-ink-subtle leading-tight">
                        {myDetailsNow[d.key] || 'Not set yet: it prints nothing.'}
                      </dd>
                    </div>
                  ))}
                </dl>
                <div className="mt-2.5">
                  <ItemListSection
                    body={form.content}
                    onReplace={replaceRange}
                    kinds={MINE_KINDS}
                    noun={MINE_NOUN}
                  />
                </div>
              </Toggle>

            </div>

            {/* Actions */}
            <div className="p-4 border-b border-line">
              <div className="flex items-center gap-1.5">
                <p className={SIDEBAR_LABEL}>Actions</p>
                <Tooltip
                  label={ACTIONS_HINT}
                  placement="right"
                  className="flex items-center text-ink-subtle hover:text-ink transition-colors"
                >
                  <Info className="h-3 w-3" aria-hidden />
                </Tooltip>
              </div>
              {/* Like Choice, this one opens a builder rather than pasting a
                  literal: a button that sets nothing is not a shorter version
                  of a button, it is an inert one. */}
              <Toggle
                label="Button"
                className="mb-2.5 mt-2.5"
                footer={
                  <Button
                    type="button"
                    size="sm"
                    variant="primary"
                    disabled={saving}
                    onClick={() => setActionButtonOpen(true)}
                  >
                    <Plus className="mr-1 h-3 w-3" />
                    Build the button
                  </Button>
                }
              >
                <p className="text-[11px] text-ink-subtle leading-tight">
                  Something the person filling the form clicks, never something the reader
                  sees. It sets fields to values you decide, so a discount or a revised
                  total lands in one click instead of being worked out by hand. The button
                  itself drops out of the message when the snippet is sent.
                </p>
                <dl className="mt-2 flex flex-col gap-1.5">
                  {BUTTON_FIELDS.map((f) => (
                    <div key={f.label}>
                      <dt className="font-mono text-[10px] text-ink">{f.label}</dt>
                      <dd className="text-[11px] text-ink-subtle leading-tight">{f.hint}</dd>
                    </div>
                  ))}
                </dl>
              </Toggle>

              <Toggle
                label="Fill from a pasted link"
                className="mb-2.5"
                footer={
                  <div className="flex flex-col gap-2.5">
                    <div>
                      <label htmlFor="sb-page-words" className={FIELD_LABEL}>
                        1. Word before the value on the page
                      </label>
                      <Input
                        id="sb-page-words"
                        value={pageWords}
                        disabled={saving}
                        onChange={(e) => changePageWords(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key !== 'Enter') return;
                          // Never the snippet form's own submit: the rail sits inside it.
                          e.preventDefault();
                          addPageField();
                        }}
                        placeholder="e.g. Customer"
                        autoComplete="off"
                        spellCheck={false}
                        aria-describedby="sb-page-words-hint"
                        aria-invalid={pageLinkError}
                        className={cn(
                          'h-8 rounded-[10px] px-2 text-[11px]',
                          pageLinkError && 'border-danger focus:border-danger focus:ring-danger/20',
                        )}
                      />
                      {pageLinkError ? (
                        <p role="alert" className="mt-1 text-[11px] leading-tight text-danger">
                          Type the word on the page first.
                        </p>
                      ) : (
                        <p id="sb-page-words-hint" className="mt-1 text-[11px] leading-tight text-ink-subtle">
                          Capitals and accents don&apos;t matter. Another spelling goes after a |,
                          like Start date|Starts.
                        </p>
                      )}
                    </div>
                    <div>
                      <span className={FIELD_LABEL}>2. Add it as</span>
                      <Segmented
                        options={PAGE_KIND_OPTIONS}
                        value={pageKind}
                        onChange={setPageKind}
                        ariaLabel="Kind of field"
                        disabled={saving}
                        className="w-full [&>button]:h-8 [&>button]:flex-1 [&>button]:px-1.5 [&>button]:text-[11px]"
                      />
                    </div>
                    <Button type="button" size="sm" variant="primary" disabled={saving} onClick={addPageField}>
                      <Plus className="mr-1 h-3 w-3" />
                      Add field
                    </Button>
                  </div>
                }
              >
                <p className="text-[11px] text-ink-subtle leading-tight">
                  A field added here fills itself from a web page whose link is pasted in the
                  fill form. The person filling it checks the answer before inserting.
                </p>
                <p className="mt-2 rounded-[8px] border border-primary/25 bg-primary-light px-2 py-1.5 text-[11px] leading-tight text-ink">
                  Page says <span className="font-mono">Customer: Anna Ruiz</span> → type{' '}
                  <span className="font-mono">Customer</span>
                </p>
                <p className="mt-2 text-[11px] text-ink-subtle leading-tight">
                  A field already in the snippet: open it in its window and tick Fill from a
                  pasted link there.
                </p>
                {/* The fields that read a page, whichever window made them, so
                    what is set up can be seen, changed and taken out from here. */}
                <div className="mt-2.5">
                  <ItemListSection
                    body={form.content}
                    onReplace={replaceRange}
                    kinds={PAGE_KINDS}
                    noun={PAGE_NOUN}
                    only={readsPage}
                    detail={pageDetail}
                    onEdit={openItemWindow}
                  />
                </div>
              </Toggle>

              {/* Where the caret lands once the text is in a field on a page.
                  One per snippet, and nothing to set: it is placed, or taken
                  out. */}
              <Toggle
                label="Cursor position"
                className="mb-2.5"
                footer={
                  <Button
                    type="button"
                    size="sm"
                    variant="primary"
                    disabled={saving || hasCursorMark}
                    title={hasCursorMark ? 'This snippet already has a cursor position. Remove it to place it somewhere else.' : undefined}
                    onClick={() => insertAtCursor(CURSOR_TOKEN)}
                  >
                    <Plus className="mr-1 h-3 w-3" />
                    Insert cursor position
                  </Button>
                }
              >
                <p className="text-[11px] text-ink-subtle leading-tight">
                  Where the cursor waits after the snippet goes in, so you can keep typing
                  in the right spot. Click in the text where you want it, then insert.
                </p>
                <p className="mt-2 rounded-[8px] border border-primary/25 bg-primary-light px-2 py-1.5 text-[11px] leading-snug text-ink">
                  Hello, then an empty line, then your sign-off: the cursor waits on the
                  empty line.
                </p>
                <p className="mt-2 text-[11px] text-ink-subtle leading-tight">
                  Works when the snippet is inserted on a web page. The popup and the phone
                  copy the text, so the cursor stays where you paste it. One per snippet.
                </p>
                <div className="mt-2.5">
                  <ItemListSection
                    body={form.content}
                    onReplace={replaceRange}
                    kinds={CURSOR_KINDS}
                    noun={CURSOR_NOUN}
                  />
                </div>
              </Toggle>

              {/* Another snippet's whole text, put in where it stands each
                  time this one is used: a signature or an address written
                  once. Changed in its row, like a greeting. */}
              <Toggle
                label="Snippet inside"
                className="mb-2.5"
                footer={
                  <div className="flex flex-wrap items-end gap-1.5">
                    <div className="min-w-[180px] flex-1">
                      <label htmlFor="sb-import-pick" className={FIELD_LABEL}>
                        Snippet to put in
                      </label>
                      <select
                        id="sb-import-pick"
                        value={importPick}
                        disabled={saving || importChoices.length === 0}
                        onChange={(e) => setImportPick(e.target.value)}
                        className={cn(SELECT_CLASS, 'h-8 px-1.5 text-[11px]')}
                        translate="no"
                      >
                        <option value="">
                          {importChoices.length === 0 ? 'No other snippets yet' : 'Choose a snippet'}
                        </option>
                        {importChoices.map((c) => (
                          <option key={c.id} value={c.shortcut}>
                            {c.name} · {c.shortcut}
                          </option>
                        ))}
                      </select>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="primary"
                      disabled={saving || importPick === ''}
                      onClick={() => {
                        insertAtCursor(buildImportToken(importPick));
                        setImportPick('');
                      }}
                    >
                      <Plus className="mr-1 h-3 w-3" />
                      Insert snippet
                    </Button>
                  </div>
                }
              >
                <p className="text-[11px] text-ink-subtle leading-tight">
                  Puts another snippet&apos;s text inside this one, so a sign-off or an
                  address is written once and used everywhere. Change it there and every
                  snippet that holds it changes too.
                </p>
                <p className="mt-2 text-[11px] text-ink-subtle leading-tight">
                  If it has fields, they join this snippet&apos;s form. Snippets can go up
                  to 5 inside each other, and never inside themselves.
                </p>
                <div className="mt-2.5">
                  <ItemListSection
                    body={form.content}
                    onReplace={replaceRange}
                    kinds={IMPORT_KINDS}
                    noun={IMPORT_NOUN}
                    detail={importDetail}
                  />
                </div>
              </Toggle>
            </div>

            {/* Math */}
            <div className="p-4 border-b border-line">
              <div className="flex items-center gap-1.5">
                <p className={SIDEBAR_LABEL}>Math</p>
                <Tooltip
                  label={MATH_HINT}
                  placement="right"
                  className="flex items-center text-ink-subtle hover:text-ink transition-colors"
                >
                  <Info className="h-3 w-3" aria-hidden />
                </Tooltip>
              </div>
              {/* Each formula, Condition and Greeting read as the field toggles
                  above them read: what the token is, what it may contain, then
                  the button that writes it. Each replaces a chip that carried its
                  whole explanation in a hover title, which no one hovers before
                  clicking, and these needed the explanation most, since a
                  condition and a formula are the only tokens that can silently
                  print nothing. */}
              {MATH_FORMULAS.map((formula, i) => (
                <Toggle
                  key={formula.label}
                  label={formula.label}
                  className={cn('mb-2.5', i === 0 && 'mt-2.5')}
                  footer={
                    <div className="flex flex-col items-start gap-2">
                      {formula.actions.map((action) => (
                        <Button
                          key={action.window}
                          type="button"
                          size="sm"
                          variant="primary"
                          disabled={saving}
                          onClick={() => openFormulaWindow(action.window)}
                        >
                          <Plus className="mr-1 h-3 w-3" />
                          {action.label}
                        </Button>
                      ))}
                    </div>
                  }
                >
                  <p className="text-[11px] text-ink-subtle leading-tight">{formula.description}</p>
                  <dl className="mt-2 flex flex-col gap-1.5">
                    {formula.fields.map((f) => (
                      <div key={f.label}>
                        <dt className="font-mono text-[10px] text-ink">{f.label}</dt>
                        <dd className="text-[11px] text-ink-subtle leading-tight">{f.hint}</dd>
                      </div>
                    ))}
                  </dl>
                </Toggle>
              ))}
            </div>

            {/* Logic */}
            <div className="p-4 border-b border-line">
              <div className="flex items-center gap-1.5">
                <p className={SIDEBAR_LABEL}>Logic</p>
                <Tooltip
                  label={LOGIC_HINT}
                  placement="right"
                  className="flex items-center text-ink-subtle hover:text-ink transition-colors"
                >
                  <Info className="h-3 w-3" aria-hidden />
                </Tooltip>
              </div>
              {/* Like Choice, the button edits the rule the cursor sits in.
                  The rules already in the body are listed under the example,
                  as the same sentence the window uses, so the logic of a
                  snippet reads without opening anything. */}
              <Toggle
                label="Show or hide"
                className="mb-2.5 mt-2.5"
                footer={
                  <Button
                    type="button"
                    size="sm"
                    variant="primary"
                    disabled={saving}
                    onClick={() => openRuleBuilder(ruleAtCaret)}
                  >
                    {ruleAtCaret ? (
                      <Pencil className="mr-1 h-3 w-3" />
                    ) : (
                      <Plus className="mr-1 h-3 w-3" />
                    )}
                    {ruleAtCaret ? 'Edit this rule' : 'Build a rule'}
                  </Button>
                }
              >
                <p className="text-[11px] text-ink-subtle leading-tight">
                  Print a piece of text only when an answer calls for it.
                </p>
                <div className="mt-2 rounded-[8px] border border-primary/25 bg-primary-light px-2 py-1.5">
                  <RuleSummary parts={RULE_EXAMPLE} className="text-[11px]" />
                </div>
                {bodyRules.length > 0 && (
                  <div className="mt-2.5 border-t border-line pt-2">
                    <p className="font-mono text-[10px] text-ink">In this snippet</p>
                    <ul className="mt-1 flex flex-col gap-1">
                      {bodyRules.map((entry) =>
                        entry.rule ? (
                          <li key={entry.start}>
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => openRuleBuilder(entry)}
                              className="w-full rounded-[6px] px-1 py-0.5 text-left transition-colors hover:bg-bg-alt focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:opacity-50"
                            >
                              <RuleSummary parts={summarizeEntry(entry)} className="text-[11px]" />
                            </button>
                          </li>
                        ) : (
                          <li key={entry.start} className="px-1 py-0.5">
                            <RuleSummary parts={summarizeEntry(entry)} className="text-[11px]" />
                          </li>
                        ),
                      )}
                    </ul>
                  </div>
                )}
              </Toggle>

              <Toggle
                label="Condition"
                className="mb-2.5"
                footer={
                  <Button
                    type="button"
                    size="sm"
                    variant="primary"
                    disabled={saving}
                    onClick={() => insertAtCursor(CONDITION_TOKEN)}
                  >
                    <Plus className="mr-1 h-3 w-3" />
                    Insert condition
                  </Button>
                }
              >
                <p className="text-[11px] text-ink-subtle leading-tight">
                  Prints a piece of text only when something is true, and nothing at all
                  when it is not.{' '}
                  <code className="font-mono text-primary/80">{'{if:TOTAL > 100}text{endif}'}</code>{' '}
                  keeps that text while the total is over 100 and drops it when it is not,
                  so one snippet covers both cases instead of two. Type your text between
                  the two halves of what the button inserts.
                </p>
                <dl className="mt-2 flex flex-col gap-1.5">
                  {CONDITION_FIELDS.map((f) => (
                    <div key={f.label}>
                      <dt className="font-mono text-[10px] text-ink">{f.label}</dt>
                      <dd className="text-[11px] text-ink-subtle leading-tight">{f.hint}</dd>
                    </div>
                  ))}
                </dl>
                <div className="mt-2.5">
                  <ConditionList body={form.content} onReplace={replaceRange} onEditRule={openRuleBuilder} />
                </div>
              </Toggle>

              <Toggle
                label="Greeting"
                className="mb-2.5"
                footer={
                  <Button
                    type="button"
                    size="sm"
                    variant="primary"
                    disabled={saving}
                    onClick={() => insertAtCursor(GREETING_TOKEN)}
                  >
                    <Plus className="mr-1 h-3 w-3" />
                    Insert greeting
                  </Button>
                }
              >
                <p className="text-[11px] text-ink-subtle leading-tight">
                  Good morning, Good afternoon, Good evening or Good night, picked from the
                  clock at the moment the snippet expands. There is nothing to fill in and
                  nothing to remember to change: the line is right whenever it is sent.
                </p>
                <dl className="mt-2 flex flex-col gap-1.5">
                  {GREETING_FIELDS.map((f) => (
                    <div key={f.label}>
                      <dt className="font-mono text-[10px] text-ink">{f.label}</dt>
                      <dd className="text-[11px] text-ink-subtle leading-tight">{f.hint}</dd>
                    </div>
                  ))}
                </dl>
                <div className="mt-2.5">
                  <ItemListSection
                    body={form.content}
                    onReplace={replaceRange}
                    kinds={GREETING_KINDS}
                    noun={GREETING_NOUN}
                  />
                </div>
              </Toggle>

              {/* The wishes of the season, from one calendar for every
                  snippet. Edit on a line opens that calendar: the line itself
                  has nothing to change. */}
              <Toggle
                label="Seasonal line"
                className="mb-2.5"
                footer={
                  <Button
                    type="button"
                    size="sm"
                    variant="primary"
                    disabled={saving}
                    onClick={() => insertAtCursor(SEASONAL_TOKEN)}
                  >
                    <Plus className="mr-1 h-3 w-3" />
                    Insert seasonal line
                  </Button>
                }
              >
                <p className="text-[11px] text-ink-subtle leading-tight">
                  Your wishes for the time of year. They print while their occasion is in
                  season and stay out the rest of the year. Give the line a row of its own,
                  where the wishes should go.
                </p>
                <p className="mt-2 rounded-[8px] border border-primary/25 bg-primary-light px-2 py-1.5 text-[11px] leading-snug text-ink">
                  In December: Merry Christmas. In July: nothing, and no empty line.
                </p>
                <button
                  type="button"
                  onClick={openOccasions}
                  className="mt-2 rounded-[6px] text-[11px] font-semibold text-primary hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
                >
                  Your occasions
                </button>
                <div className="mt-2.5">
                  <ItemListSection
                    body={form.content}
                    onReplace={replaceRange}
                    kinds={SEASONAL_KINDS}
                    noun={SEASONAL_NOUN}
                    onEdit={openOccasions}
                  />
                </div>
              </Toggle>
            </div>

            {/* Pictures — Pro, locked until the plan exists (lib/proFeatures).
                Pictures already in the body are listed either way, and can
                always be taken out. */}
            <div className="flex-1 p-4">
              <div className="flex items-center gap-1.5">
                <p className={SIDEBAR_LABEL}>Pictures</p>
                <Tooltip
                  label={PICTURES_HINT}
                  placement="right"
                  className="flex items-center text-ink-subtle hover:text-ink transition-colors"
                >
                  <Info className="h-3 w-3" aria-hidden />
                </Tooltip>
              </div>
              <Toggle
                label="Picture"
                className="mb-2.5 mt-2.5"
                footer={
                  picturesAvailable ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="primary"
                      disabled={saving}
                      onClick={() => {
                        setItemEdit(null);
                        setPictureOpen(true);
                      }}
                    >
                      <Plus className="mr-1 h-3 w-3" />
                      Add picture
                    </Button>
                  ) : (
                    <ProSoon>
                      <button
                        type="button"
                        aria-disabled="true"
                        onClick={(event) => event.preventDefault()}
                        className={cn(
                          'inline-flex h-8 items-center gap-1.5 rounded-[10px] border border-line bg-card px-3 text-xs font-medium text-ink-muted',
                          PRO_SOON_CONTROL,
                        )}
                      >
                        <Plus className="h-3 w-3" aria-hidden />
                        Add picture
                        <ProSoonLock />
                      </button>
                    </ProSoon>
                  )
                }
              >
                <p className="text-[11px] text-ink-subtle leading-tight">
                  A logo, a map or a photo, sent with the text. It shows in emails; chats and
                  plain text boxes get the text only.
                </p>
                <p className="mt-2 rounded-[8px] border border-primary/25 bg-primary-light px-2 py-1.5 text-[11px] leading-tight text-ink">
                  Your logo above the signature
                </p>
                <div className="mt-2.5">
                  <ItemListSection
                    body={form.content}
                    onReplace={replaceRange}
                    kinds={PICTURE_KINDS}
                    noun={PICTURE_NOUN}
                    onEdit={
                      picturesAvailable
                        ? (item) => {
                            setItemEdit(item);
                            setPictureOpen(true);
                          }
                        : undefined
                    }
                  />
                </div>
              </Toggle>
            </div>
          </ToggleGroup>

          {/* ── PANEL DIVIDER ── */}
          <div className="w-px bg-line shrink-0" />

          {/* ── CENTER PANEL: main editor ── */}
          <div className="flex-1 overflow-y-auto no-scrollbar p-6 flex flex-col gap-3 min-w-0">

            {draftNotice && (
              <DraftNotice
                notice={draftNotice}
                kind="snippet"
                onOpen={openExisting}
                onDismiss={() => setDraftNotice(null)}
              />
            )}

            {/* Name + Trigger + Folder — one row. None of the three needs the
                full panel width, and pairing them keeps the editor's vertical
                budget inside the dialog on a 1280×800 screen. */}
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label htmlFor="snippet-name" className={FIELD_LABEL}>Name</label>
                <Input
                  id="snippet-name"
                  value={form.name}
                  onChange={(e) => handleNameChange(nameFromEvent(e))}
                  onCompositionEnd={(e) => handleNameChange(nameFromEvent(e))}
                  placeholder="QUOTE ENGLISH"
                  autoCapitalize="characters"
                  autoFocus
                  disabled={saving}
                  className={errors.name ? 'border-danger focus:border-danger focus:ring-danger/20' : ''}
                />
                {errors.name && <FieldError message={errors.name} />}
              </div>
              <div>
                <label htmlFor="snippet-trigger" className={FIELD_LABEL}>Trigger</label>
                {/*
                  Input group: a leading affix box shows the configured prefix
                  (e.g. "::") so the full shortcut reads as prefix + token. The
                  border and focus ring live on the wrapper so the affix and the
                  input read as one control. The stored value stays a bare token.
                */}
                <div
                  className={cn(
                    'flex h-10 items-stretch overflow-hidden rounded-[12px] border border-line bg-card',
                    'focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/20',
                    errors.trigger && 'border-danger focus-within:border-danger focus-within:ring-danger/20',
                    saving && 'opacity-50',
                  )}
                >
                  <span
                    aria-hidden
                    title={`Your snippet prefix is "${snippetPrefix}". Full shortcut: ${snippetPrefix}${form.trigger || 'quoteEN'}`}
                    className="flex select-none items-center border-r border-line bg-bg-alt px-3 font-mono text-sm font-semibold text-ink-muted"
                  >
                    {snippetPrefix}
                  </span>
                  <input
                    id="snippet-trigger"
                    value={form.trigger}
                    onChange={(e) => updateField('trigger', sanitizeTriggerInput(e.target.value))}
                    placeholder="quoteEN"
                    spellCheck={false}
                    autoCapitalize="off"
                    autoCorrect="off"
                    disabled={saving}
                    className="min-w-0 flex-1 bg-transparent px-3 text-sm text-ink placeholder:text-ink-subtle focus:outline-none disabled:cursor-not-allowed"
                  />
                </div>
                {errors.trigger && <FieldError message={errors.trigger} />}
              </div>
              <div>
                <label htmlFor="snippet-folder" className={FIELD_LABEL}>Folder</label>
                <select
                  id="snippet-folder"
                  value={form.folder_id ?? ''}
                  onChange={(e) =>
                    updateField('folder_id', e.target.value === '' ? null : e.target.value)
                  }
                  disabled={saving}
                  className={SELECT_CLASS}
                >
                  <option value="">No folder</option>
                  {folders.map((f) => (
                    <option key={f.id} value={f.id} translate="no">
                      {f.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Usage description: a note on when to use this snippet. One row
                while it is off, and the same component the prompt editor uses. */}
            <UsageDescriptionField
              noun="snippet"
              value={form.usage_description}
              onChange={(next) => updateField('usage_description', next)}
              disabled={saving}
              labelClassName={FIELD_LABEL}
            />
            {errors.usage_description && <FieldError message={errors.usage_description} />}

            {/* Labels + Alternative queries share one row. Neither needs the
                full panel width, and pairing them hands the body the vertical
                space the second row used to cost it. */}
            <div className="grid grid-cols-2 gap-3">
              {/* Labels — the shared snippet/prompt vocabulary (LABELS-001) */}
              <div>
                <label htmlFor="snippet-labels" className={FIELD_LABEL}>
                  Labels{' '}
                  <span className="font-normal text-ink-subtle">(shared with prompts)</span>
                </label>
                <div>
                  <LabelPicker
                    id="snippet-labels"
                    value={labelIds}
                    onChange={setLabelIds}
                    disabled={saving}
                  />
                  <LabelSuggestions
                    draft={{
                      name: form.name,
                      body: form.content,
                      folderName: folders.find((f) => f.id === form.folder_id)?.name ?? null,
                      language: form.language,
                    }}
                    value={labelIds}
                    onChange={setLabelIds}
                    disabled={saving}
                  />
                </div>
              </div>

              {/* Alternative Queries */}
              <div>
                <label className={FIELD_LABEL}>
                  Alternative queries{' '}
                  <span className="font-normal text-ink-subtle">(synonyms)</span>
                  {mode === 'edit' && (
                    <Tooltip
                      label={VARIANT_HINT}
                      placement="top"
                      className="ml-1.5 inline-flex items-center gap-1 align-middle font-normal text-ink-subtle hover:text-ink transition-colors"
                    >
                      <Info className="h-3 w-3" aria-hidden />
                      per variant
                    </Tooltip>
                  )}
                </label>

                {/* Added tags */}
                {form.alternative_queries.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 mb-1.5">
                    {form.alternative_queries.map((q, idx) => {
                      const hasConflict = conflictingQueries.has(q);
                      return (
                        <span
                          key={idx}
                          title={hasConflict ? `"${q}" is already a primary trigger on another snippet` : undefined}
                          className={cn(
                            'inline-flex items-center gap-1 h-7 rounded-[6px] border px-2 text-xs font-medium',
                            hasConflict
                              ? 'border-warning/60 bg-warning/10 text-warning'
                              : 'border-primary-bdr bg-primary-bg text-primary',
                          )}
                        >
                          {hasConflict && <AlertCircle className="h-3 w-3 shrink-0" />}
                          {q}
                          <button
                            type="button"
                            disabled={saving}
                            aria-label={`Remove "${q}"`}
                            onClick={() =>
                              updateField(
                                'alternative_queries',
                                form.alternative_queries.filter((_, i) => i !== idx),
                              )
                            }
                            className={cn(
                              'transition-colors disabled:opacity-50',
                              hasConflict ? 'text-warning/60 hover:text-warning' : 'text-primary/60 hover:text-primary',
                            )}
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </span>
                      );
                    })}
                  </div>
                )}

                {/* Conflict warning banner */}
                {conflictingQueries.size > 0 && (
                  <div className="flex items-start gap-1.5 rounded-[8px] border border-warning/40 bg-warning/8 px-2.5 py-2 text-xs text-warning mb-1.5">
                    <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-px" />
                    <span>
                      {conflictingQueries.size === 1
                        ? `"${[...conflictingQueries][0]}" matches another snippet's primary trigger — expansion may be ambiguous.`
                        : `${conflictingQueries.size} tags conflict with existing primary triggers — expansion may be ambiguous.`}
                    </span>
                  </div>
                )}

                {/* Text input */}
                <Input
                  id="snippet-alt-queries"
                  value={altQueryDraft}
                  onChange={(e) => setAltQueryDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ',') {
                      e.preventDefault();
                      const tag = altQueryDraft.trim().toLowerCase().replace(/,/g, '');
                      if (tag && !form.alternative_queries.includes(tag)) {
                        updateField('alternative_queries', [...form.alternative_queries, tag]);
                      }
                      setAltQueryDraft('');
                    } else if (e.key === 'Backspace' && altQueryDraft === '' && form.alternative_queries.length > 0) {
                      updateField(
                        'alternative_queries',
                        form.alternative_queries.slice(0, -1),
                      );
                    }
                  }}
                  placeholder={form.alternative_queries.length === 0 ? 'Type a keyword and press Enter or comma' : 'Add another keyword…'}
                  disabled={saving}
                />

                {/* Auto-suggestions */}
                {suggestedQueries.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                    <span className="text-[10px] font-medium text-ink-subtle shrink-0">Suggested:</span>
                    {suggestedQueries.map((s) => (
                      <button
                        key={s}
                        type="button"
                        translate="no"
                        disabled={saving}
                        onClick={() => {
                          if (!form.alternative_queries.includes(s)) {
                            updateField('alternative_queries', [...form.alternative_queries, s]);
                          }
                        }}
                        className="inline-flex h-6 items-center rounded-[6px] border border-line bg-bg-alt px-2 text-[11px] text-ink-muted transition-colors hover:border-primary/40 hover:bg-primary-bg hover:text-primary disabled:opacity-50"
                      >
                        + {s}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Body — the panel's flexible element: it absorbs whatever height
                the fixed-size dialog has to spare, and shrinks (never below
                min-h) before the panel resorts to scrolling. The wrapper's
                min-h must cover the label/language row + gap + the textarea's
                own floor + the footer row, or the textarea escapes the wrapper.
                Measured need is ~216.5px: header row 28 (the language pills
                set its height) + 6 gap + textarea 160 + 6 gap + footer 16.5.
                Raised 216 -> 224 when the pills moved onto the label row; the
                spare ~7px is deliberate, since those heights come from font
                metrics that differ per platform and a floor tuned to the exact
                number would overflow somewhere else. */}
            <div className="flex flex-col gap-1.5 flex-1 min-h-[224px]">
              {/* Label and language pills share the row: the language a body is
                  written in belongs next to that body, not in a far panel, and
                  putting them side by side costs no extra height. */}
              <div className="flex items-center justify-between gap-3">
                <label htmlFor="snippet-content" className={cn(FIELD_LABEL, 'mb-0')}>
                  Body
                </label>
                <div className="flex items-center gap-1.5">
                  {LANG_PICKER.map((lang) => {
                    const cfg = LANG_CONFIG[lang];
                    const isActive = form.language === lang;
                    // Dot shown next to the label when this language already has
                    // body text saved (and it isn't the one currently being
                    // edited), so it's visible at a glance which slots are filled.
                    const hasContent =
                      (form.bodies[lang] ?? '').length > 0 ||
                      otherRows.has(lang);
                    // A language the save would leave behind wears an amber dot in
                    // place of the blue one, and says why when pointed at.
                    const isBehind = lang !== 'MULTI' && behind.includes(lang);
                    const showDot = hasContent && !isActive && !isBehind;
                    const status =
                      mode === 'edit' && lang !== 'MULTI' && hasContent
                        ? languageStatusLabel({
                            language: lang,
                            behind: isBehind,
                            updatedAt: languageTimes[lang],
                          })
                        : undefined;
                    return (
                      <button
                        key={lang}
                        type="button"
                        translate="no"
                        disabled={saving}
                        onClick={() => pickLanguage(lang)}
                        title={status}
                        aria-label={isBehind ? `${cfg.label}, still has the old text` : undefined}
                        style={
                          isActive
                            ? { background: cfg.bg, color: cfg.fg, borderColor: cfg.bdr }
                            : undefined
                        }
                        className={cn(
                          'relative inline-flex h-7 items-center gap-1 rounded-[8px] border px-3 text-xs font-semibold transition-all disabled:opacity-50',
                          isActive
                            ? 'shadow-sm'
                            : 'border-line bg-card text-ink-muted hover:bg-bg-alt hover:text-ink',
                        )}
                      >
                        {/* Multi carries its own hint: the only slot whose
                            meaning isn't given away by its label. */}
                        {lang === 'MULTI' && (
                          <Tooltip
                            label={MULTI_HINT}
                            placement="top"
                            className="inline-flex items-center text-ink-subtle hover:text-ink transition-colors"
                          >
                            <Eye className="h-3.5 w-3.5" aria-hidden />
                          </Tooltip>
                        )}
                        {cfg.label}
                        {showDot && (
                          <span
                            aria-hidden
                            className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-primary"
                          />
                        )}
                        {isBehind && (
                          <span
                            aria-hidden
                            className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-warning-deep ring-1 ring-card"
                          />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
              <FormattedBodyBox
                // A new box for every snippet opened: nothing of the last one
                // (its mode, its open windows, its pressed buttons) carries over.
                key={bodyLoads}
                id="snippet-content"
                ref={contentRef}
                value={form.content}
                html={form.bodies_html?.[form.language] ?? null}
                slot={`${bodyLoads}:${form.language}`}
                onChange={updateBody}
                onLayoutChange={updateLayout}
                onMakeField={makeField}
                // Caret position decides whether the menu chip inserts or edits.
                onCaret={setCaret}
                disabled={saving}
                invalid={!!contentError}
                placeholder={BODY_PLACEHOLDER[form.language]}
              />
              {/* Footer: the error and the count share one line. Stacking them
                  would cost the textarea a second row of height for something
                  that is only ever a few words wide. */}
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  {contentError && <FieldError message={contentError} />}
                  {!contentError && translateError && <FieldError message={translateError} />}
                  {!contentError && !translateError && lastSave && form.content === lastSave.after && (
                    <p className="text-[11px] text-ink-subtle">
                      {lastSave.note}{' '}
                      <button
                        type="button"
                        onClick={undoLastSave}
                        className="font-medium text-primary hover:underline"
                      >
                        Undo
                      </button>
                    </p>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-2.5">
                  {/* Quality: the snippet rating for the language being
                      edited, and the window that says why. */}
                  <SnippetQualityButton
                    name={form.name}
                    body={form.content}
                    language={form.language}
                    others={qualityOthers}
                    disabled={saving}
                  />
                  {/* Translate fills this slot from the English body. Shown only
                      on IT/ES/FR: EN is the source, and MULTI is a deliberate
                      mix with no single target language. Disabled when there is
                      no English to translate — the title says so, since a
                      button that does nothing reads as broken. */}
                  {translateSlot && !translateAvailable && (
                    <ProSoon>
                      <button
                        type="button"
                        aria-disabled="true"
                        onClick={(event) => event.preventDefault()}
                        className={cn(
                          'inline-flex items-center gap-1 rounded-[6px] border border-line bg-card px-2 py-0.5 text-[11px] font-medium text-ink-subtle',
                          PRO_SOON_CONTROL,
                        )}
                      >
                        <Languages className="h-3 w-3" aria-hidden />
                        Translate from EN
                        <ProSoonLock className="h-2.5 w-2.5" />
                      </button>
                    </ProSoon>
                  )}
                  {translateSlot && translateAvailable && (
                    <button
                      type="button"
                      onClick={() => void translateFromEnglish()}
                      disabled={saving || translating || (form.bodies.EN ?? '').trim().length === 0}
                      title={
                        (form.bodies.EN ?? '').trim().length === 0
                          ? 'Write the English body first — it is what gets translated.'
                          : `Translate the English body into ${form.language}. Fields and formulas are kept exactly as they are. Nothing is saved until you press Save.`
                      }
                      className={cn(
                        'inline-flex items-center gap-1 rounded-[6px] border px-2 py-0.5 text-[11px] font-medium transition-colors disabled:pointer-events-none disabled:opacity-40',
                        confirmTranslate
                          ? 'border-primary/40 bg-primary-bg text-primary'
                          : 'border-line bg-card text-ink-subtle hover:border-primary/40 hover:bg-primary-bg hover:text-primary',
                      )}
                    >
                      <Languages className="h-3 w-3" aria-hidden />
                      {translating
                        ? 'Translating…'
                        : confirmTranslate
                          ? 'Click again to replace'
                          : 'Translate from EN'}
                    </button>
                  )}
                  {/* Clear sits left of the count so the count keeps the right
                      edge it has always had. Disabled on an already-empty slot:
                      there is nothing to delete and an armable button that does
                      nothing reads as broken. */}
                  <button
                    type="button"
                    onClick={() => (confirmClear ? clearActiveLanguage() : setConfirmClear(true))}
                    disabled={saving || form.content.length === 0}
                    title={`Delete the ${form.language} body. The snippet is saved without that language, not with an empty one.`}
                    className={cn(
                      'rounded-[6px] border px-2 py-0.5 text-[11px] font-medium transition-colors disabled:pointer-events-none disabled:opacity-40',
                      // Same danger vocabulary as the footer's Delete.
                      confirmClear
                        ? 'border-danger/30 bg-danger/5 text-danger'
                        : 'border-line bg-card text-ink-subtle hover:border-danger/30 hover:bg-danger/5 hover:text-danger',
                    )}
                  >
                    {confirmClear ? 'Click again to clear' : 'Clear'}
                  </button>
                  <span className="text-[11px] tabular-nums text-ink-subtle">
                    {bodyWordCount} {bodyWordCount === 1 ? 'word' : 'words'}
                    <span aria-hidden="true"> · </span>
                    {bodyCharCount} {bodyCharCount === 1 ? 'character' : 'characters'}
                  </span>
                </div>
              </div>
            </div>

            <FormTextDialog
              open={textFieldOpen}
              onOpenChange={(next) => {
                windowOpenChange(setTextFieldOpen)(next);
                if (!next) setFieldSeed(null);
              }}
              suggestedName={nextTextName(form.content)}
              initial={itemEdit?.kind === 'text' ? itemEdit.cfg : null}
              newName={fieldSeed?.name ?? ''}
              newDefault={fieldSeed?.default ?? ''}
              list={itemList(TEXT_KINDS, TEXT_NOUN)}
              readers={editReaders}
              onNew={() => setItemEdit(null)}
              onInsert={submitItem}
            />

            <FormNumberDialog
              open={numberFieldOpen}
              onOpenChange={(next) => {
                windowOpenChange(setNumberFieldOpen)(next);
                if (!next) setFieldSeed(null);
              }}
              suggestedName={nextNumberName(form.content)}
              initial={itemEdit?.kind === 'number' ? itemEdit.cfg : null}
              newName={fieldSeed?.name ?? ''}
              newDefault={fieldSeed?.default ?? ''}
              newCurrency={fieldSeed?.currency ?? null}
              list={itemList(NUMBER_KINDS, NUMBER_NOUN)}
              readers={editReaders}
              onNew={() => setItemEdit(null)}
              onInsert={submitItem}
            />

            <FormMenuDialog
              open={menuFieldOpen}
              onOpenChange={(next) => {
                windowOpenChange(setMenuFieldOpen)(next);
                if (!next) {
                  setMenuLink('');
                  setMenuName('');
                }
              }}
              suggestedName={nextMenuName(form.content)}
              initial={itemEdit?.kind === 'menu' ? itemEdit.cfg : null}
              newLink={menuLink}
              newName={menuName}
              language={form.language}
              list={itemList(MENU_KINDS, MENU_NOUN)}
              readers={editReaders}
              onNew={() => setItemEdit(null)}
              onSubmit={(token) => {
                submitItem(token);
                // The entry's word went to this menu, like any field it adds.
                if (menuLink !== '') setPageWords('');
              }}
            />

            <FormButtonDialog
              open={actionButtonOpen}
              onOpenChange={windowOpenChange(setActionButtonOpen)}
              initial={itemEdit?.kind === 'button' ? itemEdit.cfg : null}
              list={itemList(BUTTON_KINDS, BUTTON_NOUN)}
              onNew={() => setItemEdit(null)}
              onInsert={submitItem}
            />

            {picturesAvailable && (
              <FormPictureDialog
                open={pictureOpen}
                onOpenChange={windowOpenChange(setPictureOpen)}
                initial={itemEdit?.kind === 'picture' ? itemEdit.cfg : null}
                list={itemList(PICTURE_KINDS, PICTURE_NOUN)}
                onNew={() => setItemEdit(null)}
                onInsert={submitItem}
              />
            )}

            <FormDateDialog
              open={dateFieldOpen}
              onOpenChange={windowOpenChange(setDateFieldOpen)}
              initial={itemEdit?.kind === 'date' || itemEdit?.kind === 'time' ? itemEdit.cfg : null}
              lang={form.language === 'MULTI' ? '' : form.language}
              list={itemList(DATE_KINDS, DATE_NOUN)}
              readers={editReaders}
              onSave={submitItem}
            />

            <FormPriceLineDialog
              open={formulaWindow === 'price'}
              onOpenChange={(open) => setFormulaWindow(open ? 'price' : null)}
              body={form.content}
              caret={caret}
              onInsert={insertAtCursor}
              onReplace={replaceRange}
              onSave={saveFormula}
            />

            <FormCalculatorDialog
              open={formulaWindow === 'calculator'}
              onOpenChange={(open) => setFormulaWindow(open ? 'calculator' : null)}
              body={form.content}
              caret={caret}
              onInsert={insertAtCursor}
              onReplace={replaceRange}
              onSave={saveFormula}
            />

            {(['breakEven', 'simple', 'compound', 'annuity', 'geometric', 'amortization'] as const).map((kind) => (
              <FormInterestDialog
                key={kind}
                kind={kind}
                open={formulaWindow === kind}
                onOpenChange={(open) => setFormulaWindow(open ? kind : null)}
                body={form.content}
                caret={caret}
                onInsert={insertAtCursor}
                onReplace={replaceRange}
                onSave={saveFormula}
              />
            ))}

            <FormConditionDialog
              open={ruleOpen}
              onOpenChange={setRuleOpen}
              body={form.content}
              caret={caret}
              initial={ruleEdit}
              onInsert={insertAtCursor}
              onReplace={replaceRange}
              onSave={(start, end, text) =>
                commitBody(form.content.slice(0, start) + text + form.content.slice(end), 'Saved the rule.')
              }
            />

            <FormDateRangeDialog
              open={dateRangeOpen}
              onOpenChange={setDateRangeOpen}
              body={form.content}
              lang={form.language === 'MULTI' ? '' : form.language}
              list={
                <FormulaListSection
                  body={form.content}
                  onReplace={replaceRange}
                  only={isRangeCount}
                  noun={RANGE_NOUN}
                />
              }
              onInsert={insertAtCursor}
            />

            <FormTimeDialog
              open={autoDateOpen}
              onOpenChange={windowOpenChange(setAutoDateOpen)}
              lang={form.language === 'MULTI' ? '' : form.language}
              initial={itemEdit?.kind === 'auto' ? itemEdit.cfg : null}
              list={itemList(AUTO_KINDS, AUTO_NOUN)}
              onNew={() => setItemEdit(null)}
              onInsert={submitItem}
            />

            <OccasionsDialog open={occasionsOpen} onOpenChange={setOccasionsOpen} />

          </div>

          {/* ── PREVIEW PANEL: the body, resolved ── */}
          {/* Sits next to the textarea rather than in a page of its own: the
              whole point is seeing the result of the edit you just made. Reads
              the active language slot, so switching language previews that
              translation. Runs on extension/shared/fill-form.js — the same code
              that expands the snippet in Gmail — so it cannot disagree with
              what the extension produces. */}
          {previewOpen && (
            <>
              <div className="w-px bg-line shrink-0" />
              <SnippetPreview
                // A new preview for every snippet opened, so it never shows the
                // last one's text, answers or size while the new one loads.
                key={bodyLoads}
                body={form.content}
                layout={form.bodies_html?.[form.language] ?? null}
                lang={form.language === 'MULTI' ? '' : form.language}
                checkUnfinished={form.check_unfinished}
                onCheckUnfinishedChange={(on) => updateField('check_unfinished', on)}
                onEditBody={() => contentRef.current?.focus()}
                library={importLibrary}
                self={importSelf}
              />
            </>
          )}

        </form>

        {/* ── Footer ── */}
        <div className="shrink-0 px-6 py-4 border-t border-line bg-card flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            {mode === 'edit' && editingSnippet && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    closeEdit();
                    openHistory(editingSnippet.id);
                  }}
                  disabled={saving}
                  title="View version history"
                  className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-line bg-card px-3 text-sm font-medium text-ink-muted transition-colors hover:bg-primary-light hover:text-primary hover:border-primary/30 disabled:opacity-50 shrink-0"
                >
                  <History className="h-3.5 w-3.5" />
                  History
                </button>
                <button
                  type="button"
                  onClick={onDelete}
                  disabled={saving}
                  className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-danger/30 bg-danger/5 px-3 text-sm font-medium text-danger transition-colors hover:bg-danger/10 disabled:opacity-50 shrink-0"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  {confirmDelete ? 'Click again to confirm' : 'Delete'}
                </button>
              </>
            )}
            {mode === 'edit' && editingSnippet?.organization_id && editingSnippet.folder_id && !submitError && syncText === null && (
              <TeamLastUseLine kind="snippet" ids={[editingSnippet.id, ...siblings.map((s) => s.rowId)]} />
            )}
            {submitError && (
              <div className="flex items-center gap-1.5 text-xs text-danger min-w-0">
                <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{submitError}</span>
              </div>
            )}
            {/* Live, so the old text in another language is seen while the
                edit is made and not only when Save is pressed. Once Save has
                paused on it, the notice says what the next click does. */}
            {!submitError && syncText !== null && (
              <div
                role="status"
                title={syncText}
                className={cn(
                  'flex min-w-0 items-center gap-1.5 rounded-[8px] border bg-warning-bg px-2.5 py-1.5 text-xs text-ink',
                  syncArmed ? 'border-warning-deep/60 font-medium' : 'border-warning-deep/30',
                )}
              >
                <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-warning-deep" aria-hidden />
                <span className="truncate">{syncText}</span>
                {updateTarget !== undefined && (
                  <button
                    type="button"
                    onClick={() => changeLanguage(updateTarget)}
                    disabled={saving}
                    className="shrink-0 font-medium text-primary hover:underline disabled:opacity-50"
                  >
                    Update {languageName(updateTarget)}
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <Button
              type="button"
              variant="ghost"
              onClick={() => handleOpenChange(false)}
              disabled={saving}
            >
              Cancel
            </Button>
            {/* form= links this button to <form id="snippet-form"> above */}
            <Button type="submit" form="snippet-form" variant="primary" disabled={saving}>
              {saving
                ? 'Saving…'
                : mode === 'edit'
                  ? syncArmed
                    ? 'Save anyway'
                    : 'Save changes'
                  : 'Create snippet'}
            </Button>
          </div>
        </div>

      </DialogContent>
    </Dialog>
  );
}

function FieldError({ message }: { message: string }) {
  return <p className="mt-1 text-xs text-danger">{message}</p>;
}

