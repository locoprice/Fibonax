import { useEffect, useMemo, useRef, useState } from 'react';
import { fillFormApi, formulaEngine, loadFillFormEngine } from '@/lib/fillFormEngine';
import { isValidFieldName } from '@/lib/formNumberToken';
import {
  buildInterestToken,
  DEFAULT_DECIMALS,
  hasDuplicateNames,
  insideCondition,
  INTEREST_SPECS,
  interestNames,
  isValidInterest,
  printsMessages,
  type FormulaDecimals,
  type InterestKind,
} from '@/lib/formulaToken';
import {
  BoxNames,
  ExampleBox,
  ExampleResult,
  FormulaDialogFrame,
  HINT,
  InsertsBox,
  listAnd,
  MoreOptions,
  RoundingControl,
  SECTION_LABEL,
} from '@/features/snippets/formulaDialogParts';

const COPY: Record<InterestKind, { description: string; numbers: string }> = {
  simple: {
    description:
      'Numbers filled in when the snippet expands. The working, the interest and the total print on one line.',
    numbers: 'Principal, rate % a year and years. Each one is a box you fill in.',
  },
  compound: {
    description:
      'Numbers filled in when the snippet expands. The working, the final amount and the interest print on one line.',
    numbers:
      'Principal, rate % a year, years, and times a year the interest is added. Times a year starts on 12: 1 is yearly, 4 quarterly, 365 daily.',
  },
  annuity: {
    description:
      'Numbers filled in when the snippet expands. The working and what the payments are worth today print on one line.',
    numbers:
      'Payment, rate % a period and number of periods. Each one is a box you fill in. The payments are equal, each made at the end of its period, and the rate is for one period: for monthly payments, the monthly rate.',
  },
  geometric: {
    description:
      'Numbers filled in when the snippet expands. The working and what payments that grow by the same percentage each period are worth today print on one line.',
    numbers:
      'Payment, rate % a period, number of periods and growth % a period. Each one is a box you fill in. Type percentages as they are: 5 for 5%, 3 for 3%. The first payment is made at the end of the first period, and each one after it is larger by the growth. A growth of 0 gives equal payments, and a negative one shrinks them.',
  },
  amortization: {
    description:
      'Numbers filled in when the snippet expands. A table prints with one line for each payment: the payment, the interest, the part of the loan repaid and what is still owed.',
    numbers:
      'Loan amount, years, rate % a year and how often the payments are made. Payments start on yearly: pick twice a year, quarterly or monthly instead. The payments are equal, and the last one is adjusted by a few cents so that nothing is owed at the end.',
  },
  breakEven: {
    description:
      'Numbers filled in when the snippet expands. The working, the units to sell to cover every cost and the revenue they bring print on one line.',
    numbers:
      'Fixed costs, variable cost per unit and selling price per unit. Each one is a box you fill in. With Rounding on Whole number, the units are rounded up, so the costs are always covered.',
  },
};

// What the window says about numbers that cannot give an answer.
const DEFAULT_BAD_NUMBERS = 'An empty, zero or negative box prints no answer instead of a wrong one.';
const BAD_NUMBERS: Partial<Record<InterestKind, string>> = {
  geometric:
    'An empty box, no periods or a rate of -100% or lower prints a short message in the text instead of a wrong answer. You can reword the messages in the text.',
  amortization:
    'An empty box, a zero or negative number, or a rate of 0 prints a short message saying what to fix.',
  breakEven:
    'An empty box, a negative number, or a selling price that is not higher than the variable cost prints a short message in the text instead of a wrong answer. You can reword the messages in the text.',
};

interface FormInterestDialogProps {
  kind: InterestKind;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The body being edited, so the boxes added never reuse a name it already has. */
  body: string;
  /** Where the answers go: inside an {if:} already, no guard of their own is written. */
  caret: number;
  onInsert: (token: string) => void;
  /** Swaps a range of the body for `text`: '' removes a formula, the old text undoes it. */
  onReplace: (start: number, end: number, text: string) => void;
  /** Puts a formula changed in the step editor back, where the editor offers Undo. */
  onSave?: (start: number, end: number, text: string) => void;
}

/**
 * Simple interest, compound interest, the present value of equal payments or a
 * break-even point, on numbers typed in when the snippet expands. It
 * adds the boxes itself and prints the working with the answers on one line.
 * What it writes comes from `buildInterestToken` in `@/lib/formulaToken`.
 */
