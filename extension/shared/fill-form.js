// fill-form.js — the single source of truth for WHAT a fill form is.
//
// Four surfaces draw a fill form and each builds its own markup:
//
//   extension/content/content.js   the in-page overlay (three entry points)
//   extension/popup/popup.js       the popup detail
//   app/src/features/snippets/     the dashboard editor's live preview
//     SnippetPreview.tsx           (was Sprintbrain.html's composer until v3.5.0)
//   app/public/mobile/index.html   the mobile companion (inlined copy)
//
// They must keep their own markup: different CSS namespaces, different hosts,
// one of them a phone. What they must NOT keep is their own answer to "which
// fields are there, what kind is each, what words sit around it, what does the
// preview say". Every one of those was decided four times and had already
// drifted: the composer showed no surrounding prose and could not render a
// datetime at all, and only the overlay honoured a stored field_cfg or opened a
// date on today.
//
// So this module returns a VIEW MODEL and never a string of HTML. Renderers map
// it onto their own DOM. Adding a surface means writing markup, never
// re-deciding behaviour.
//
// `layout` and `steps` are computed here and ignored by every renderer today.
// They are the seam for a future automatic step mode: turning it on is a change
// to chooseLayout() in this file and nowhere else. It is deliberately not wired
// up: long forms use open, collapsible sections without changing field order.
(function(root) {
  'use strict';

  // The engine is the parser; this module is the decision layer above it.
  // Node (the gates) requires it; every browser surface has already loaded it.
  var FE = null;
  if (typeof module !== 'undefined' && module.exports) {
    FE = require('../formula-engine.js');
  }
  // A surface may supply its own engine as root.SBFillFormEngine. The mobile
  // companion is a single-file app that cannot load extension/formula-engine.js,
  // so it keeps its own parser and adapts it to this interface. Every other
  // surface has the real engine on the page already.
  function engine() {
    return FE || root.SBFillFormEngine || root.SBFormulaEngine || null;
  }

  // The seasonal line's rules (shared/season.js), which every surface loads as
  // SBSeason. Read off the page like the engine does, and for the same reason:
  // a page without it has no seasonal line, and the token then prints nothing.
  // A gate that wants one sets globalThis.SBSeason before it runs.
  function season() {
    return root.SBSeason || null;
  }

  // Fields per form before a step layout would earn its place. Nothing reads
  // this yet: chooseLayout always answers 'flat'. It sits next to the rule it
  // will govern so the future change is one obvious place.
  var STEP_THRESHOLD = 6;

  function trim(s) {
    return String(s === null || s === undefined ? '' : s).replace(/^\s+|\s+$/g, '');
  }

  // A field's kind when its token declared none. Split on non-letters so
  // "TIME_HH:MM" and "DATE_DD/MM/YYYY" still expose TIME / DATE as whole words.
  // This lived only in content.js, so {CHECKIN_DATE} was a date picker in the
  // overlay and a plain text box on the other three surfaces.
  function inferType(key) {
    var toks = String(key).toUpperCase().split(/[^A-Z]+/);
    if (toks.indexOf('DATETIME') >= 0) return 'datetime';
    if (toks.indexOf('DATE') >= 0) return 'date';
    if (toks.indexOf('TIME') >= 0) return 'time';
    return 'text';
  }

  // An empty date/time field opens on now rather than on nothing. Only the
  // overlay did this; the other three opened blank and the operator typed a
  // date that was almost always today.
  function nowDefault(type, now, fmt) {
    if (!fmt) return '';
    if (type === 'date') return fmt(now, 'YYYY-MM-DD');
    if (type === 'time') return fmt(now, 'HH:mm');
    if (type === 'datetime') return fmt(now, 'YYYY-MM-DD') + 'T' + fmt(now, 'HH:mm');
    return '';
  }

  // ── ADJUSTING A DATE WHILE THE FORM IS OPEN ─────────────────────
  // The three decisions the Date/Time builder makes when a snippet is written —
  // which format, which day, what time on it — offered again to the person
  // filling the form in. Same closed lists, same words, same order, so learning
  // the builder is learning this.
  //
  // Two of the three are shortcuts into the picker and nothing more: a day or a
  // clock choice writes a value the operator could have picked by hand. Only
  // the format is a separate answer, because it changes how the value prints
  // rather than what the value is, and it travels to the engine as
  // resolveBody's `fmtOverride`.
  //
  // None of it is written back to the snippet. The author's token is untouched
  // by anyone filling it in, which is what keeps a shared snippet from drifting
  // every time a colleague expands it.

  // How each format reads. The engine owns the lists; these are the words for
  // them, in one place rather than once per surface.
  var FORMAT_LABELS = {
    'DD/MM/YYYY': 'Day / Month / Year',
    'MM/DD/YYYY': 'Month / Day / Year',
    'DD/MM/dddd': 'Day / Month / Weekday',
    'long': 'Written out',
    'HH:mm': '24-hour',
    'hh:mm A': '12-hour (AM/PM)'
  };

  // The first entry of every format list: the value exactly as the picker
  // returned it, which is what a {formdate:} carrying no format= prints.
  var RAW_FORMAT_LABEL = 'As picked';

  // Sentence case, not the raw token. Mirrors NAMED_SHIFT_LABELS in
  // app/src/lib/formTimeToken.ts, which labels the same anchors in the builder.
  var NAMED_DAY_LABELS = {
    'tomorrow': 'Tomorrow',
    'yesterday': 'Yesterday',
    'next monday': 'Next Monday',
    'next tuesday': 'Next Tuesday',
    'next wednesday': 'Next Wednesday',
    'next thursday': 'Next Thursday',
    'next friday': 'Next Friday',
    'next saturday': 'Next Saturday',
    'next sunday': 'Next Sunday',
    'start of month': 'Start of this month',
    'start of next month': 'Start of next month',
    'end of month': 'End of this month',
    'end of next month': 'End of next month'
  };

  // The units a fixed offset counts in. A date picker cannot show an hour or a
  // minute, so a date field is offered only the four that move a whole day; a
  // datetime holds both halves and is offered all six. The builder offers all
  // six because a {time:} token prints whatever format it is given.
  var DAY_UNITS = [
    { value: 'D',  label: 'Days' },
    { value: 'W',  label: 'Weeks' },
    { value: 'Mo', label: 'Months' },
    { value: 'Y',  label: 'Years' }
  ];
  var CLOCK_UNITS = [
    { value: 'H', label: 'Hours' },
    { value: 'M', label: 'Minutes' }
  ];

  // Minutes step in fives, as they do in the builder's clock: nobody anchors a
  // message to 09:07, and sixty entries to scroll past to reach half past is
  // worse than the granularity is worth.
  var MINUTE_STEP = 5;

  // The three ways a day is chosen, in the builder's order and its words.
  var DAY_MODES = [
    { value: 'none',  label: 'Today' },
    { value: 'fixed', label: 'Count forward' },
    { value: 'named', label: 'A named day' }
  ];

  function pad2(n) {
    var s = String(n);
    return s.length < 2 ? '0' + s : s;
  }

  // A datetime picker value is 'YYYY-MM-DDTHH:mm'. Either half may be missing
  // while the operator is part way through typing one, so both readers answer
  // '' rather than guessing at the other half.
  function dateHalf(v) {
    var s = trim(v), t = s.indexOf('T');
    return t === -1 ? (/^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '') : s.slice(0, t);
  }

  function clockHalf(v) {
    var s = trim(v), t = s.indexOf('T');
    if (t !== -1) return s.slice(t + 1, t + 6);
    return /^\d{2}:\d{2}$/.test(s) ? s : '';
  }

  // Whether a fixed offset moves the clock rather than the calendar. `Mo` is
  // months and `M` is minutes, so the unit is anchored at both ends — without
  // the '$' a '+3Mo' would read as three hours' worth of nonsense.
  var CLOCK_SHIFT_RE = /^[+-]\d+(H|M)$/i;

  /** The `shift=` value for a fixed offset, or '' when it would be a no-op. */
  function fixedShift(amount, unit, back) {
    var n = parseInt(amount, 10);
    if (!isFinite(n) || n <= 0) return '';
    return (back ? '-' : '+') + n + String(unit || 'D');
  }

  // A date and a time each carry a format from their own list. A datetime
  // prints both halves, so its list is every pairing of the two with a space
  // between - the engine's own rule in _dateFormatOk, so what the Adjust panel
  // offers is exactly what a token can hold. Building it here rather than
  // hardcoding six strings keeps it right when either list changes.
  function formatList(E, type) {
    if (type === 'date') return (E.DATE_FORMATS || []).slice();
    if (type === 'time') return (E.TIME_FORMATS || []).slice();
    if (type === 'datetime') {
      var dates = E.DATE_FORMATS || [], times = E.TIME_FORMATS || [], out = [];
      for (var i = 0; i < dates.length; i++) {
        for (var j = 0; j < times.length; j++) out.push(dates[i] + ' ' + times[j]);
      }
      return out;
    }
    return [];
  }

  function formatOk(E, type, fmt) {
    var list = formatList(E, type), f = trim(fmt);
    for (var i = 0; i < list.length; i++) if (list[i] === f) return f;
    return '';
  }

  /**
   * The Adjust panel for one field: which formats it may print in, which days
   * it may jump to, and what its clock offers. null for every field that is not
   * a date, so a renderer can ask one question instead of three.
   *
   * Each format carries a live sample of THIS field's own value rather than a
   * fixed specimen date. The two numeric orders are indistinguishable until you
   * see a day past the twelfth, and the value in hand is the one the operator
   * is deciding about. The sample is printed in the snippet's language, so
   * "Written out" shows "viernes 9 de octubre de 2026" on a Spanish snippet.
   */
  function adjustFor(E, type, value, now, lang) {
    if (type !== 'date' && type !== 'time' && type !== 'datetime') return null;
    var fmt = E.sbFormatDate || null;
    var sampleSrc = trim(value) || nowDefault(type, now, fmt);
    var formats = [];
    var list = formatList(E, type);
    if (list.length) {
      formats.push({
        value: '',
        label: RAW_FORMAT_LABEL,
        sample: E.sbFormatDateValue ? E.sbFormatDateValue(sampleSrc, '', lang) : sampleSrc
      });
      for (var i = 0; i < list.length; i++) {
        formats.push({
          value: list[i],
          label: FORMAT_LABELS[list[i]] || list[i],
          sample: E.sbFormatDateValue ? E.sbFormatDateValue(sampleSrc, list[i], lang) : sampleSrc
        });
      }
    }

    var hasDay = type === 'date' || type === 'datetime';
    var hasClock = type === 'time' || type === 'datetime';

    var days = [];
    if (hasDay) {
      var named = E.NAMED_SHIFTS || [];
      for (var d = 0; d < named.length; d++) {
        days.push({ value: named[d], label: NAMED_DAY_LABELS[named[d]] || named[d] });
      }
    }

    var hours = [], minutes = [], hour = '', minute = '';
    if (hasClock) {
      for (var h = 0; h < 24; h++) hours.push(pad2(h));
      for (var m = 0; m < 60; m += MINUTE_STEP) minutes.push(pad2(m));
      var clock = clockHalf(sampleSrc);
      hour = clock.slice(0, 2);
      minute = clock.slice(3, 5);
      // A field opens on the current minute, which is rarely a multiple of
      // five. Adding it to the list rather than snapping to the nearest step
      // means the control shows the time the field actually holds — a clock
      // reading 09:35 beside a field holding 09:37 is a small lie the operator
      // has no reason to expect.
      if (minute && minutes.indexOf(minute) === -1) {
        minutes.push(minute);
        minutes.sort();
      }
      if (hours.indexOf(hour) === -1) hour = '';
    }

    return {
      formats: formats,
      modes: hasDay ? DAY_MODES.slice() : [],
      units: hasDay ? (type === 'datetime' ? DAY_UNITS.concat(CLOCK_UNITS) : DAY_UNITS.slice()) : [],
      days: days,
      hours: hours,
      minutes: minutes,
      // What the clock controls should open on: the time already in the field.
      hour: hour,
      minute: minute
    };
  }

  /**
   * The picker value a day choice lands on.
   *
   * `choice` is { mode: 'none'|'fixed'|'named', amount, unit, back, named }.
   * Renderers draw the three modes; what each one MEANS is decided here, so the
   * phone and the in-page overlay can never disagree about which Monday "Next
   * Monday" is.
   *
   * Counted from `now`, never from what is already in the picker: "count
   * forward 3 days" means three days from today, and counting from the field
   * would compound every time the operator nudged the number.
   *
   * On a datetime the clock half is the operator's and survives the move —
   * unless the offset is itself an hour or a minute, which is a move of the
   * clock and nothing else.
   */
  function dayValue(type, choice, current, now) {
    var E = engine();
    if (!E || !E.sbFormatDate) return '';
    var c = choice || {};
    var base = now || new Date();
    var shift = '';
    if (c.mode === 'named') shift = trim(c.named);
    else if (c.mode === 'fixed') shift = fixedShift(c.amount, c.unit, c.back === true);

    var moved = (shift && E.sbApplyShift) ? E.sbApplyShift(base, shift) : new Date(base.getTime());
    var day = E.sbFormatDate(moved, 'YYYY-MM-DD');
    if (type !== 'datetime') return day;
    var clock = CLOCK_SHIFT_RE.test(shift)
      ? E.sbFormatDate(moved, 'HH:mm')
      : (clockHalf(current) || E.sbFormatDate(base, 'HH:mm'));
    return day + 'T' + clock;
  }

  /**
   * The picker value a clock choice lands on. A date field has no clock, so it
   * answers '' rather than inventing one.
   */
  function clockValue(type, hour, minute, current, now) {
    var E = engine();
    if (!E || !E.sbFormatDate) return '';
    var clock = pad2(parseInt(hour, 10) || 0) + ':' + pad2(parseInt(minute, 10) || 0);
    if (type === 'time') return clock;
    if (type !== 'datetime') return '';
    return (dateHalf(current) || E.sbFormatDate(now || new Date(), 'YYYY-MM-DD')) + 'T' + clock;
  }

  // Ordered field keys: walk order of the text first, which is the order the
  // author wrote them and the order all four surfaces already render, then any
  // {{placeholder}} the walk does not cover.
  function fieldKeys(E, text) {
    var out = (E.extractFields(text) || []).slice();
    var ph = E.parsePlaceholders ? (E.parsePlaceholders(text) || []) : [];
    for (var i = 0; i < ph.length; i++) {
      if (out.indexOf(ph[i]) === -1) out.push(ph[i]);
    }
    return out;
  }

  // Always 'flat' today. The count arrives AFTER hidden fields are dropped, so
  // a conditional form is measured at the size it actually renders: a snippet
  // with ten mostly-hidden fields must not paginate a form showing three.
  function chooseLayout(visibleCount) {
    return 'flat';
  }

  function buildSteps(fields, layout) {
    return layout === 'steps' ? [fields.map(function(f) { return f.key; })] : [];
  }

  // ── THE OTHER CHOICE ────────────────────────────────────────────
  // A menu written with `other=LABEL` offers one more choice after its own,
  // LABEL, and picking it opens a box. What is typed there is the answer: it
  // prints where the menu sits, {NAME} repeats it, and a Show or hide rule
  // compares against it. Nothing about "Other" itself ever reaches the text.

  // The hint inside the Other box, the same on all four surfaces.
  var OTHER_PLACEHOLDER = 'Type your own answer';

  /**
   * What a menu holds, from what is ticked on it. Every surface that reads a
   * menu off its own controls calls this, so a pick and a typed answer combine
   * the same way everywhere.
   *
   * @param {boolean} multiple   whether the menu takes several picks
   * @param {string[]} picks     the menu's own options that are ticked
   * @param {?string} other      the Other box's text when Other is ticked,
   *                             null or undefined when it is not
   * @returns {string} a single pick, or several joined with ", " as always
   */
  function menuValue(multiple, picks, other) {
    var on = other !== null && other !== undefined;
    var typed = on ? trim(other) : '';
    if (!multiple) return on ? typed : ((picks && picks[0]) || '');
    var out = (picks || []).slice();
    if (typed !== '') out.push(typed);
    return out.join(', ');
  }

  // text    the snippet or prompt body. A string, never a row: prompts keep
  //         theirs in a different column and must be able to use this later
  //         without the module knowing what a snippet is.
  // values  what the operator has entered so far, keyed by field name.
  // opts    { fieldCfg, fieldFmt, lang, now, linked } — fieldCfg is a stored
  //         override that wins over whatever the text declares. fieldFmt is
  //         the format the operator picked in the Adjust panel, keyed the same
  //         way; it lives beside `values` because it is the same kind of
  //         thing, an answer given while the form is open and never saved.
  //         linked marks the fields whose value came from a page (Fill from
  //         link), keyed the same way again: { KEY: true }. A renderer drops a
  //         key the moment the operator edits that field by hand.
  //         other marks the menus whose Other choice is ticked, with what is
  //         typed in its box: { KEY: 'text' }. Only a surface that keeps its
  //         answers apart from its controls needs it, to hold Other ticked
  //         while the box is still empty. Without an entry, a menu value that
  //         is not one of the options is read as Other with that text.
  // User-facing labels and contiguous groups never reorder the author's fields.
  function fieldTitle(field) {
    var title = field.label || field.before || field.key.replace(/_/g, ' ');
    title = trim(title).replace(/^[\s>→\-·]+/, '').replace(/[\s:：\-]+$/, '');
    return title || field.key.replace(/_/g, ' ');
  }

  function sectionsFor(fields) {
    if (fields.length <= STEP_THRESHOLD) return [{ title: 'Fields', keys: fields.map(function(f) { return f.key; }) }];
    var groups = [];
    for (var i = 0; i < fields.length; i += 4) {
      groups.push({ title: 'Fields ' + (i + 1) + '–' + Math.min(i + 4, fields.length),
        keys: fields.slice(i, i + 4).map(function(f) { return f.key; }) });
    }
    return groups;
  }

  // ── PROGRESS ────────────────────────────────────────────────────
  // A long form says how far along it is: a thin line above the fields and
  // "3 of 8 filled in" beside it, on every surface. Counted here, once, so the
  // four cannot disagree about what is left to do. A field counts once it
  // holds an answer the text can use: something in the box and nothing wrong
  // with it (a number that is not one, a closing date before its opening one,
  // an Other choice with an empty box). A field that is not visible is not
  // counted at all.
  //
  // Neither is a box that opens with an answer already in it: a default the
  // author wrote, a date or a time that opens on now. Counting those made a
  // form look mostly done before anyone had typed, and counting them only
  // once changed would leave a form with good defaults unable to finish. So
  // the line is about the boxes that open empty, the ones that need the
  // person: it starts at zero and it can always reach the end.
  //
  // Nothing shows under the threshold, which reads the length of the form:
  // a short form is read at a glance, and a line over three boxes is
  // decoration. Nothing shows either when no box opens empty.
  var PROGRESS_THRESHOLD = 5;

  /**
   * How far along a form is.
   *
   * @param {Array} fields  fillForm(...).fields, after the form is resolved
   * @returns {{ show: boolean, done: number, total: number, percent: number, label: string, filled: boolean[] }}
   *   show    whether the form is long enough to carry the line
   *   label   the words beside it, the same on every surface
   *   filled  one entry per counted field, in form order: the dot on the
   *           line for that field, true once it holds a usable answer
   */
  function progress(fields) {
    var list = Array.isArray(fields) ? fields : [];
    var total = 0, done = 0, shown = 0, filled = [];
    for (var i = 0; i < list.length; i++) {
      var f = list[i];
      if (!f || f.visible === false) continue;
      shown++;
      if (trim(f['default']) !== '') continue;
      total++;
      var ok = trim(f.value) !== '' && !f.error;
      filled.push(ok);
      if (ok) done++;
    }
    var all = total > 0 && done === total;
    return {
      show: shown >= PROGRESS_THRESHOLD && total > 0,
      done: done,
      total: total,
      percent: total ? Math.round(done / total * 100) : 0,
      label: all ? 'All ' + total + ' filled in' : done + ' of ' + total + ' filled in',
      filled: filled
    };
  }

  // Only a whole line containing exclusively unanswered optional fields is
  // omitted. Mixed answered/empty lines and lines carrying rules or formulas
  // stay intact: removing them would discard independent content or logic.
  function isEmptyLine(E, line, values, required) {
    var keys = fieldKeys(E, line);
    if (!keys.length) return false;
    var prose = line.replace(/\{\{[A-Za-z_][A-Za-z0-9_]*\}\}|\{(?:formtext:|formdate:|formmenu:)[^{}]*\}|\{[A-Za-z_][A-Za-z0-9_]*\}/gi, '');
    if (/[{}]/.test(prose)) return false;
    var first = line.indexOf('{'), last = line.lastIndexOf('}');
    var prefix = trim(line.slice(0, first)), suffix = trim(line.slice(last + 1));
    // A labelled row is safe to omit; a paragraph such as "Hello {NAME},
    // here are the instructions" may contain independent information.
    if ((prefix && !/[:：]$/.test(prefix)) || suffix.length > 40 || /[.!?]/.test(suffix)) return false;
    return keys.every(function(k) {
      return Object.prototype.hasOwnProperty.call(values, k) && !required[k] && trim(values[k]) === '';
    });
  }

  function omitEmptyLines(E, src, values, required) {
    var all = src.split('\n');
    var lines = all.filter(function(line) { return !isEmptyLine(E, line, values, required); });
    if (lines.length === all.length) return src;
    return lines.join('\n').replace(/\n[ \t]*\n(?:[ \t]*\n)+/g, '\n\n').replace(/^\n+|\n+$/g, '');
  }

  // Trace the values actually read by active calculations, through saved
  // values as well. Inactive conditional branches do not make optional data
  // mandatory. Each resolution owns its scope; the caller's values never mutate.
  // The tokens that carry more than text to a place that takes formatting.
  var FORMATTED_TOKEN_RE = /\{\s*(?:picture|amortization)\s*:/i;

  /** Whether a body has a formatted copy of its own: a picture, or a table. */
  function hasFormattedToken(body) { return FORMATTED_TOKEN_RE.test(String(body || '')); }

  function resolvedForm(E, src, fields, opts) {
    var values = {}, byKey = Object.create(null), required = Object.create(null), dependencies = Object.create(null);
    fields.forEach(function(f) {
      values[f.key] = trim(f.value) === '' ? '' : f.value;
      byKey[f.key] = f;
    });
    function formula(expr, scope, assignment) {
      var used = {};
      var result = E.evalFormula(expr, new Proxy(scope, {
        get: function(target, key) {
          if (dependencies[key]) Object.keys(dependencies[key]).forEach(function(k) { used[k] = true; });
          else if (byKey[key]) used[key] = true;
          return target[key];
        }
      }));
      if (assignment) dependencies[assignment] = used;
      else Object.keys(used).forEach(function(k) { required[k] = true; });
      // A provisional calculation must not look like a final zero total.
      if (!assignment && Object.keys(used).some(function(k) { return trim(values[k]) === ''; })) return '…';
      return result;
    }
    var resolveOpts = { lang: opts.lang || '', fmtOverride: opts.fmtOverride, formula: formula,
      value: function(key, scope) { return dependencies[key] ? formula(key, scope) : scope[key]; } };
    // What {seasonal} prints, already decided by fillForm ('' when nothing is
    // in season or the line was left out), so the text and the layout carry
    // the same answer as the row the form shows.
    if (typeof opts.seasonal === 'string') resolveOpts.seasonal = opts.seasonal;
    function resolve(body, vals) {
      dependencies = Object.create(null);
      return E.resolveBody(E.interpolateSnippet(body, vals), Object.assign({}, vals), resolveOpts);
    }
    // The finished text for a set of answers: every line resolved, then the
    // labelled lines left empty taken out.
    function finished(vals) {
      var full = resolve(src, vals);
      var clean = omitEmptyLines(E, src, vals, required);
      return clean !== src ? resolve(clean, vals) : full;
    }
    var preview = finished(values);

    // Where {cursor} stands in the finished text, or -1: the text resolved once
    // more with the engine's mark in its place. Decided here so the page reads
    // one answer; a surface that copies text never looks at it. An engine that
    // cannot mark it (the phone's) leaves it at -1.
    var cursor = -1;
    if (E.CURSOR_MARK && E.sbSplitCursor && /\{\s*cursor\s*\}/i.test(src)) {
      resolveOpts.cursorMark = E.CURSOR_MARK;
      var split = E.sbSplitCursor(finished(values));
      delete resolveOpts.cursorMark;
      if (split.text === preview) cursor = split.at;
    }

    // Whether an empty box's answer would reach the text. A box inside a Show
    // or hide section that is closed prints nothing either way, so the
    // unfinished-text check does not call it empty. Answered one at a time with
    // a sample answer; a choice tries its first option, which is what opens
    // the section a choice controls. Each trial starts from the calculations
    // the real answers need, and they are put back after, so a trial never
    // marks a box as needed.
    var needed = Object.keys(required);
    function resetNeeded() {
      Object.keys(required).forEach(function(k) { delete required[k]; });
      needed.forEach(function(k) { required[k] = true; });
    }
    var SAMPLE = { number: '7', date: '2000-01-02', time: '07:07', datetime: '2000-01-02T07:07' };
    fields.forEach(function(f) {
      f.prints = true;
      if (trim(values[f.key]) !== '') return;
      var trial = Object.assign({}, values);
      trial[f.key] = f.type === 'dd' ? (f.options[0] || 'sample') : (SAMPLE[f.type] || 'sample');
      resetNeeded();
      f.prints = finished(trial) !== preview;
    });
    resetNeeded();
    var errors = [];
    fields.forEach(function(f) {
      var value = values[f.key], message = '';
      f.required = !!required[f.key];
      if (f.required && trim(value) === '') message = 'Enter ' + fieldTitle(f) + ' to complete the calculation.';
      else if (trim(value) !== '' && f.type === 'number' && E.sbToNumber(value) === null) message = 'Enter a valid number.';
      else if (value && f.min && value < f.min) message = 'Choose a date on or after ' + fieldTitle(byKey[f.notBefore]) + '.';
      else if (f.otherOn && trim(f.otherText) === '') message = 'Enter your own answer or choose an option.';
      f.error = message;
      if (message) errors.push({ key: f.key, message: message });
    });

    // The formatted layout, filled with the same answers and calculations as
    // the preview, every value escaped. Null without a layout, or when the
    // layout no longer asks for the fields the text does (something saved the
    // text alone): the surface then inserts the preview, never a card with a
    // field missing. Lines left empty stay in a layout; only the text drops them.
    var formatted = null;
    if (opts.formatted && E.sbEscapeHtml) {
      var layoutSrc = layoutSource(opts.formatted);
      if (sameFields(E, src, layoutSrc)) {
        var safe = {};
        Object.keys(values).forEach(function(k) { safe[k] = E.sbEscapeHtml(values[k]); });
        dependencies = Object.create(null);
        formatted = E.resolveBody(E.interpolateSnippet(layoutSrc, safe), Object.assign({}, values),
          Object.assign({}, resolveOpts, { html: true }));
      }
    }

    // A text with pictures or a table (a loan's schedule): the same finished
    // text with each one in its place, as `parts` for a preview to draw and as
    // `formatted` for a surface that can paste or copy formatting. The preview
    // leaves the pictures out and prints a table as lines of text.
    var parts = null;
    if (!opts.formatted && E.sbPictureHtml && FORMATTED_TOKEN_RE.test(src)) {
      var extras = [];
      var hold = function(part) { extras.push(part); return '\uE000' + (extras.length - 1) + '\uE001'; };
      resolveOpts.picture = function(p) { return hold({ picture: p }); };
      resolveOpts.table = function(text, html) { return html === text ? text : hold({ text: text, html: html }); };
      var marked = finished(values);
      delete resolveOpts.picture;
      delete resolveOpts.table;
      if (extras.length) {
        parts = [];
        marked.split(/\uE000(\d+)\uE001/).forEach(function(piece, k) {
          if (k % 2) parts.push(extras[+piece]);
          else if (piece) parts.push({ text: piece });
        });
        formatted = parts.map(function(part, k) {
          if (part.picture) return E.sbPictureHtml(part.picture);
          if (part.html) return part.html;
          // A table ends its own line, so the break after it would print twice.
          var text = k > 0 && parts[k - 1].html ? part.text.replace(/^\r?\n/, '') : part.text;
          return E.sbEscapeHtml(text).replace(/\n/g, '<br>');
        }).join('');
      }
    }
    return { preview: preview, errors: errors, formatted: formatted, parts: parts, cursor: cursor };
  }

  // ── FORMATTED LAYOUT ────────────────────────────────────────────
  // A layout keeps its fields as text, so the HTML around them escaped their
  // `&`, `<` and `>`, and a formatting change may have landed inside one. Each
  // {…} is read back as the token it was written as before it is resolved.
  var LAYOUT_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: ' ' };
  function layoutSource(html) {
    return String(html).replace(/\{[^{}]*\}/g, function(tok) {
      return tok.replace(/<[^>]*>/g, '').replace(/&(amp|lt|gt|quot|#39|nbsp);/g, function(m, name) {
        return LAYOUT_ENTITIES[name];
      });
    });
  }

  // Whether a layout asks for exactly the fields its text asks for.
  function sameFields(E, text, layoutSrc) {
    return fieldKeys(E, text).slice().sort().join('\n') === fieldKeys(E, layoutSrc).slice().sort().join('\n');
  }

  function fillForm(text, values, opts) {
    var E = engine();
    var src = (text === null || text === undefined) ? '' : String(text);
    var vals = values || {};
    var o = opts || {};

    // No engine means the page loaded wrong. Degrade to an empty form rather
    // than throw inside a content script running on somebody else's page.
    if (!E) return { fields: [], buttons: [], preview: src, formatted: null, parts: null, cursor: -1, errors: [], sections: [], progress: progress([]), season: null, layout: 'flat', steps: [] };

    var now = o.now || new Date();
    var fmt = E.sbFormatDate || null;

    // Declared by the text, then any stored config on top. Merged HERE because
    // the overlay learned the hard way that a call site will forget: reached
    // through the picker or the context menu, a {formmenu:} arrived as a bare
    // name and rendered as a plain text box.
    var declared = E.buildFormFieldCfg(src) || {};
    var stored = o.fieldCfg || {};
    var picked = o.fieldFmt || {};
    var linked = o.linked || {};
    var others = o.other || {};
    var keys = fieldKeys(E, src);
    var ctxs = E.fieldContext ? (E.fieldContext(src) || {}) : {};

    // What each date and time field will actually print, on its way to the
    // engine. Every one of them is listed, not only the ones the operator
    // touched, so the preview and the insert read the format off the same
    // answer the form is showing.
    var fmtOverride = {};
    var fields = [];
    for (var i = 0; i < keys.length; i++) {
      var key = keys[i];
      var raw = {};
      var dcl = declared[key] || {};
      var st = stored[key] || {};
      var p;
      for (p in dcl) if (Object.prototype.hasOwnProperty.call(dcl, p)) raw[p] = dcl[p];
      for (p in st) if (Object.prototype.hasOwnProperty.call(st, p)) raw[p] = st[p];

      var type = raw.type || inferType(key);
      var isMenu = type === 'dd';
      var isLong = type === 'text' && raw.long === true;
      var options = (isMenu && raw.opts)
        ? String(raw.opts).split('\n').filter(function(x) { return trim(x) !== ''; })
        : [];
      var def = raw['default'];
      if (def === undefined || def === null || def === '') {
        def = isMenu ? '' : nowDefault(type, now, fmt);
      }
      var ctx = ctxs[key] || { before: '', after: '' };
      var val = Object.prototype.hasOwnProperty.call(vals, key) ? vals[key] : def;
      var multi = raw.multiple === true;
      var picks = (isMenu && E.formMenuPicks) ? E.formMenuPicks(val) : [];

      // A menu with an Other choice. What it holds splits into its own options
      // and the rest, and the rest is what was typed in the Other box. A menu
      // without one is read exactly as it always was.
      var otherLabel = isMenu ? trim(raw.other) : '';
      var otherOn = false, otherText = '';
      if (otherLabel) {
        var own = [], rest = [];
        for (var pk = 0; pk < picks.length; pk++) {
          (options.indexOf(picks[pk]) !== -1 ? own : rest).push(picks[pk]);
        }
        if (Object.prototype.hasOwnProperty.call(others, key)) {
          otherOn = true;
          otherText = String(others[key] === null || others[key] === undefined ? '' : others[key]);
        } else if (rest.length) {
          otherOn = true;
          otherText = multi ? rest.join(', ') : trim(val);
        }
        // A single choice holds one answer: with Other ticked, no option is.
        picks = (otherOn && !multi) ? [] : own;
        val = menuValue(multi, picks, otherOn ? otherText : null);
      }

      // The format this field prints in: the author's, unless the operator
      // picked another in the Adjust panel. '' is a real answer on both sides —
      // print the picker's own value — so the override is read by presence.
      var effFmt = '';
      if (type === 'date' || type === 'time' || type === 'datetime') {
        effFmt = formatOk(E, type, raw.format || '');
        if (Object.prototype.hasOwnProperty.call(picked, key)) {
          var want = trim(picked[key]), ok = formatOk(E, type, want);
          // '' is a real answer: print the picker's own value. A format this
          // kind of field does not have is a caller bug, and honouring it would
          // quietly drop the author's, so it is ignored instead — the same rule
          // the engine applies to fmtOverride.
          if (want === '' || ok) effFmt = ok;
        }
        fmtOverride[key] = effFmt;
      }

      fields.push({
        key: key,
        // Display name from a stored field_cfg. Empty when none is set: it is
        // the renderer that decides how to title an unnamed field, and they do
        // not agree (the overlay prints {KEY}, the phone humanises it).
        label: raw.label || '',
        type: type,
        // How the value prints once it leaves the form. A number carries
        // 'plain', 'currency' or 'percent'; a date or a time carries one of the
        // engine's DATE_FORMATS / TIME_FORMATS (a datetime pairs one of each),
        // or '' for the raw picker value.
        // Always '' for every other kind of field, so a renderer can read it
        // without first asking what type it is holding. Formatting is output
        // only — the value a formula reads stays the raw number, or
        // {=SUBTOTAL * VAT / 100} would start doing arithmetic on "€1,200.50",
        // and datetimediff() would stop reading a date it formatted itself.
        format: type === 'number' ? (raw.format || 'plain') : effFmt,
        // ISO code behind a currency field, so a renderer can show the symbol
        // beside the input without re-parsing the token. '' for every other
        // field, and for a number that is not money.
        currency: type === 'number' && raw.format === 'currency'
          ? (raw.currency || 'EUR') : '',
        // The field this one may not open before, or '' for no ordering. Named
        // notBefore because `after` on a field is already the prose printed
        // after its token, and the two are nothing to do with each other.
        // A renderer emits `min` now and re-reads it whenever that field
        // changes, because the limit follows what the operator just picked.
        notBefore: (type === 'date' || type === 'datetime') ? (raw.after || '') : '',
        // The earliest this field may hold, in the picker's own value format.
        // Resolved below, once every field's value is known: the field being
        // pointed at is often the one after this in walk order.
        min: '',
        options: options,
        picks: picks,
        multiple: multi,
        // The Other choice's label, or '' for a menu without one. When it is
        // ticked, otherOn is true and otherText is what its box holds; the
        // field's value is then that text (with the picks, on a multiple menu).
        other: otherLabel,
        otherOn: otherOn,
        otherText: otherText,
        cols: raw.cols || 0,
        // A text field that holds several lines ({formtext: …; long=yes}). A
        // renderer draws a taller box where Enter starts a new line. Always
        // false for every other kind of field.
        long: isLong,
        'default': def,
        value: val,
        before: ctx.before || '',
        after: ctx.after || '',
        // A choice list is block level, so the prose around its token goes
        // above and below rather than beside it on one line. So is a long
        // text box, which takes the row's whole width.
        block: isMenu || isLong,
        // What the Adjust panel offers this field — formats, named days, units,
        // clock. null for everything that is not a date, so a renderer asks one
        // question rather than three.
        adjust: adjustFor(E, type, val, now, o.lang || ''),
        // Where on a pasted page this field's value is (Fill from link), as
        // { mode: 'after'|'before', words: [...] }, or null for a field the
        // author never pointed at a page. Parsed by the engine, so the rule
        // means the same thing on every surface and in every builder.
        link: (raw.link && E.sbParseLinkRule) ? E.sbParseLinkRule(raw.link) : null,
        // Whether the value the field holds right now came from a page and
        // nobody has touched it since. Renderers mark it so the operator knows
        // which answers to check before inserting.
        fromLink: Object.prototype.hasOwnProperty.call(linked, key) && linked[key] === true,
        // Always visible today. Conditional visibility will compute this from
        // the same {if:} the text already uses; nothing else in the shape moves.
        visible: true,
        // Whether this box's answer reaches the text as the form stands: false
        // only for an empty box in a Show or hide section that is closed.
        // Decided with the preview below; the unfinished-text check reads it.
        prints: true
      });
    }

    // ── ORDERING BETWEEN TWO FIELDS ──────────────────────────────
    // A closing date may not fall before its opening one. This is not the same
    // rule as limiting a date against today: a quote sent in September for a
    // trip in March has two dates that are both far in the future, and only
    // their order can be wrong.
    //
    // Resolved here rather than in each renderer, for the reason this module
    // exists: four surfaces deciding it separately is how they drift. A
    // renderer emits `min` and re-reads it when the named field changes.
    var byKey = {};
    for (var bk = 0; bk < fields.length; bk++) byKey[fields[bk].key] = fields[bk];
    // Names here are deliberately unmistakable. `src` is this function's snippet
    // BODY, and a var declared in this loop shares its scope: reusing the name
    // overwrote the body with a field object, the preview stopped being text,
    // and the editor rendered a blank page. Nothing in this loop may be named
    // src, text, keys, vals, def or val.
    for (var mi = 0; mi < fields.length; mi++) {
      var depField = fields[mi];
      if (!depField.notBefore) continue;
      var orderSrc = byKey[depField.notBefore];
      // Pointing at a field that is not there, or not a date, is an authoring
      // slip. No limit beats a limit built on nothing.
      if (!orderSrc || (orderSrc.type !== 'date' && orderSrc.type !== 'datetime')) {
        depField.notBefore = '';
        continue;
      }
      var orderVal = trim(orderSrc.value);
      if (orderVal === '') continue;
      // A datetime picker wants a full datetime as its min, a date picker a
      // date. Mixing them makes the browser ignore the attribute silently.
      depField.min = (depField.type === 'datetime')
        ? (orderSrc.type === 'datetime' ? orderVal : orderVal + 'T00:00')
        : orderVal.slice(0, 10);
    }

    var shown = [];
    for (var j = 0; j < fields.length; j++) if (fields[j].visible) shown.push(fields[j]);
    var layout = chooseLayout(shown.length);

    // A form offers the Link box when at least one of its fields says where
    // its value is on a page. A snippet that never mentions `link=` looks
    // exactly as it always has.
    var linkable = false;
    for (var lf = 0; lf < fields.length; lf++) if (fields[lf].link) { linkable = true; break; }

    // The seasonal line ({seasonal}, shared/season.js): the occasion in season
    // for this text today and the words of the row that lets a person leave it
    // out this once (`o.seasonOff`), or null for a text without the line.
    // Decided here, once, so the preview, the layout and the row a surface
    // draws can never disagree about what goes in. `o.occasions` is the
    // person's stored calendar when the surface holds it itself (the dashboard
    // does); the others handed it to SBSeason when they read it.
    var S = season();
    var seasonView = S ? S.describe(src, o.lang || '', now, o.seasonOff === true, o.occasions) : null;

    // The preview resolves against the EFFECTIVE values, which is each field's
    // entry falling back to its default — not the raw `values` argument. A
    // single-choice menu the operator never touched already reads as its first
    // option in the form, so resolving against raw values previewed a hole in a
    // sentence the surface was visibly showing as answered.
    var resolved = resolvedForm(E, src, fields, { lang: o.lang, fmtOverride: fmtOverride, formatted: o.formatted,
      seasonal: seasonView ? (seasonView.active && !seasonView.off ? seasonView.text : '') : undefined });

    return {
      fields: fields,
      buttons: E.extractButtons ? (E.extractButtons(src) || []) : [],
      preview: resolved.preview,
      // `o.formatted` is the snippet's layout (body_html); this is it filled,
      // or null. A surface that can paste formatting inserts this, with the
      // preview as its plain text. A plain text with pictures fills it too.
      formatted: resolved.formatted,
      // The text with its pictures and tables, in order: [{ text } |
      // { picture } | { text, html }], or null when there is neither. What a
      // preview draws.
      parts: resolved.parts,
      // Where the caret lands in `preview` once the text is in a field on a
      // page ({cursor}), or -1 for the end as always. Only the page places a
      // caret; the popup and the phone copy the text and leave this alone.
      cursor: resolved.cursor,
      errors: resolved.errors,
      sections: sectionsFor(fields),
      // How far along the form is, for the line a long form carries above its
      // fields. Read after the form is resolved, so a box holding something
      // the text cannot use (a number that is not one) does not count yet.
      progress: progress(fields),
      // The seasonal line of this text, or null: { active, id, name, text, off,
      // label, action, note }. In season a surface draws `label` with a button
      // reading `action` (SBFillFormUI.seasonNote) and sends `seasonOff` back
      // when it is pressed. Out of season only the editor's preview says so,
      // with `note`.
      season: seasonView,
      // Hand straight to resolveBody alongside the values. A surface that
      // resolves the body itself on insert — the overlay does — must pass this
      // too, or what it inserts prints in a different format from the preview
      // the operator just approved.
      fmtOverride: fmtOverride,
      linkable: linkable,
      layout: layout,
      steps: buildSteps(shown, layout)
    };
  }

  // ── A PROMPT'S BLANKS ───────────────────────────────────────────
  // A prompt is filled in by the same form as a snippet, but its text is not a
  // snippet's: it is instructions to an AI, full of characters the engine would
  // read as its own (JSON and code in braces, {{…}}, **bold**, [notes],
  // "item(s)"). So a prompt is read more narrowly. Its blanks are the declared
  // fields ({formtext:}, {formmenu:}, {formdate:}) and {NAME} repeating one of
  // them. Everything else, and everything typed into a box, goes in exactly as
  // it was written: held behind stand-ins while the engine works, then released.
  //
  // A blank of any kind may carry `label=`, the words the author named it with
  // when its name cannot hold them ("Città", "Who's reading?"). The label is
  // read here and never reaches the engine, whose menus know no such setting.
  //
  // The stand-ins are U+FDD0 to U+FDD5, code points Unicode keeps out of text
  // for good so that a program can use them for itself.
  var HELD_CHARS = '{}*[(';
  var HELD_FROM = 0xFDD0;
  // Four of these stand before every blank while the engine prints. A snippet's
  // greeting takes the gender of the name after it ("Estimado {NAME}"); a
  // prompt's words are the author's, and the engine never reads past four.
  var HELD_GUARD = '\uFDD5\uFDD5\uFDD5\uFDD5';
  var BLANK_RE = /\{\s*(?:formtext|formdate|formmenu):[^{}]*\}/gi;
  var BLANK_LABEL_RE = /;\s*label\s*=([^;{}]*)/i;

  function holdText(s) {
    return String(s).replace(/[{}*[(]/g, function(ch) { return String.fromCharCode(HELD_FROM + HELD_CHARS.indexOf(ch)); });
  }
  function releaseText(s) {
    return String(s).replace(/\uFDD5/g, '').replace(/[\uFDD0-\uFDD4]/g, function(ch) {
      return HELD_CHARS.charAt(ch.charCodeAt(0) - HELD_FROM);
    });
  }
  // The name a blank was given, as the words above its box: MEETING_DAY asks
  // for "Meeting day". A name nobody chose (TEXT_1, or an unnamed menu's) says
  // nothing, so that box keeps the words around it, as in a snippet.
  function blankLabel(key) {
    if (/^(?:TEXT|NUM|DATE|TIME)_\d+$|^MENU_[0-9a-z]+$/i.test(key)) return '';
    var words = trim(key.replace(/_+/g, ' ')).toLowerCase();
    return words.charAt(0).toUpperCase() + words.slice(1);
  }

  // The prompt with only its blanks left for the engine to read, and the label
  // each one carries. null when the prompt has no blanks.
  function holdPrompt(E, src) {
    var declared = {}, labels = {}, found = false;
    (src.match(BLANK_RE) || []).forEach(function(token) {
      var label = BLANK_LABEL_RE.exec(token);
      var plain = token.replace(BLANK_LABEL_RE, '');
      var key = E.extractFields(plain)[0];
      if (!key || Object.prototype.hasOwnProperty.call(declared, key)) return;
      declared[key] = plain;
      labels[key] = label ? trim(label[1]) : '';
      found = true;
    });
    if (!found) return null;
    var out = '', at = 0, seen = {}, m;
    var re = /\{\s*(?:(?:formtext|formdate|formmenu):[^{}]*|([A-Za-z_][A-Za-z0-9_]*)\s*)\}/gi;
    while ((m = re.exec(src)) !== null) {
      // A field with no name asks for nothing, and {word} that repeats no
      // blank is the author's own text.
      var key = m[1] || E.extractFields(m[0].replace(BLANK_LABEL_RE, ''))[0] || '';
      var blank = key !== '' && Object.prototype.hasOwnProperty.call(declared, key);
      // The first place holds the settings, wherever the author put them. Every
      // other place only prints the value, spelled so that a blank called
      // GREETING or TIME is never read as the engine's own word.
      out += holdText(src.slice(at, m.index)) +
        (!blank ? holdText(m[0]) : seen[key] ? '{formtext: name=' + key + '}' : declared[key]);
      if (blank) seen[key] = true;
      at = m.index + m[0].length;
    }
    return { text: out + holdText(src.slice(at)), labels: labels };
  }

  /** Whether a prompt asks for anything before it is used. */
  function promptHasBlanks(text) {
    var E = engine();
    return !!E && holdPrompt(E, text === null || text === undefined ? '' : String(text)) !== null;
  }

  /**
   * The form a prompt opens before it is handed out: fillForm's own shape, so a
   * renderer draws it as it draws a snippet's, with `preview` the finished
   * prompt. null for a prompt with no blanks, which goes out as it is written.
   *
   * A labelled line whose blanks were all left empty ("Audience: {WHO}") goes,
   * as it does in a snippet; no other line changes.
   *
   * @param {string} text    the prompt as saved, its Brain tokens still in it
   * @param {Object} values  what has been entered so far, keyed by blank
   * @param {Object} [opts]  fieldFmt, other, lang and now, as fillForm takes them
   */
  function promptForm(text, values, opts) {
    var E = engine();
    var held = E ? holdPrompt(E, text === null || text === undefined ? '' : String(text)) : null;
    if (held === null) return null;
    var o = opts || {};
    var vm = fillForm(held.text, values, { fieldFmt: o.fieldFmt, other: o.other, lang: o.lang, now: o.now });
    var vals = {};
    vm.fields.forEach(function(f) {
      vals[f.key] = trim(f.value) === '' ? '' : holdText(f.value);
      f.label = held.labels[f.key] || blankLabel(f.key);
      // The grey words in an empty box: never the blank's name in the code.
      f.hint = f.label;
      f.before = trim(releaseText(f.before).replace(/\*\*/g, '').replace(/^#+\s+/, ''));
      f.after = trim(releaseText(f.after).replace(/\*\*/g, ''));
      // Filling from a pasted link is a snippet's.
      f.link = null;
      f.error = releaseText(f.error || '');
    });
    vm.errors.forEach(function(e) { e.message = releaseText(e.message); });
    vm.linkable = false;

    var lines = [], gone = false;
    held.text.split('\n').forEach(function(line) {
      if (isEmptyLine(E, line, vals, {})) { gone = true; return; }
      var blank = trim(line) === '';
      // The empty line under one that went would stand beside the one above it.
      if (gone && blank && (!lines.length || trim(lines[lines.length - 1]) === '')) return;
      if (!blank) gone = false;
      lines.push(line);
    });
    var body = lines.join('\n').replace(/\{([^{}]*)\}/g, function(token, inner) {
      // A text's default is compared with what the box holds, so both are held.
      return HELD_GUARD + (/^\s*formtext:/i.test(inner) ? '{' + holdText(inner) + '}' : token);
    });
    vm.preview = releaseText(E.resolveBody(body, vals, { lang: o.lang || '', fmtOverride: vm.fmtOverride }));
    vm.cursor = -1;
    return vm;
  }

  /**
   * The earliest value a field may hold, given what the field it must not
   * precede currently holds. Exported because the limit has to be re-applied
   * live: a renderer draws `min` once, then the operator picks a start date and
   * the end picker has to narrow without the form being rebuilt underneath the
   * caret. Four surfaces, one rule.
   *
   * @param {string} dstType  the dependent field's kind
   * @param {string} srcValue what the field it follows currently holds
   * @returns {string} a value for the `min` attribute, or '' for no limit
   */
  function orderedMin(dstType, srcValue) {
    var v = trim(srcValue);
    if (v === '') return '';
    // A datetime picker ignores a date-only min, and a date picker ignores one
    // carrying a clock. Silently, in both directions.
    if (dstType === 'datetime') return v.length > 10 ? v : v + 'T00:00';
    return v.slice(0, 10);
  }

  // ── FILL FROM LINK ──────────────────────────────────────────────
  // The person pastes a link to a web page (an order, a ticket, a confirmation)
  // and the form fills itself from what the page says. The page is fetched by
  // Fibonax's server (services/supabase/functions/read-link), because a
  // phone browser may not read another site's page; what comes back is the
  // page's visible text as an ordered list of pieces, one per run of text
  // between two tags. Everything after that is decided here, once, so the four
  // surfaces cannot read the same page four ways:
  //
  //   after:LABEL    the piece right after the piece reading LABEL, or what
  //                  follows "LABEL:" inside one piece
  //   before:WORD    every number written right before WORD, added up
  //
  // Nothing is guessed. A date that could be read two ways, a weekday that
  // disagrees with its date, a number that is not one, a choice the menu does
  // not offer: each comes back `unclear` and the field keeps what it held, so
  // the operator fills it in rather than sending a wrong answer they never saw.

  // What a pasted link may be before it is sent anywhere. The server checks it
  // again, properly; this only catches the obvious early, with a message that
  // says what to do.
  var LINK_MAX_LENGTH = 2048;

  /**
   * The link to read, or the reason it cannot be read.
   * @param {*} raw  what the operator pasted
   * @returns {{ url: string, problem: string }} problem is '' or a LINK_TEXT key
   */
  function linkUrl(raw) {
    var s = trim(raw);
    if (s === '') return { url: '', problem: 'link-empty' };
    // A link copied from an address bar sometimes arrives without its scheme.
    if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) s = 'https://' + s;
    if (s.length > LINK_MAX_LENGTH || /\s/.test(s)) return { url: '', problem: 'link-invalid' };
    if (!/^https:\/\//i.test(s)) {
      return { url: '', problem: /^http:\/\//i.test(s) ? 'link-not-secure' : 'link-invalid' };
    }
    if (!/^https:\/\/[^\/?#@\s]+\.[^\/?#@\s]+/i.test(s)) return { url: '', problem: 'link-invalid' };
    return { url: s, problem: '' };
  }

  // Every sentence the feature says, in one place. The four surfaces draw their
  // own markup and show these words, so a message changes once for all of them.
  var LINK_TEXT = {
    'box-label': 'Fill from link',
    'box-placeholder': 'Paste a link to fill this form',
    'box-button': 'Fill',
    'reading': 'Reading the page…',
    'from-link': 'From link',
    'not-on-page': 'Not on the page',
    'unclear': 'Unclear on the page: check it',
    'none-on-page': 'None on the page',
    'link-empty': 'Paste a link first.',
    'link-invalid': 'That doesn’t look like a web link.',
    'link-not-secure': 'Only secure links (https://) can be read.',
    'invalid_link': 'That link can’t be read. Only public https:// pages work.',
    'link_not_allowed': 'That link can’t be read. Only public https:// pages work.',
    'rate_limited': 'Too many pages read in a short time. Wait a minute and try again.',
    'link_unreachable': 'Couldn’t reach that page. Check the link and try again.',
    'link_timeout': 'The page took too long to answer. Try again.',
    'link_status': 'The page answered with an error. It may have moved or expired.',
    'link_not_page': 'That link isn’t a web page.',
    'link_too_large': 'That page is too large to read.',
    'unauthorized': 'Your session has ended. Sign in again, then retry.',
    'offline': 'Can’t reach Fibonax. Check your connection and try again.',
    'failed': 'Couldn’t read that page. Try again.'
  };

  /** The words for one LINK_TEXT key, falling back to the generic failure. */
  function linkText(key) {
    return Object.prototype.hasOwnProperty.call(LINK_TEXT, key) ? LINK_TEXT[key] : LINK_TEXT.failed;
  }

  // ── PICTURES: WHAT EVERY SURFACE SAYS ───────────────────────────
  // Where a text's pictures go, in the same words on the page, the popup, the
  // editor and the phone. One picture, then several.
  var PICTURE_TEXT = {
    'left-out': ['This box takes text only, so the picture is left out.',
                 'This box takes text only, so the pictures are left out.'],
    'left-out-done': ['This box takes text only, so the picture was left out.',
                      'This box takes text only, so the pictures were left out.'],
    'copy': ['Paste into an email and the picture goes in too. Chats get the text only.',
             'Paste into an email and the pictures go in too. Chats get the text only.'],
    'share': ['Share sends the text only. Use Copy to paste the picture into an email.',
              'Share sends the text only. Use Copy to paste the pictures into an email.'],
    'missing': ['Picture', 'Picture']
  };

  function pictureText(key, count) {
    var pair = Object.prototype.hasOwnProperty.call(PICTURE_TEXT, key) ? PICTURE_TEXT[key] : PICTURE_TEXT.missing;
    return pair[count > 1 ? 1 : 0];
  }

  // Where an email layout goes, in the same words everywhere. It is said
  // whether or not the layout holds pictures: a card with none is still left
  // out of a chat or a Share.
  var LAYOUT_TEXT = {
    'left-out': 'This box takes text only, so the email layout is left out.',
    'left-out-done': 'This box takes text only, so the email layout was left out.',
    'copy': 'Paste into an email and the layout goes in too. Chats get the text only.',
    'share': 'Share sends the text only. Use Copy to paste the layout into an email.'
  };

  /**
   * The line under a preview, or in the Undo card, that says where a
   * formatted text's extras go ('left-out', 'left-out-done', 'copy',
   * 'share'): its email layout, else its pictures. '' when it has neither,
   * so the line stays hidden.
   */
  function formattedNote(vm, key) {
    if (!vm) return '';
    if (vm.formatted && !vm.parts && isEmailLayout(vm.formatted)) {
      return Object.prototype.hasOwnProperty.call(LAYOUT_TEXT, key) ? LAYOUT_TEXT[key] : '';
    }
    var n = pictureCount(vm);
    return n ? pictureText(key, n) : '';
  }

  /** How many pictures a view model's text shows, in its parts or its layout. */
  function pictureCount(vm) {
    if (!vm) return 0;
    if (vm.parts) return vm.parts.filter(function(p) { return !!p.picture; }).length;
    return vm.formatted ? (String(vm.formatted).match(/<img\b/gi) || []).length : 0;
  }

  // ── A LAYOUT ON SCREEN ──────────────────────────────────────────
  // What a preview draws for a formatted text (`formatted`): the layout read
  // in an inert document and rebuilt node by node, keeping lines, lists, Bold,
  // Italic, Underline, text colours and https pictures. An email layout is
  // drawn in a frame instead (isEmailLayout, layoutDocument below); here its
  // table reads as the plain text does, a row to a line with its cells side
  // by side, for a page that refuses the frame. Layouts come from teammates
  // too, so nothing in one runs, and no
  // attribute comes through but a picture's address, description and size,
  // and a colour written as `#rgb`, `#rrggbb` or `rgb()`. Needs a browser;
  // returns null without one.
  var LAYOUT_KEEP = { DIV: 'div', P: 'div', BR: 'br', B: 'b', STRONG: 'b', I: 'i', EM: 'i', U: 'u',
    UL: 'ul', OL: 'ol', LI: 'li', TABLE: 'div', TR: 'div', TD: 'span', TH: 'span',
    H1: 'div', H2: 'div', H3: 'div', H4: 'div', H5: 'div', H6: 'div', BLOCKQUOTE: 'div' };
  var LAYOUT_CELL = { TD: 1, TH: 1 };
  var LAYOUT_SKIP = { SCRIPT: 1, STYLE: 1, TEMPLATE: 1, IFRAME: 1, OBJECT: 1, EMBED: 1, NOSCRIPT: 1, HEAD: 1, TITLE: 1 };
  var PICTURE_WIDTH_SIZE = { 160: 'small', 320: 'medium', 600: 'full' };
  var LAYOUT_COLOR_RE = /^(#[0-9a-f]{3}|#[0-9a-f]{6}|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*(,\s*(0|1|0?\.\d+)\s*)?\))$/i;

  // The text colour an element sets, when it is one of the forms above:
  // `color` in its style (not `background-color`), or `<font color>`.
  function layoutColor(el) {
    var styled = /(?:^|;)\s*color\s*:\s*([^;]+)/i.exec(el.getAttribute('style') || '');
    var value = styled ? styled[1] : (el.tagName.toUpperCase() === 'FONT' ? el.getAttribute('color') : null);
    value = value ? value.replace(/!important/i, '').trim() : '';
    return LAYOUT_COLOR_RE.test(value) ? value : '';
  }

  function layoutFragment(html, doc) {
    if (typeof DOMParser === 'undefined') return null;
    var d = doc || document;
    var source = new DOMParser().parseFromString(String(html), 'text/html').body;
    var out = d.createDocumentFragment();
    (function copy(from, to) {
      Array.prototype.forEach.call(from.childNodes, function(n) {
        if (n.nodeType === 3) { to.appendChild(d.createTextNode(n.textContent)); return; }
        if (n.nodeType !== 1) return;
        var tag = n.tagName.toUpperCase();
        if (LAYOUT_SKIP[tag]) return;
        if (tag === 'IMG') {
          var src = n.getAttribute('src') || '';
          if (!/^https:\/\/[^\s"'<>]+$/i.test(src)) return;
          var img = d.createElement('img');
          img.className = 'ff-pic ff-pic--' + (PICTURE_WIDTH_SIZE[n.getAttribute('width')] || 'medium');
          img.alt = n.getAttribute('alt') || '';
          img.src = src;
          to.appendChild(img);
          return;
        }
        var keep = LAYOUT_KEEP[tag];
        var color = layoutColor(n);
        if (!keep && !color) { copy(n, to); return; }
        var el = d.createElement(keep || 'span');
        // Over whatever the page around the preview says about colour.
        if (color) el.style.setProperty('color', color, 'important');
        to.appendChild(el);
        copy(n, el);
        if (LAYOUT_CELL[tag]) to.appendChild(d.createTextNode(' '));
      });
    })(source, out);
    return out;
  }

  // What the formatting bar writes (docToHtml in app/src/lib/formattedBody.ts),
  // in the editor's order. A layout holding anything else is an email's.
  var LAYOUT_BAR_TAGS = ['DIV', 'P', 'BR', 'B', 'STRONG', 'I', 'EM', 'U', 'UL', 'OL', 'LI', 'IMG', 'SPAN'];
  // The bar's Text colour: a span holding one colour and nothing else
  // (`<span style="color:#8B5E3C">`). Any other attribute makes it an email's.
  var LAYOUT_BAR_COLOR_RE = /^\s*color\s*:\s*#[0-9a-f]{6}\s*;?\s*$/i;

  function isBarAttributes(el, tag) {
    if (el.attributes.length === 0 || tag === 'IMG') return true;
    return tag === 'SPAN' && el.attributes.length === 1 && el.hasAttribute('style') &&
      LAYOUT_BAR_COLOR_RE.test(el.getAttribute('style'));
  }

  // Whether a layout is an email's rather than the bar's lines, lists and
  // marks: a tag outside the bar's set, or an attribute on anything but a
  // picture or the bar's own colour. The editor decides the same in app/src/lib/emailLayout.ts, which
  // runs before this module has loaded; scripts/check-fill-form.js pins the
  // two lists to each other. Needs a browser; false without one.
  function isEmailLayout(html) {
    if (!html || typeof DOMParser === 'undefined') return false;
    var all = new DOMParser().parseFromString(String(html), 'text/html').body.querySelectorAll('*');
    for (var i = 0; i < all.length; i++) {
      var tag = all[i].tagName.toUpperCase();
      if (LAYOUT_BAR_TAGS.indexOf(tag) === -1) return true;
      if (!isBarAttributes(all[i], tag)) return true;
    }
    return false;
  }

  // The document a preview frame shows an email layout in, the same on every
  // surface (the dashboard's LayoutFrame.tsx, the popup, the overlay and the
  // phone): the layout as the email will show it, a base font for text it
  // leaves unstyled, and tables and pictures no wider than the frame, so a
  // 600px card reads in a popup or on a phone. The frame runs no scripts.
  function layoutDocument(html) {
    return '<!doctype html><html><head><meta charset="utf-8"><style>' +
      'html,body{margin:0;padding:0}' +
      'body{font:14px/1.5 -apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;color:#111;background:#fff;padding:8px}' +
      'img{max-width:100%;height:auto}' +
      'table{max-width:100%}' +
      '</style></head><body>' + String(html == null ? '' : html) + '</body></html>';
  }

  // Comparison form of a piece of page text or of the author's word: case,
  // accents and spacing do not matter, and neither does a trailing colon.
  function normText(s) {
    var v = trim(s).replace(/\s+/g, ' ').toLowerCase();
    if (v.normalize) v = v.normalize('NFD').replace(/[̀-ͯ]/g, '');
    return v.replace(/\s*:\s*$/, '');
  }

  // A piece that carries no words: a lone colon, dash or bullet between a label
  // and its value.
  var FILLER_RE = /^[\s:;,.\-–—|·•*]*$/;

  // The text after LABEL, or null when the page never shows the label.
  // The first place the label appears wins: a page repeats a label in a
  // printable copy or a footer far more often than it means something else by it.
  function textAfter(pieces, words) {
    for (var i = 0; i < pieces.length; i++) {
      var p = normText(pieces[i]);
      for (var w = 0; w < words.length; w++) {
        var lbl = normText(words[w]);
        if (lbl === '') continue;
        if (p === lbl) {
          for (var j = i + 1; j < pieces.length; j++) {
            if (!FILLER_RE.test(pieces[j])) return trim(pieces[j]).replace(/\s+/g, ' ');
          }
          return null;
        }
        // "Label: value" written as one run of text.
        var raw = trim(pieces[i]).replace(/\s+/g, ' ');
        var c = raw.indexOf(':');
        if (c > 0 && normText(raw.slice(0, c)) === lbl) {
          var rest = trim(raw.slice(c + 1));
          if (rest !== '') return rest;
        }
      }
    }
    return null;
  }

  function escapeRe(s) {
    return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  // Letters in the languages the product writes, so "Box" does not match the
  // start of "Boxes" and a number glued to a longer word is not counted.
  var LETTER = 'A-Za-zÀ-ɏ';

  // Every number written right before one of WORDS, added up. null when none
  // appears. Longer words are tried first, so "Boxes" is never also counted as
  // "Box"; a word must end where a word ends.
  function numbersBefore(pieces, words, E) {
    var text = pieces.join(' ').replace(/\s+/g, ' ');
    var alts = words.slice().sort(function(a, b) { return b.length - a.length; })
      .map(function(w) { return escapeRe(trim(w)).replace(/\s+/g, '\\s+'); })
      .filter(function(w) { return w !== ''; });
    if (!alts.length) return null;
    var re = new RegExp('(^|[^0-9' + LETTER + '])(\\d+(?:[.,]\\d+)?)\\s*(?:' + alts.join('|') +
      ')(?![' + LETTER + '])', 'gi');
    var total = 0, seen = false, m;
    while ((m = re.exec(text)) !== null) {
      var n = E.sbToNumber ? E.sbToNumber(m[2]) : parseFloat(m[2]);
      if (n === null || !isFinite(n)) continue;
      total += n;
      seen = true;
    }
    return seen ? total : null;
  }

  // ── Reading a date off a page ──
  // Months and weekdays in the engine's four languages, in full or cut short
  // ("Oct", "sept.", "ene", "gio"). A short form must point at one month or
  // one weekday only; "ju" could be June or July and is not read at all.
  function nameIndex(words, token) {
    var t = normText(token).replace(/\.$/, '');
    if (t.length < 3) return -1;
    var found = -1;
    for (var lang in words) {
      if (!Object.prototype.hasOwnProperty.call(words, lang)) continue;
      var list = words[lang];
      for (var i = 0; i < list.length; i++) {
        var name = normText(list[i]);
        if (name === t || (t.length >= 3 && name.indexOf(t) === 0)) {
          if (found !== -1 && found !== i) return -1;
          found = i;
        }
      }
    }
    return found;
  }

  function dateWordLists(E, part) {
    var src = E.DATE_WORDS || {}, out = {};
    for (var l in src) if (Object.prototype.hasOwnProperty.call(src, l)) out[l] = src[l][part] || [];
    return out;
  }

  function realDate(y, m, d) {
    if (y < 100) y += 2000;
    if (m < 1 || m > 12 || d < 1 || d > 31) return null;
    var dt = new Date(y, m - 1, d);
    return (dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d) ? dt : null;
  }

  function isoDay(dt) {
    return dt.getFullYear() + '-' + pad2(dt.getMonth() + 1) + '-' + pad2(dt.getDate());
  }

  var WORD_RE = new RegExp('[' + LETTER + ']+\\.?', 'g');

  /**
   * The date written in a piece of page text, as 'YYYY-MM-DD', or why not.
   *
   * Understood: 2026-10-09; 09-10-2026, 09/10/26, 09.10.2026; "9 October 2026",
   * "9 de octubre de 2026", "October 9, 2026" in any of the four languages.
   *
   * 09-10-2026 is 9 October in most of the world and 10 September in the
   * United States, and a page rarely says which. A weekday written beside it
   * settles it ("Friday, 09-10-2026" can only be 9 October 2026). Without one,
   * a day and month that could swap are refused rather than guessed. A weekday
   * that disagrees with the date is refused too: one of the two is wrong, and
   * this cannot know which.
   *
   * @returns {{ day: string, rest: string } | { unclear: true } | null}
   *   null when the text holds no date at all; `rest` is the text with the date
   *   taken out, where a clock time is looked for next.
   */
  function pageDate(E, text) {
    var s = String(text);
    var cands = [], at = -1, len = 0, m;

    if ((m = /(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s))) {
      var iso = realDate(+m[1], +m[2], +m[3]);
      if (iso) cands.push(iso);
      at = m.index; len = m[0].length;
    } else if ((m = /(^|[^\d])(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4}|\d{2})(?!\d)/.exec(s))) {
      var a = +m[2], b = +m[3], y = +m[4];
      var dmy = realDate(y, b, a), mdy = realDate(y, a, b);
      if (dmy) cands.push(dmy);
      if (mdy && (!dmy || mdy.getTime() !== dmy.getTime())) cands.push(mdy);
      at = m.index + m[1].length; len = m[0].length - m[1].length;
    } else {
      var months = dateWordLists(E, 'months');
      var dm = new RegExp('(\\d{1,2})(?:st|nd|rd|th|er|º|°)?\\.?\\s+(?:de\\s+|of\\s+)?([' + LETTER +
        ']+)\\.?,?\\s+(?:de\\s+)?(\\d{4})').exec(s);
      var md = new RegExp('([' + LETTER + ']+)\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})').exec(s);
      var hit = null;
      if (dm && nameIndex(months, dm[2]) !== -1) {
        hit = { d: +dm[1], mo: nameIndex(months, dm[2]) + 1, y: +dm[3], m: dm };
      } else if (md && nameIndex(months, md[1]) !== -1) {
        hit = { d: +md[2], mo: nameIndex(months, md[1]) + 1, y: +md[3], m: md };
      }
      if (hit) {
        var named = realDate(hit.y, hit.mo, hit.d);
        if (named) cands.push(named);
        at = hit.m.index; len = hit.m[0].length;
      }
    }
    if (at === -1) return null;
    if (!cands.length) return { unclear: true };

    var rest = s.slice(0, at) + ' ' + s.slice(at + len);
    var days = dateWordLists(E, 'days');
    var weekday = -1, words = rest.match(WORD_RE) || [];
    for (var i = 0; i < words.length; i++) {
      var wd = nameIndex(days, words[i]);
      if (wd !== -1) { weekday = wd; break; }
    }
    var picked = [];
    for (var c = 0; c < cands.length; c++) {
      if (weekday === -1 || cands[c].getDay() === weekday) picked.push(cands[c]);
    }
    if (picked.length !== 1) return { unclear: true };
    return { day: isoDay(picked[0]), rest: rest };
  }

  // A clock time in page text: 14:00, 9:30 pm, 14h30. '' when there is none,
  // null when there is one that cannot be a time.
  function pageClock(text) {
    var m = /(^|[^\d])(\d{1,2})(?::|h)(\d{2})(?!\d)\s*(a\.?\s?m\.?|p\.?\s?m\.?)?/i.exec(String(text));
    if (!m) return '';
    var h = +m[2], min = +m[3], ap = m[4] ? m[4].toLowerCase().replace(/[^ap]/g, '') : '';
    if (ap) {
      if (h < 1 || h > 12) return null;
      if (ap === 'p' && h < 12) h += 12;
      if (ap === 'a' && h === 12) h = 0;
    }
    if (h > 23 || min > 59) return null;
    return pad2(h) + ':' + pad2(min);
  }

  // One field's value out of the text found for it. { value } or { unclear }.
  function valueFor(E, field, text) {
    var t = field.type;
    if (t === 'date' || t === 'datetime') {
      var d = pageDate(E, text);
      if (!d || d.unclear) return { unclear: true };
      if (t === 'date') return { value: d.day };
      var dc = pageClock(d.rest);
      return dc ? { value: d.day + 'T' + dc } : { unclear: true };
    }
    if (t === 'time') {
      var tc = pageClock(text);
      return tc ? { value: tc } : { unclear: true };
    }
    if (t === 'number') {
      var nm = /-?\d[\d.,]*/.exec(String(text));
      var n = nm && E.sbToNumber ? E.sbToNumber(nm[0]) : null;
      return (n === null || !isFinite(n)) ? { unclear: true } : { value: String(n) };
    }
    if (t === 'dd') {
      var opts = field.options || [];
      var asked = field.multiple ? String(text).split(/\s*[,;\n]\s*/) : [String(text)];
      var picks = [];
      for (var a = 0; a < asked.length; a++) {
        var want = normText(asked[a]);
        if (want === '') continue;
        var hit = '';
        for (var o = 0; o < opts.length; o++) if (normText(opts[o]) === want) { hit = opts[o]; break; }
        if (!hit) return { unclear: true };
        if (picks.indexOf(hit) === -1) picks.push(hit);
      }
      return picks.length ? { value: picks.join(', ') } : { unclear: true };
    }
    var plain = trim(text).replace(/\s+/g, ' ');
    // A label pointing at a paragraph is an authoring slip; a whole paragraph
    // pasted into one sentence of a message is never what was meant.
    return (plain === '' || plain.length > 500) ? { unclear: true } : { value: plain };
  }

  /**
   * Fill a form from a page.
   *
   * @param {Array} fields  fillForm(...).fields
   * @param {Array} pieces  the page's text, as read-link returns it
   * @returns {{ values: Object, results: Array, filled: number, total: number }}
   *   values   KEY -> value to put in the field, ready for its picker
   *            (dates as YYYY-MM-DD, numbers as plain digits)
   *   results  one per field that has a `link`: { key, status, none }
   *            status 'filled' | 'missing' (not on the page) | 'unclear'
   *            none   true when the field took its default because the page
   *                   counts none of it ("0 Boxes" is never written out)
   */
  function readFromPage(fields, pieces) {
    var E = engine();
    var list = [];
    var src = pieces || [];
    for (var p = 0; p < src.length; p++) {
      if (typeof src[p] === 'string' && trim(src[p]) !== '') list.push(src[p]);
    }
    var values = {}, results = [], filled = 0;
    var fs = fields || [];
    for (var i = 0; i < fs.length; i++) {
      var f = fs[i];
      if (!f || !f.link || !E) continue;
      var r = { key: f.key, status: 'missing', none: false };
      if (f.link.mode === 'before') {
        var sum = numbersBefore(list, f.link.words, E);
        var isDate = f.type === 'date' || f.type === 'datetime' || f.type === 'time';
        if (isDate || f.type === 'dd') {
          r.status = 'unclear';
        } else if (sum !== null) {
          values[f.key] = String(sum);
          r.status = 'filled';
        } else if (trim(f['default']) !== '') {
          // "2 Boxes" and no "Bags" at all: the page counts none, and the
          // author's default (usually 0) is the honest answer.
          values[f.key] = String(f['default']);
          r.status = 'filled';
          r.none = true;
        }
      } else {
        var text = textAfter(list, f.link.words);
        if (text !== null) {
          var v = valueFor(E, f, text);
          if (v.unclear) r.status = 'unclear';
          else { values[f.key] = v.value; r.status = 'filled'; }
        }
      }
      results.push(r);
    }

    // A closing date the page puts before its opening one. The form would
    // empty it on its own (the ordering rule every surface applies), leaving a
    // blank the operator was never told about; one of the two dates on the page
    // is wrong, and this cannot know which. So the closing date is refused here,
    // like any other value the page does not settle, and the field keeps what
    // it held.
    var byKey = {};
    for (var b = 0; b < fs.length; b++) if (fs[b]) byKey[fs[b].key] = fs[b];
    for (var o = 0; o < results.length; o++) {
      var res = results[o], fld = byKey[res.key];
      if (res.status !== 'filled' || !fld || !fld.notBefore) continue;
      var startVal = Object.prototype.hasOwnProperty.call(values, fld.notBefore)
        ? values[fld.notBefore] : trim(byKey[fld.notBefore] ? byKey[fld.notBefore].value : '');
      var endVal = String(values[res.key]);
      // The same comparison the pickers make with `min` (orderedMin): a date
      // against the day of a datetime, a datetime against midnight of a date.
      var earliest = orderedMin(fld.type, startVal);
      var endCmp = fld.type === 'datetime' ? endVal : endVal.slice(0, 10);
      if (earliest && endCmp < earliest) {
        delete values[res.key];
        res.status = 'unclear';
      }
    }
    for (var c = 0; c < results.length; c++) if (results[c].status === 'filled') filled++;
    return { values: values, results: results, filled: filled, total: results.length };
  }

  /**
   * The one line a surface shows once a page has been read.
   * @param {{ filled: number, total: number }} read  readFromPage's answer
   */
  function linkSummary(read) {
    var filled = read ? read.filled : 0, total = read ? read.total : 0;
    if (!total || !filled) return 'Nothing on that page matched this form. Check the link, or fill it in by hand.';
    if (filled === total) {
      return 'Filled ' + filled + (filled === 1 ? ' field' : ' fields') + ' from the page. Check them before you use the text.';
    }
    return 'Filled ' + filled + ' of ' + total + ' fields from the page. Fill in the marked ones by hand.';
  }

  /** The note beside one field after a read, or '' for a field filled cleanly. */
  function linkNote(result) {
    if (!result) return '';
    if (result.status === 'missing') return LINK_TEXT['not-on-page'];
    if (result.status === 'unclear') return LINK_TEXT.unclear;
    return result.none ? LINK_TEXT['none-on-page'] : '';
  }

  // ── BEFORE IT GOES OUT ──────────────────────────────────────────
  // A message that reaches a customer with "[xxx]", "{fill this in}" or an
  // empty "Dear ," in it is the most visible mistake the product can let
  // through. Right before a snippet is inserted or copied, every surface reads
  // the finished text through unfinished() and, when it finds something, shows
  // the list and lets the person fix it or go ahead.
  //
  // Rules only, on the device: nothing leaves it, it answers instantly and it
  // works offline. The price is that a gap written as plain words with no
  // marker around it ("client name") reads like any other words and passes.
  //
  // Decided once, here, like everything else in this module. Each surface draws
  // the list in its own markup and shows these words.

  var UNFINISHED_TEXT = {
    'title': 'This text may not be finished',
    'intro': 'Check these before it goes out:',
    'fix': 'Fix it',
    'edit': 'Edit snippet',
    'insert-anyway': 'Insert anyway',
    'copy-anyway': 'Copy anyway',
    'share-anyway': 'Share anyway',
    'mute': 'Don’t warn me about this snippet again',
    'muted': 'This snippet won’t warn you again. You can turn it back on in the editor.',
    'mute-failed': 'Couldn’t save that, so this snippet will still warn you. Only someone who can edit it can turn this off.',
    'more': 'and {n} more',
    'empty': 'Left empty',
    'placeholder': 'Looks like a placeholder',
    'gap': 'Looks like a gap to fill in',
    'note': 'Looks like a note to yourself',
    'instruction': 'Looks like an instruction to fill something in',
    'field': 'Looks like a field name, not real text',
    'sample': 'Looks like sample text',
    'in-field': 'In the box “{title}”',
    'preview-title': 'May not be finished',
    'preview-clear': 'Nothing looks unfinished.',
    'setting': 'Warn me if it looks unfinished',
    'setting-hint': 'Before it goes in, Fibonax checks for gaps like [name], XXX, ??? or empty boxes.'
  };

  /** The words for one UNFINISHED_TEXT key, with {name} slots filled in. */
  function unfinishedText(key, slots) {
    var s = Object.prototype.hasOwnProperty.call(UNFINISHED_TEXT, key) ? UNFINISHED_TEXT[key] : '';
    var vals = slots || {};
    return s.replace(/\{([a-z]+)\}/g, function(m, name) {
      return Object.prototype.hasOwnProperty.call(vals, name) ? String(vals[name]) : m;
    });
  }

  // The longest list a surface shows before "and N more". Past this the person
  // has the point, and a taller box only pushes the buttons off a phone screen.
  var UNFINISHED_SHOWN = 6;

  // The letters a word is made of, accents included, so a phrase matched in
  // Italian or Spanish ends where the word ends. \b alone treats "aquí" as
  // ending before its í.
  var UF_L = 'A-Za-zÀ-ɏ';

  // Phrase lists in the three languages the product's users write in. Kept to
  // instructions nobody sends on purpose: "the form to fill in" (il modulo da
  // compilare, el formulario a rellenar) is a real thing to tell a customer,
  // "insert name here" never is. So a phrase needs its "here".
  var UF_HERE_EN = '(?:insert|type|write|add|put|paste|enter)(?:\\s+[' + UF_L + ']+){0,2}\\s+here';
  var UF_HERE_IT = '(?:inserisci|inserire|inserite|scrivi|scrivere|scrivete|compila|compilare|compilate|metti|mettere|aggiungi|aggiungere|incolla|incollare|completa|completare)(?:\\s+[' + UF_L + ']+){0,2}\\s+(?:qui|qua)';
  var UF_HERE_ES = '(?:inserta|insertar|inserte|escribe|escribir|escriba|pon|poner|ponga|añade|añadir|añada|agrega|agregar|agregue|pega|pegar|pegue|completa|completar|complete|rellena|rellenar|rellene)(?:\\s+[' + UF_L + ']+){0,2}\\s+(?:aquí|aqui|acá|aca)';
  // "Your name here" is a template's; "leave your feedback here" is a real
  // invitation, so only the nouns a blank stands for.
  var UF_STANDALONE = '(?:your\\s+(?:name|surname|text|address|e-?mail|number|phone|company|signature|title|date|details)\\s+here|' +
    'placeholder|segnaposto|marcador\\s+de\\s+posición)';
  var UF_NOTE_WORDS = '(?:da\\s+definire|por\\s+definir)';

  // Every rule: what it matches and which reason it gives. Order is priority
  // when two overlap: "{{NAME}}" is one placeholder, not a brace inside braces.
  var UNFINISHED_RULES = [
    { kind: 'placeholder', re: /\{\{[^{}\n]{0,80}\}\}/g },
    { kind: 'placeholder', re: /\{[^{}\n]{1,80}\}/g },
    // [1] is a footnote, [x] and [ ] are tick boxes, [text](link) is a link.
    { kind: 'placeholder', re: /\[([^\[\]\n]{0,80})\](?!\()/g,
      keep: function(m) { return !/^\s*(?:\d+|[xX✓✔]|\s)\s*$/.test(m[1]); } },
    // <name> is a placeholder; <a@b.com>, <https://…>, <br> and A <-> B are not.
    { kind: 'placeholder', re: /<([^<>\n]{1,60})>/g,
      keep: function(m) {
        var inner = m[1];
        if (!new RegExp('[' + UF_L + ']').test(inner)) return false;
        if (/@|:\/\/|^\s*(?:mailto|tel|https?):/i.test(inner)) return false;
        return !/^\/?(?:a|b|i|u|p|br|hr|em|strong|span|div|ul|ol|li|img|small|sub|sup|table|tr|td|th|h[1-6])(?:\s[^<>]*)?\/?$/i.test(inner);
      } },
    { kind: 'gap', re: new RegExp('(^|[^' + UF_L + '0-9])([xX]{2,}(?:[\\/.\\-:][xX]{2,})+|[xX]{3,})(?![' + UF_L + '0-9])', 'g'), group: 2 },
    // "Price: ??? €" is a gap; "Really???" is emphasis.
    { kind: 'gap', re: new RegExp('(^|[^' + UF_L + '0-9?])(\\?{2,})', 'g'), group: 2 },
    { kind: 'gap', re: /_{3,}|\.{5,}|…{2,}/g },
    // Upper case only: "todo" is "all" in Spanish and Italian, and a heading
    // such as "TODO INCLUIDO" is not a note, so TODO needs its colon.
    { kind: 'note', re: /\b(?:TBD|TBC|TBA|FIXME)\b|\bTODO(?=\s*[:\-–—])/g },
    { kind: 'note', re: new RegExp('(^|[^' + UF_L + '])(' + UF_NOTE_WORDS + ')(?![' + UF_L + '])', 'gi'), group: 2 },
    { kind: 'instruction', re: new RegExp('(^|[^' + UF_L + '])(' + UF_HERE_EN + '|' + UF_HERE_IT + '|' + UF_HERE_ES + '|' + UF_STANDALONE + ')(?![' + UF_L + '])', 'gi'), group: 2 },
    { kind: 'sample', re: /\blorem\s+ipsum\b/gi },
    // A field's own name printed as text: CLIENT_NAME, TOTAL_DUE.
    { kind: 'field', re: /(^|[^A-Za-z0-9_])([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)(?![A-Za-z0-9_])/g, group: 2 }
  ];

  /**
   * What in a finished text looks unfinished, in the order a person reads it:
   * the boxes left empty first, then each suspicious piece where it sits.
   *
   * Pure: it reads the text it is given and the form's fields, and nothing
   * else. Each surface asks it once, right before the text leaves Fibonax.
   *
   * @param {string} text    exactly what is about to be inserted or copied
   * @param {Array} [fields] the view model's fields, when the snippet has a form
   * @returns {Array<{ kind: string, text: string, reason: string, key: string, start: number }>}
   *   kind is 'empty' or one of the rule kinds; key names the field the item
   *   belongs to ('' when it is the snippet's own text); start is where the
   *   piece begins in `text`, -1 for an empty box.
   */
  function unfinished(text, fields) {
    var src = text === null || text === undefined ? '' : String(text);
    var list = Array.isArray(fields) ? fields : [];
    var out = [];

    for (var f = 0; f < list.length; f++) {
      var fld = list[f];
      // A box in a closed Show or hide section prints nothing either way.
      if (!fld || fld.visible === false || fld.prints === false || trim(fld.value) !== '') continue;
      out.push({ kind: 'empty', text: fieldTitle(fld), reason: UNFINISHED_TEXT.empty, key: fld.key, start: -1 });
    }

    var hits = [];
    for (var r = 0; r < UNFINISHED_RULES.length; r++) {
      var rule = UNFINISHED_RULES[r];
      rule.re.lastIndex = 0;
      var m;
      while ((m = rule.re.exec(src)) !== null) {
        if (m[0] === '') { rule.re.lastIndex++; continue; }
        if (rule.keep && !rule.keep(m)) continue;
        var piece = rule.group ? m[rule.group] : m[0];
        var at = rule.group ? m.index + m[0].length - piece.length : m.index;
        hits.push({ kind: rule.kind, text: piece, start: at, end: at + piece.length, order: r });
      }
    }
    // Earliest first; on a tie, the rule listed first. A piece inside one
    // already taken is the same mistake seen twice.
    hits.sort(function(a, b) { return a.start - b.start || a.order - b.order; });
    var takenEnd = -1, seen = {};
    for (var h = 0; h < hits.length; h++) {
      var hit = hits[h];
      if (hit.start < takenEnd) continue;
      takenEnd = hit.end;
      // A piece found inside what someone typed or pasted into a box is fixed
      // in that box; anything else is written in the snippet itself. Case is
      // ignored: a name field prints "bob [xxx]" as "Bob [Xxx]".
      var owner = '', low = hit.text.toLowerCase();
      for (var v = 0; v < list.length; v++) {
        if (list[v] && String(list[v].value || '').toLowerCase().indexOf(low) !== -1) { owner = list[v].key; break; }
      }
      var id = hit.kind + '\u0000' + hit.text + '\u0000' + owner;
      if (seen[id]) continue;
      seen[id] = true;
      out.push({ kind: hit.kind, text: hit.text, reason: UNFINISHED_TEXT[hit.kind], key: owner, start: hit.start });
    }
    return out;
  }

  /**
   * Whether a snippet asks to be checked. On unless someone turned it off for
   * this snippet, so a snippet saved before the setting existed is checked too.
   */
  function checksUnfinished(snip) {
    return !(snip && snip.check_unfinished === false);
  }

  // ── SNIPPET INSIDE A SNIPPET ────────────────────────────────────
  // {import: ::shortcut} stands for another snippet's whole text: a signature,
  // an address, a standard closing, written once and used inside many
  // snippets. It is put in HERE, before the engine reads the body, so the
  // snippet that comes in brings its fields, rules and formulas along and
  // joins one form with the snippet around it. That is also what keeps the
  // difference between a snippet to fill and a snippet ready to send honest:
  // a ready snippet that takes in one with a field becomes one to fill, on
  // every surface, because every surface decides from the text this returns.
  //
  // The engine never sees the library, so each surface hands in its own list
  // of snippets (inlineSnippet). An import that cannot be put in stays in the
  // text, and the engine prints nothing for it (_isImportHead):
  //   missing  no snippet has that shortcut
  //   loop     the snippet would bring itself back in, directly or round a circle
  //   deep     more than IMPORT_DEPTH snippets inside each other
  // `problems` says which, in plain words, for the editor to show its author.
  //
  // Text Blaze writes the same token with its own prefix ({import: /sig}); the
  // prefix in front of a shortcut is never part of the match, so both work.

  // How many snippets may sit inside each other below the one being used.
  var IMPORT_DEPTH = 5;

  function importRe() { return /\{\s*import\s*:\s*([^{}]*)\}/gi; }

  /** Whether a text holds a snippet inside it at all: the fast path. */
  function hasImports(text) {
    return /\{\s*import\s*:/i.test(String(text === null || text === undefined ? '' : text));
  }

  /**
   * A shortcut as it is compared: no prefix (::, /, ;), no settings after a
   * ';', no spaces, small letters. "::Sig", "/sig" and "sig" are one shortcut.
   */
  function bareShortcut(s) {
    return trim(String(s === null || s === undefined ? '' : s).split(';')[0])
      .replace(/^[^0-9a-zÀ-\uffff]+/i, '')
      .toLowerCase();
  }

  /** The imports written in a text, in order: { start, end, raw, shortcut }. */
  function importsIn(text) {
    var src = String(text === null || text === undefined ? '' : text);
    var out = [], re = importRe(), m;
    while ((m = re.exec(src)) !== null) {
      out.push({ start: m.index, end: m.index + m[0].length, raw: m[0], shortcut: trim(m[1].split(';')[0]) });
    }
    return out;
  }

  // The words for each problem, with the shortcut as the author wrote it.
  var IMPORT_TEXT = {
    missing: 'No snippet has the shortcut {s}, so nothing goes in its place.',
    loop: '{s} is left out: it would put itself inside itself again and again.',
    deep: '{s} is left out: snippets can go only ' + IMPORT_DEPTH + ' inside each other.'
  };

  function importProblemText(problem) {
    var words = problem && IMPORT_TEXT[problem.why];
    return words ? words.replace('{s}', problem.shortcut || '(no shortcut)') : '';
  }

  function escapeHtml(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  /**
   * Puts every {import:} in a text in place, and every import inside those.
   * @param {string} text
   * @param {function(string): ?{body: string, html: ?string, fieldCfg: ?Object, keys: ?string[]}} lookup
   *        the snippet a bare shortcut names, or null
   * @param {{ self?: string[], html?: boolean, depth?: number }} [opts]
   *        self: the shortcuts of the snippet being used, so it cannot take
   *        itself in; html: the text is a formatted layout, and what comes in
   *        is the other snippet's layout, or its text made safe for one
   * @returns {{ text: string, fieldCfg: Object, problems: Array, count: number }}
   */
  function inlineSnippets(text, lookup, opts) {
    var o = opts || {};
    var max = typeof o.depth === 'number' ? o.depth : IMPORT_DEPTH;
    var problems = [], seen = {}, fieldCfg = {}, count = 0;
    function problem(shortcut, why) {
      var id = why + ':' + bareShortcut(shortcut);
      if (seen[id]) return;
      seen[id] = true;
      problems.push({ shortcut: shortcut, why: why });
    }
    function walk(src, stack, depth) {
      return String(src).replace(importRe(), function(raw, arg) {
        var written = trim(String(arg).split(';')[0]);
        var key = bareShortcut(written);
        if (!key) { problem(written, 'missing'); return raw; }
        if (stack.indexOf(key) !== -1) { problem(written, 'loop'); return raw; }
        if (depth >= max) { problem(written, 'deep'); return raw; }
        var hit = typeof lookup === 'function' ? lookup(key) : null;
        if (!hit || typeof hit.body !== 'string') { problem(written, 'missing'); return raw; }
        count++;
        var cfg = hit.fieldCfg;
        if (cfg && typeof cfg === 'object') {
          for (var k in cfg) {
            if (Object.prototype.hasOwnProperty.call(cfg, k) && !(k in fieldCfg)) fieldCfg[k] = cfg[k];
          }
        }
        var keys = [key].concat((hit.keys || []).map(bareShortcut));
        var inner = o.html
          ? (hit.html ? hit.html : escapeHtml(hit.body).replace(/\r?\n/g, '<br>'))
          : hit.body;
        return walk(inner, stack.concat(keys), depth + 1);
      });
    }
    var self = (o.self || []).map(bareShortcut).filter(function(k) { return !!k; });
    var out = walk(text === null || text === undefined ? '' : text, self, 0);
    return { text: out, fieldCfg: fieldCfg, problems: problems, count: count };
  }

  // A row's text in a language: its own body for that language when it has
  // one, else its main body. Reads every surface's shape of a snippet row:
  // the extension's cache (shortcut, body, bodies, bodyHtml, bodiesHtml,
  // fieldCfg, lang), the database rows the phone reads (body_html,
  // bodies_html, field_cfg) and the dashboard's (triggers, content, language).
  function pickLang(map, lang) {
    if (!map || typeof map !== 'object' || !lang) return null;
    var want = String(lang).toUpperCase();
    for (var k in map) {
      if (Object.prototype.hasOwnProperty.call(map, k) && String(k).toUpperCase() === want &&
          typeof map[k] === 'string' && trim(map[k]) !== '') return map[k];
    }
    return null;
  }

  function rowShortcuts(row) {
    if (Array.isArray(row.triggers)) return row.triggers;
    return row.shortcut ? [row.shortcut] : [];
  }

  function rowEntry(row, lang) {
    var own = pickLang(row.bodies, lang);
    var body = own !== null ? own
      : (typeof row.body === 'string' ? row.body : (typeof row.content === 'string' ? row.content : ''));
    var html = pickLang(row.bodiesHtml || row.bodies_html, lang);
    if (html === null && own === null) html = row.bodyHtml || row.body_html || null;
    return {
      body: body,
      html: html || null,
      fieldCfg: row.fieldCfg || row.field_cfg || null,
      keys: rowShortcuts(row)
    };
  }

  /**
   * The lookup inlineSnippets reads, over a surface's own list of snippets.
   * Where two rows share a shortcut (one per language), the row in `lang` wins.
   */
  function snippetLookup(rows, lang) {
    var list = Array.isArray(rows) ? rows : [];
    var want = String(lang || '').toUpperCase();
    return function(key) {
      var first = null;
      for (var i = 0; i < list.length; i++) {
        var row = list[i];
        if (!row) continue;
        var names = rowShortcuts(row);
        var hit = false;
        for (var j = 0; j < names.length && !hit; j++) hit = bareShortcut(names[j]) === key;
        if (!hit) continue;
        var rowLang = String(row.lang || row.language || '').toUpperCase();
        if (!want || rowLang === want) return rowEntry(row, lang);
        if (!first) first = row;
      }
      return first ? rowEntry(first, lang) : null;
    };
  }

  /**
   * One snippet with every snippet inside it put in place: its text and, when
   * it has one, its formatted layout. What each fill surface calls before it
   * builds a form, copies or inserts.
   * @param {string} body
   * @param {?string} html   the formatted layout, or null
   * @param {Array} rows     the surface's list of snippets
   * @param {{ lang?: string, self?: string[] }} [opts]
   * @returns {{ body: string, html: ?string, fieldCfg: Object, problems: Array, changed: boolean }}
   */
  function inlineSnippet(body, html, rows, opts) {
    var o = opts || {};
    var text = body === null || body === undefined ? '' : String(body);
    var layout = html ? String(html) : null;
    if (!hasImports(text) && !hasImports(layout)) {
      return { body: text, html: layout, fieldCfg: {}, problems: [], changed: false };
    }
    var lookup = snippetLookup(rows, o.lang);
    var plain = inlineSnippets(text, lookup, { self: o.self });
    var rich = layout ? inlineSnippets(layout, lookup, { self: o.self, html: true }) : null;
    return {
      body: plain.text,
      html: rich ? rich.text : null,
      fieldCfg: plain.fieldCfg,
      problems: plain.problems,
      changed: plain.count > 0 || (!!rich && rich.count > 0)
    };
  }

  var API = {
    fillForm: fillForm,
    promptForm: promptForm,
    promptHasBlanks: promptHasBlanks,
    IMPORT_DEPTH: IMPORT_DEPTH,
    hasImports: hasImports,
    bareShortcut: bareShortcut,
    importsIn: importsIn,
    importProblemText: importProblemText,
    inlineSnippets: inlineSnippets,
    snippetLookup: snippetLookup,
    inlineSnippet: inlineSnippet,
    fieldTitle: fieldTitle,
    menuValue: menuValue,
    OTHER_PLACEHOLDER: OTHER_PLACEHOLDER,
    orderedMin: orderedMin,
    linkUrl: linkUrl,
    readFromPage: readFromPage,
    linkText: linkText,
    pictureText: pictureText,
    hasFormattedToken: hasFormattedToken,
    pictureCount: pictureCount,
    formattedNote: formattedNote,
    layoutFragment: layoutFragment,
    isEmailLayout: isEmailLayout,
    layoutDocument: layoutDocument,
    LAYOUT_BAR_TAGS: LAYOUT_BAR_TAGS,
    linkSummary: linkSummary,
    linkNote: linkNote,
    LINK_TEXT: LINK_TEXT,
    unfinished: unfinished,
    unfinishedText: unfinishedText,
    checksUnfinished: checksUnfinished,
    UNFINISHED_TEXT: UNFINISHED_TEXT,
    UNFINISHED_SHOWN: UNFINISHED_SHOWN,
    inferType: inferType,
    chooseLayout: chooseLayout,
    progress: progress,
    PROGRESS_THRESHOLD: PROGRESS_THRESHOLD,
    dayValue: dayValue,
    clockValue: clockValue,
    fixedShift: fixedShift,
    MINUTE_STEP: MINUTE_STEP,
    STEP_THRESHOLD: STEP_THRESHOLD
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = API;
  } else if (typeof define === 'function' && define.amd) {
    define(function() { return API; });
  } else {
    root.SBFillForm = API;
  }

}(typeof globalThis !== 'undefined' ? globalThis : typeof self !== 'undefined' ? self : this));