export function FormInterestDialog({
  kind,
  open,
  onOpenChange,
  body,
  caret,
  onInsert,
  onReplace,
  onSave,
}: FormInterestDialogProps) {
  const spec = INTEREST_SPECS[kind];
  const [names, setNames] = useState<string[]>([]);
  const [decimals, setDecimals] = useState<FormulaDecimals>(DEFAULT_DECIMALS);
  const [engineReady, setEngineReady] = useState(() => fillFormApi() !== null);

  // The body as of now, for the effect that runs on opening only. A removal from
  // the list changes the body while the window is open, and that must not reset
  // names the author is halfway through.
  const bodyRef = useRef(body);
  useEffect(() => {
    bodyRef.current = body;
  }, [body]);

  // Every opening starts clean, so nothing from a cancelled insert ships later.
  useEffect(() => {
    if (!open) return;
    setNames(interestNames(bodyRef.current, kind));
    setDecimals(DEFAULT_DECIMALS);
  }, [open, kind]);

  // The example needs the shared engine; load it if nothing has yet.
  useEffect(() => {
    if (!open) return;
    if (formulaEngine()) {
      setEngineReady(true);
      return;
    }
    let alive = true;
    loadFillFormEngine()
      .then(() => {
        if (alive) setEngineReady(true);
      })
      .catch(() => {
        // An example that cannot render is not a reason to block the insert: the
        // token is written by pure code that does not need the engine.
      });
    return () => {
      alive = false;
    };
  }, [open]);

  const inCondition = useMemo(() => insideCondition(body.slice(0, caret)), [body, caret]);
  const valid = isValidInterest({ kind, names, decimals, inCondition });
  const token = useMemo(
    () => buildInterestToken({ kind, names, decimals, inCondition }),
    [kind, names, decimals, inCondition],
  );

  // What the line prints for sample numbers, worked out by the real engine.
  const engine = engineReady ? formulaEngine() : null;
  const example = useMemo(() => {
    if (!engine || !valid) return null;
    const vals: Record<string, string> = {};
    names.forEach((n, i) => {
      vals[n] = spec.sample[i] ?? '';
    });
    const filled = spec.roles.map((role, i) => `${role.toLowerCase()} ${spec.sample[i] ?? ''}`);
    return { filled, printed: engine.resolveBody(token, vals) };
  }, [engine, valid, names, spec, token]);

  function handleInsert() {
    if (!valid) return;
    onInsert(token);
    onOpenChange(false);
  }

  const note = valid
    ? ''
    : printsMessages(kind) && inCondition
      ? 'This cannot go inside a show or hide rule. Put it outside.'
      : hasDuplicateNames(names)
      ? 'Two boxes share a name. See More options.'
      : !names.every(isValidFieldName)
        ? 'A box name is not valid. See More options.'
        : 'Check the numbers.';

  return (
    <FormulaDialogFrame
      open={open}
      onOpenChange={onOpenChange}
      title={spec.label}
      description={COPY[kind].description}
      body={body}
      onReplace={onReplace}
      onSave={onSave}
      note={note}
      canInsert={valid}
      onInsert={handleInsert}
    >
      <div>
        <span className={SECTION_LABEL}>Numbers</span>
        <p className="text-sm text-ink">{COPY[kind].numbers}</p>
        <p className={HINT}>
          {BAD_NUMBERS[kind] ?? DEFAULT_BAD_NUMBERS}
        </p>
      </div>

      {example && (
        <ExampleBox>
          With {listAnd(example.filled)} filled in, {kind === 'amortization' ? 'it' : 'the line'} prints{' '}
          <ExampleResult multiline={kind === 'amortization'}>{example.printed}</ExampleResult>
        </ExampleBox>
      )}

      <MoreOptions>
        {kind !== 'amortization' && <RoundingControl value={decimals} onChange={setDecimals} />}
        <BoxNames
          labels={spec.roles}
          names={names}
          onChange={(i, next) => setNames((prev) => prev.map((n, j) => (j === i ? next : n)))}
          onEnter={handleInsert}
          labelWidth="w-24"
        />
      </MoreOptions>

      {valid && <InsertsBox token={token} />}
    </FormulaDialogFrame>
  );
}
