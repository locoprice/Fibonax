// ── FIBONAX FORMULA ENGINE v2.62.12 ───────────────────────────
// Standalone module — no Chrome API dependencies.
// Shared by the Chrome extension (content script via the manifest, popup via
// popup.html) and the dashboard's live preview, which loads it from /extension/.
//
// Supported syntax:
//   {{VARIABLE_NAME}}          — placeholder (filled by user)
//   {{= EXPRESSION }}          — evaluated math formula
//   {= EXPRESSION}             — legacy single-brace formula
//   {var: NAME = EXPRESSION}   — local variable declaration
//   {time: FORMAT[; shift=+3D|next monday][; at=09:00][; from=FIELD]}  — automatic date
//   {formtext: name=VAR; default=X[; long=yes]}   (text input field; long=yes: several lines)
//   {formdate: name=VAR[; type=time][; format=DD/MM/YYYY]}  — date or time field
//   {formmenu: opt1,opt2; name=VAR[; default=opt1][; multiple=yes][; cols=N][; print=no][; other=Other]}  (dropdown field)
//     (print=no: the menu is asked and decides rules, but prints nothing itself)
//     (other=LABEL: one more choice, LABEL, whose typed text is the value)
//   {if: COND}...{elseif: COND}...{else}...{endif}  — conditional blocks
//   {gender: FIELD; m=Querido; f=Querida[; u=Hola][; lang=IT]}  — gendered word
//   {greeting[: lang=ES][; morning=…][; night=…]}  (greeting for the local time of day)
//   {seasonal}  (the sentence of the occasion in season today, or nothing: shared/season.js)
//   {amortization: principal=LOAN; rate=RATE; years=YEARS; frequency=FREQ}  (the schedule of a loan in equal payments)
//   {my: name | company | job title}  (from the account of whoever uses it: shared/my-details.js)
//   {cursor}  (prints nothing: where the caret lands once the text is in a field on a page)
//   {import: ::shortcut}  (another snippet's text, put in by shared/fill-form.js inlineSnippets
//                          before this engine runs; one that could not be put in prints nothing)
//   {button label="Text" [trim=yes|no|left|right]}CODE{/button}  — action button
//
// {button} renders in the fill form, never in the output. CODE is one or more
// `FIELD = expression` assignments, separated by newlines or ';', evaluated in
// order against the current field values when the button is clicked.
// `trim` drops horizontal whitespace plus at most one line break on the chosen
// side, so a button sitting on its own line leaves no blank line behind.
//
// Gendered greetings also inflect on their own: a word from the built-in
// dictionary (Querido, Estimado, Caro, Cher…) written directly before a name
// field agrees with that name — "Querido {NOMBRE}" prints "Querida Lucía".
//
// Math: +, -, *, /, parentheses, round(), floor(), ceil(), abs(), min(), max(),
//   avg(): the mean of its arguments
//   pow(X, N): X to the power N, which compound interest needs
//   round(X, N): N decimals like a spreadsheet's ROUND; a negative N rounds to
//     tens, hundreds. Every answer still prints with at most two decimals.
//   datespan(A, B, "inclusive"|"between")  — how long a range lasts, or
//     nothing at all when a date is missing or the end precedes the start
//   datetimediff(A, B, "calendar")  — whole days apart on a calendar, DST-safe
//   datetimediff(A, B, "day"|"hour"|"minute"|"second")  — elapsed time, may be fractional
// Comparisons in conditions: VAR = "value" / VAR != "value" (string);
//   VAR != "" (the field is filled); VAR contains "value" (string);
//   >, <, >=, <=, ==, != (numeric, operands evaluated as formulas)
// No eval() or Function() — CSP-safe recursive descent parser throughout.
// ─────────────────────────────────────────────────────────────────

(function(root) {
  'use strict';

  // ── WHITELISTED FUNCTION NAMES ──────────────────────────────────
  var FUNS = { round:1, floor:1, ceil:1, abs:1, min:1, max:1, avg:1, pow:1, datetimediff:1 };

  // ── DATE/TIME HELPERS ───────────────────────────────────────────
  function _pad(n) { return (n < 10 ? '0' : '') + n; }

  // ── DAY AND MONTH NAMES ─────────────────────────────────────────
  // The four languages {greeting} already speaks, for two jobs: printing a date
  // written out in words (the `long` format below), and reading one off a web
  // page (shared/fill-form.js, Fill from link). One table for both, so a month
  // the reader understands is a month the printer can write.
  //
  // Italian, Spanish and French write day and month names in lower case in the
  // middle of a sentence, so they are stored that way. Only `long` prints them:
  // `dddd` and `MMMM` stay English, because every snippet written before these
  // tables existed relied on that, and a date that changes language without
  // anyone asking is a regression, not a feature.
  //
  // MIRRORED in app/public/mobile/index.html (SB_DATE_WORDS), pinned by
  // scripts/check-snippets.js.
  var DATE_WORDS = {
    EN: {
      months: ['January', 'February', 'March', 'April', 'May', 'June', 'July',
               'August', 'September', 'October', 'November', 'December'],
      days: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
    },
    IT: {
      months: ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio',
               'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'],
      days: ['domenica', 'lunedì', 'martedì', 'mercoledì', 'giovedì', 'venerdì', 'sabato']
    },
    ES: {
      months: ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio',
               'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'],
      days: ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado']
    },
    FR: {
      months: ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet',
               'août', 'septembre', 'octobre', 'novembre', 'décembre'],
      days: ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi']
    }
  };

  // A snippet's language arrives as 'ES', 'es', 'es-ES' or '' (a Multi body).
  // Anything without a table reads as English, the same fallback {greeting}
  // uses, so a date never prints as nothing.
  function sbDateLang(lang) {
    var l = String(lang === null || lang === undefined ? '' : lang).slice(0, 2).toUpperCase();
    return Object.prototype.hasOwnProperty.call(DATE_WORDS, l) ? l : 'EN';
  }

  // A date written out the way each language writes it in running text:
  //   EN  Friday 9 October 2026
  //   IT  venerdì 9 ottobre 2026
  //   ES  viernes 9 de octubre de 2026
  //   FR  vendredi 9 octobre 2026   (and "1er" on the first of the month)
  function sbLongDate(d, lang) {
    if (!d || isNaN(d.getTime())) return '';
    var l = sbDateLang(lang), w = DATE_WORDS[l];
    var day = w.days[d.getDay()], month = w.months[d.getMonth()];
    var n = String(d.getDate()), y = String(d.getFullYear());
    if (l === 'ES') return day + ' ' + n + ' de ' + month + ' de ' + y;
    if (l === 'FR') return day + ' ' + (n === '1' ? '1er' : n) + ' ' + month + ' ' + y;
    return day + ' ' + n + ' ' + month + ' ' + y;
  }

  // The format name that prints sbLongDate. A word rather than a pattern of
  // letters, because no pattern fits all four languages: Spanish needs "de"
  // twice and French needs "1er". None of its four letters is a format letter,
  // so it passes through the substitution below untouched and is swapped for
  // the written-out date at the very end, after which no letter of "viernes"
  // or "sabato" can be mistaken for a second or an AM/PM marker.
  var LONG_FORMAT = 'long';

  function sbFormatDate(d, fmt, lang) {
    if (!d || isNaN(d.getTime())) return '';
    // MMMM and dddd stay English whatever the language: see DATE_WORDS.
    var M = DATE_WORDS.EN.months;
    var W = DATE_WORDS.EN.days;
    var hr12 = d.getHours() % 12; if (hr12 === 0) hr12 = 12;
    var tok = {
      YYYY: String(d.getFullYear()),
      YY:   String(d.getFullYear()).slice(-2),
      MMMM: M[d.getMonth()],
      MMM:  M[d.getMonth()].slice(0,3),
      MM:   _pad(d.getMonth()+1),
      DD:   _pad(d.getDate()),
      D:    String(d.getDate()),
      dddd: W[d.getDay()],
      ddd:  W[d.getDay()].slice(0,3),
      HH:   _pad(d.getHours()),
      H:    String(d.getHours()),
      hh:   _pad(hr12),
      h:    String(hr12),
      mm:   _pad(d.getMinutes()),
      m:    String(d.getMinutes()),
      ss:   _pad(d.getSeconds()),
      s:    String(d.getSeconds()),
      A:    d.getHours() < 12 ? 'AM' : 'PM',
      a:    d.getHours() < 12 ? 'am' : 'pm'
    };
    var order = ['YYYY','YY','MMMM','MMM','MM','DD','D','dddd','ddd','HH','hh','H','mm','m','ss','s','h','A','a'];
    var placeholders = {}, out = fmt;
    for (var i = 0; i < order.length; i++) {
      var p = '\x00' + i + '\x00';
      placeholders[p] = tok[order[i]];
      out = out.split(order[i]).join(p);
    }
    for (var k in placeholders) out = out.split(k).join(placeholders[k]);
    if (out.indexOf(LONG_FORMAT) !== -1) out = out.split(LONG_FORMAT).join(sbLongDate(d, lang));
    return out;
  }

  // ── SHIFTS ──────────────────────────────────────────────────────
  // A {time:} token moves off "now" in one of two ways, and both are spelled
  // into the same `shift=` attribute because both answer the same question:
  // which day is this message talking about.
  //
  //   shift=+3D            a fixed offset  — three days from now
  //   shift=next monday    an anchor       — whichever day that turns out to be
  //
  // One attribute rather than two, because they never compose: a date is either
  // counted forward or landed on, never both, and two attributes would need a
  // rule for what happens when someone writes both.
  var WEEKDAY_NAMES = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

  // The anchors a builder may offer, in the order it offers them. Closed on
  // purpose, like the date formats: an anchor the parser does not know leaves
  // the date on today, which is a wrong date rather than a visible error.
  var NAMED_SHIFTS = [
    'tomorrow',
    'yesterday',
    'next monday',
    'next tuesday',
    'next wednesday',
    'next thursday',
    'next friday',
    'next saturday',
    'next sunday',
    'start of month',
    'start of next month',
    'end of month',
    'end of next month'
  ];

  function _shiftKey(name) {
    return String(name === null || name === undefined ? '' : name)
      .toLowerCase().replace(/\s+/g, ' ').replace(/^ | $/g, '');
  }

  /**
   * An anchored shift. Returns a NEW date, or null when the name is not one of
   * NAMED_SHIFTS — the caller treats null as "no shift" rather than guessing.
   *
   * The clock is left exactly where it was. Which time of day an anchored date
   * carries is `at=`'s business, and a token that sets neither should print the
   * hour it was expanded at.
   */
  function sbNamedShift(d, name) {
    var key = _shiftKey(name);
    var out = new Date(d.getTime());
    if (key === 'tomorrow')  { out.setDate(out.getDate() + 1); return out; }
    if (key === 'yesterday') { out.setDate(out.getDate() - 1); return out; }
    if (key.slice(0, 5) === 'next ') {
      var want = WEEKDAY_NAMES.indexOf(key.slice(5));
      if (want === -1) return null;
      // Strictly after today. Written on a Monday, "next monday" means the one
      // a week away — nobody says it about the day they are standing in.
      var delta = (want - out.getDay() + 7) % 7;
      if (delta === 0) delta = 7;
      out.setDate(out.getDate() + delta);
      return out;
    }
    // setDate(1) BEFORE setMonth, and the two-argument setMonth for month ends:
    // both avoid the overflow that turns the 31st of January into the 3rd of
    // March when the target month is shorter.
    if (key === 'start of month')      { out.setDate(1); return out; }
    if (key === 'start of next month') { out.setDate(1); out.setMonth(out.getMonth() + 1); return out; }
    if (key === 'end of month')        { out.setMonth(out.getMonth() + 1, 0); return out; }
    if (key === 'end of next month')   { out.setMonth(out.getMonth() + 2, 0); return out; }
    return null;
  }

  // Case-insensitive since v3.15.0. It used to be case-sensitive, so a
  // hand-typed `shift=+1d` matched nothing and silently printed today — a wrong
  // date that looked exactly like a right one. `Mo` is tried before `M`, so
  // `+1mo` is a month and `+1m` a minute, as they always were.
  var FIXED_SHIFT_RE = /^([+-])\s*(\d+)\s*(Mo|M|H|D|W|Y)$/i;

  function sbApplyShift(d, shift) {
    if (!shift) return d;
    var raw = String(shift);
    var m = FIXED_SHIFT_RE.exec(raw.replace(/\s+/g, ''));
    if (m) {
      var sign = m[1] === '-' ? -1 : 1, n = parseInt(m[2], 10) * sign;
      var u = m[3].toLowerCase();
      var out = new Date(d.getTime());
      if (u === 'm')  out.setMinutes(out.getMinutes() + n);
      else if (u === 'h')  out.setHours(out.getHours() + n);
      else if (u === 'd')  out.setDate(out.getDate() + n);
      else if (u === 'w')  out.setDate(out.getDate() + n * 7);
      else if (u === 'mo') out.setMonth(out.getMonth() + n);
      else if (u === 'y')  out.setFullYear(out.getFullYear() + n);
      return out;
    }
    var named = sbNamedShift(d, raw);
    return named === null ? d : named;
  }

  // Whether `shift=` names something the parser will actually act on. The
  // builders ask before writing, so a token can never carry a shift that reads
  // as "today" once it expands.
  function sbShiftIsValid(shift) {
    var raw = String(shift === null || shift === undefined ? '' : shift);
    if (FIXED_SHIFT_RE.test(raw.replace(/\s+/g, ''))) return true;
    return sbNamedShift(new Date(), raw) !== null;
  }

  // ── ANCHORED TIME OF DAY ────────────────────────────────────────
  // `at=09:00` pins the clock after the shift has chosen the day, which is what
  // makes "tomorrow at 09:00" one token instead of a date and a typed time that
  // drift apart the first time somebody edits one of them.
  var AT_RE = /^(\d{1,2}):(\d{2})$/;

  function sbAtIsValid(at) {
    var m = AT_RE.exec(String(at === null || at === undefined ? '' : at).replace(/\s+/g, ''));
    return !!m && parseInt(m[1], 10) <= 23 && parseInt(m[2], 10) <= 59;
  }

  function sbApplyAt(d, at) {
    if (!sbAtIsValid(at)) return d;
    var m = AT_RE.exec(String(at).replace(/\s+/g, ''));
    var out = new Date(d.getTime());
    // Seconds and milliseconds go to zero too: an anchored time is a time
    // somebody chose, not that instant's leftovers.
    out.setHours(parseInt(m[1], 10), parseInt(m[2], 10), 0, 0);
    return out;
  }

  function sbParseUserDate(s) {
    if (s == null || s === '') return null;
    var str = String(s).replace(/^\s+|\s+$/g, '');
    var mt = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(str);
    if (mt) { var d = new Date(); d.setHours(+mt[1], +mt[2], +(mt[3]||0), 0); return d; }
    var md = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str);
    if (md) return new Date(+md[1], +md[2]-1, +md[3]);
    var mdt = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?/.exec(str);
    if (mdt) return new Date(+mdt[1], +mdt[2]-1, +mdt[3], +mdt[4], +mdt[5], +(mdt[6]||0));
    var dd = new Date(str);
    return isNaN(dd.getTime()) ? null : dd;
  }

  // `lang` is the body's language, which only the `long` format reads: an
  // {time: long} in a Spanish snippet prints "viernes 9 de octubre de 2026".
  function sbParseTimeToken(rest, vals, lang) {
    var parts = String(rest).split(';');
    var fmt = (parts[0] || '').replace(/^\s+|\s+$/g, '');
    var opts = {};
    for (var i = 1; i < parts.length; i++) {
      var eq = parts[i].indexOf('=');
      if (eq > -1) {
        var k = parts[i].slice(0, eq).replace(/^\s+|\s+$/g, '');
        var v = parts[i].slice(eq + 1).replace(/^\s+|\s+$/g, '');
        opts[k] = v;
      }
    }
    var base = null;
    if (opts.from && vals && vals[opts.from] !== undefined && vals[opts.from] !== '') {
      base = sbParseUserDate(vals[opts.from]);
    }
    if (!base || isNaN(base.getTime())) base = new Date();
    // Order is load-bearing: the shift picks the DAY, then `at` pins the CLOCK
    // on it. Reversed, "tomorrow at 09:00" would set nine o'clock today and
    // then add a day's worth of whatever hour it happened to be.
    if (opts.shift) base = sbApplyShift(base, opts.shift);
    if (opts.at) base = sbApplyAt(base, opts.at);
    return sbFormatDate(base, fmt || 'YYYY-MM-DD HH:mm', lang);
  }

  function sbDatetimeDiffUnitMs(unit) {
    var u = String(unit || '').toLowerCase();
    if (u === 'second' || u === 'seconds' || u === 's' || u === 'sec') return 1000;
    if (u === 'minute' || u === 'minutes' || u === 'min') return 60000;
    if (u === 'hour'   || u === 'hours'   || u === 'h')  return 3600000;
    if (u === 'day'    || u === 'days'    || u === 'd')   return 86400000;
    return 60000;
  }

  // ── CALENDAR-DAY DIFFERENCE ─────────────────────────────────────
  // How many dates apart two days are, counted on a calendar rather than on a
  // clock. `day` divides elapsed milliseconds, which is wrong twice over:
  //
  //   24 Oct 2026 to 26 Oct 2026, plain dates, Europe/Rome  ->  2.04
  //   1 Sep 15:00 to 3 Sep 11:00                            ->  1.83
  //
  // The first is the hour the clocks go back sitting inside the span; the
  // second is the time of day the operator happened to pick. Both printed a
  // fraction into a sentence that wanted a whole number, and flooring the
  // second one answers 1 where the calendar says 2.
  //
  // Comparing local Y/M/D through Date.UTC removes both: UTC has no DST, and
  // the clock is gone before the subtraction. `day` is untouched, so every
  // body already written keeps the answer it has always given.
  function sbCalendarDayDiff(a, b) {
    var ua = Date.UTC(a.getFullYear(), a.getMonth(), a.getDate());
    var ub = Date.UTC(b.getFullYear(), b.getMonth(), b.getDate());
    return Math.round((ub - ua) / 86400000);
  }

  function sbIsCalendarUnit(unit) {
    var u = String(unit || '').toLowerCase();
    return u === 'calendar' || u === 'calendarday' || u === 'calendardays' || u === 'cal';
  }

  function sbResolveDatetimeDiff(expr, vals) {
    var re = /datetimediff\s*\(\s*([A-Za-z_]\w*|"[^"]*"|'[^']*')\s*,\s*([A-Za-z_]\w*|"[^"]*"|'[^']*')\s*,\s*["']([^"']+)["']\s*\)/g;
    return String(expr).replace(re, function(_, a, b, unit) {
      function resolve(arg) {
        if (arg.charAt(0) === '"' || arg.charAt(0) === "'") return arg.slice(1, -1);
        return (vals && vals[arg] !== undefined) ? String(vals[arg]) : '';
      }
      var da = sbParseUserDate(resolve(a)), db = sbParseUserDate(resolve(b));
      if (!da || !db) return '0';
      if (sbIsCalendarUnit(unit)) return String(sbCalendarDayDiff(da, db));
      return String((db.getTime() - da.getTime()) / sbDatetimeDiffUnitMs(unit));
    });
  }

  // ── DATE SPAN ───────────────────────────────────────────────────
  // datespan(START, END, "inclusive"|"between") — how long a range lasts, or
  // no answer at all.
  //
  // datetimediff answers every question put to it, including the ones with no
  // sensible answer: an end before its start gives a negative, and a date
  // nobody filled in gives zero. Both printed into a quote looking deliberate
  // ("0 days and -1 nights"). A span is different from a difference precisely
  // here — a range that runs backwards is not a short range, it is not a range.
  //
  // So this one declines. `ok:false` travels up to evalFormula, which returns
  // null, and resolveBody prints nothing for a null formula. A visible gap in a
  // sentence is something the sender notices; a confident wrong number is not.
  //
  // datetimediff is deliberately left exactly as it was: a negative difference
  // is a legitimate answer to "how long since", and nothing already written
  // may move.
  var DATESPAN_RE = /datespan\s*\(\s*([A-Za-z_]\w*|"[^"]*"|'[^']*')\s*,\s*([A-Za-z_]\w*|"[^"]*"|'[^']*')\s*,\s*["']([^"']+)["']\s*\)/g;

  function sbResolveDateSpan(expr, vals) {
    var ok = true;
    var out = String(expr).replace(DATESPAN_RE, function(_, a, b, kind) {
      function resolve(arg) {
        if (arg.charAt(0) === '"' || arg.charAt(0) === "'") return arg.slice(1, -1);
        return (vals && vals[arg] !== undefined) ? String(vals[arg]) : '';
      }
      var da = sbParseUserDate(resolve(a)), db = sbParseUserDate(resolve(b));
      // Unanswered or unreadable: no span exists yet.
      if (!da || !db) { ok = false; return '0'; }
      var n = sbCalendarDayDiff(da, db);
      // Runs backwards: the operator picked the wrong way round.
      if (n < 0) { ok = false; return '0'; }
      return String(String(kind).toLowerCase() === 'between' ? n : n + 1);
    });
    return { expr: out, ok: ok };
  }

  // ── TIME-OF-DAY GREETINGS ───────────────────────────────────────
  // {greeting} opens a message with the right words for the hour it is sent, in
  // the language the snippet is written in. Four slots, read off the clock of
  // the machine sending it:
  //
  //   morning    05:00 to 11:59
  //   afternoon  12:00 to 17:59
  //   evening    18:00 to 21:59
  //   night      22:00 to 04:59
  //
  // Spanish says "Buenas noches" for both evening and night, and French says
  // "Bonjour" for both morning and afternoon. Those are the languages, not a
  // duplicated line.
  //
  // A language with no table falls back to English rather than printing
  // nothing, and any slot can be overridden inline. That is how a body
  // written in a language with no table still reads correctly:
  //   {greeting: morning=Guten Morgen; evening=Guten Abend; night=Gute Nacht}
  var GREETING_WORDS = {
    EN: { morning: 'Good morning', afternoon: 'Good afternoon',  evening: 'Good evening',  night: 'Good night' },
    IT: { morning: 'Buongiorno',   afternoon: 'Buon pomeriggio', evening: 'Buonasera',     night: 'Buona notte' },
    ES: { morning: 'Buenos días',  afternoon: 'Buenas tardes',   evening: 'Buenas noches', night: 'Buenas noches' },
    FR: { morning: 'Bonjour',      afternoon: 'Bonjour',         evening: 'Bonsoir',       night: 'Bonne nuit' }
  };
  var GREETING_SLOTS = ['morning', 'afternoon', 'evening', 'night'];

  function sbGreetingSlot(hour) {
    var h = Math.floor(Number(hour));
    if (!isFinite(h)) return 'night';
    if (h >= 5  && h < 12) return 'morning';
    if (h >= 12 && h < 18) return 'afternoon';
    if (h >= 18 && h < 22) return 'evening';
    return 'night';
  }

  /**
   * The greeting for an hour. Exported so the four thresholds are testable
   * without moving the clock. An override wins over the table for the slot it
   * names. One declared empty prints nothing, which is a real choice rather
   * than a missing value.
   */
  function sbGreetingText(hour, lang, overrides) {
    var slot = sbGreetingSlot(hour);
    if (overrides && Object.prototype.hasOwnProperty.call(overrides, slot)) {
      return String(overrides[slot]);
    }
    return (GREETING_WORDS[String(lang || '').toUpperCase()] || GREETING_WORDS.EN)[slot];
  }

  // Bare {greeting} or {greeting: …}, so a field named "greetings" stays a field.
  function _isGreetingHead(tokLow) {
    if (tokLow.slice(0, 8) !== 'greeting') return false;
    return tokLow.length === 8 || tokLow.charAt(8) === ':';
  }

  function _greetingRest(tok) {
    var c = tok.indexOf(':');
    return c === -1 ? '' : tok.slice(c + 1);
  }

  // {greeting[: lang=IT][; morning=…][; afternoon=…][; evening=…][; night=…]}
  // `lang` overrides the snippet's own language, which is what a mixed-language
  // body needs: every line in it shares one language setting.
  function sbResolveGreetingToken(rest, opts) {
    var parts = String(rest).split(';');
    var lang = '', overrides = {};
    for (var i = 0; i < parts.length; i++) {
      var eq = parts[i].indexOf('=');
      if (eq === -1) continue;
      var k = _sTrim(parts[i].slice(0, eq)).toLowerCase();
      var v = _sTrim(parts[i].slice(eq + 1));
      if (k === 'lang') lang = v;
      else if (GREETING_SLOTS.indexOf(k) !== -1) overrides[k] = v;
    }
    return sbGreetingText(new Date().getHours(), lang || (opts && opts.lang) || '', overrides);
  }

  // ── GENDER-AWARE GREETINGS ──────────────────────────────────────
  // Romance-language greetings agree with the reader: "Querido" for Marco,
  // "Querida" for Lucía. Gender resolves in three tiers:
  //   1. per-language override — ANDREA is masculine in IT, feminine in ES
  //   2. explicit name list    — CARMEN, VICENTE: no suffix rule reaches them
  //   3. suffix rule           — trailing -a feminine, -o masculine
  // An unresolved name returns '' and every caller then leaves the text alone.
  // Guessing wrong is worse than printing the wording the author already chose.

  function _sbNames(list, g, into) {
    var a = list.split(' ');
    for (var i = 0; i < a.length; i++) if (a[i]) into[a[i]] = g;
    return into;
  }

  var GENDER_BY_NAME = {};
  // Feminine — only names the suffix rule gets wrong or cannot judge.
  _sbNames('carmen isabel raquel beatriz ines dolores mercedes pilar esther ruth judith ' +
           'soledad caridad libertad milagros remedios lourdes nieves flor luz mar iris ' +
           'noemi rocio consuelo amparo socorro cleo margo ' +
           'irene beatrice alice adele agnese matilde penelope dafne cloe ester ' +
           'sophie marie julie claire elodie chloe zoe denise elise louise michelle ' +
           'danielle gabrielle isabelle estelle helene charlotte margot margaux renee ' +
           'mary jennifer elizabeth susan sarah karen nancy betty margaret ashley ' +
           'kimberly emily carol dorothy stephanie sharon kathleen amy shirley kathryn ' +
           'janet heather joyce kelly lauren evelyn megan cheryl hannah jacqueline ' +
           'frances ann anne teresa janice madison doris abigail grace amber marilyn ' +
           'beverly brittany rose kayla lily freya isla poppy daisy holly jade faith ' +
           'hope ingrid astrid kirsten karin miriam myriam jazmin yasmin gwen eileen ' +
           'maureen colleen noor nour hind lucy judy wendy tracy ivy molly sally ' +
           'leah beth meredith savannah norah rachel muriel mabel hazel april gail jill ' +
           'crystal agnes phyllis harriet violet bridget scarlett juliet colette ' +
           'eleanor ginger piper heidi naomi suri kristen imogen shannon alison allison ' +
           'catherine christine caroline adeline jasmine josephine geraldine madeline',
           'f', GENDER_BY_NAME);
  // Masculine — same principle, plus the -a endings the suffix rule would flip.
  _sbNames('jose felipe enrique vicente jaime dante cesare davide giuseppe salvatore ' +
           'ettore ercole rene herve clement maxime daniele gabriele emanuele ' +
           'luca mattia elia tobia battista geremia isaia zaccaria joshua elisha ezra ' +
           'mustafa hamza zakaria yahya musa issa borja aleksa kosta ilya misha dima ' +
           'kolya vanya nikola jonah ' +
           'james john robert michael william david richard joseph thomas charles ' +
           'christopher daniel matthew anthony mark donald steven paul andrew kenneth ' +
           'kevin brian george timothy ronald jason edward jeffrey ryan jacob gary ' +
           'nicholas eric jonathan stephen larry justin scott brandon benjamin samuel ' +
           'gregory alexander patrick frank raymond jack dennis jerry tyler aaron adam ' +
           'henry nathan douglas zachary peter kyle ethan walter jeremy christian keith ' +
           'roger terry gerald harold sean austin carl arthur lawrence dylan bryan ' +
           'billy joe bruce gabriel logan albert willie alan juan wayne elijah randy ' +
           'roy vincent ralph eugene russell bobby mason philip louis liam oliver harry ' +
           'oscar archie theo freddie alfie leo max tom ben luke finn felix hugo rory ' +
           'seth ivan igor oleg dmitri sergei viktor pavel andrei mikhail yuri boris ' +
           'ahmed mohamed mohammed muhammad ali omar hassan hussein khaled tarek amir ' +
           'samir karim rachid youssef ismail yusuf noah tony andy shawn',
           'm', GENDER_BY_NAME);
  // Genuinely unisex — 'x' forces "unknown" so nothing gets rewritten.
  _sbNames('alex sam chris jordan robin taylor morgan charlie jamie casey riley avery ' +
           'dana jesse kim lee pat sasha sacha nikita ariel marion camille dominique ' +
           'claude noel cruz alexis dani gabi yael eden quinn skyler rowan harper ' +
           'ale toni nico santi',
           'x', GENDER_BY_NAME);

  // Names whose gender flips with the language being written.
  var GENDER_BY_LANG = {
    andrea:  { IT:'m', ES:'f', PT:'f', FR:'f', EN:'f' },
    nicola:  { IT:'m', EN:'f' },
    simone:  { IT:'m', FR:'f', EN:'f' },
    michele: { IT:'m', EN:'f', FR:'f' },
    rosario: { IT:'m', ES:'f' },
    jean:    { FR:'m', EN:'f' }
  };

  function sbStripAccents(s) {
    return String(s)
      .replace(/[àáâãäå]/g, 'a').replace(/[èéêë]/g, 'e').replace(/[ìíîï]/g, 'i')
      .replace(/[òóôõö]/g, 'o').replace(/[ùúûü]/g, 'u')
      .replace(/ç/g, 'c').replace(/ñ/g, 'n');
  }

  // First token only, lowercased and stripped to bare letters: "Lucía Pérez" → "lucia".
  function sbNameKey(name) {
    var s = String(name == null ? '' : name).replace(/^\s+|\s+$/g, '');
    if (!s) return '';
    s = sbStripAccents(s.split(/[\s,;.]+/)[0].toLowerCase());
    return s.replace(/[^a-z]/g, '');
  }

  function sbNameGender(name, lang) {
    var key = sbNameKey(name);
    if (key.length < 2) return '';
    var byLang = GENDER_BY_LANG[key];
    if (byLang) return byLang[String(lang || '').toUpperCase()] || '';
    var known = GENDER_BY_NAME[key];
    if (known) return known === 'x' ? '' : known;
    var last = key.charAt(key.length - 1);
    if (last === 'a') return 'f';
    if (last === 'o') return 'm';
    return '';
  }

  // ── GENDERED WORD DICTIONARY ────────────────────────────────────
  // Closed list of address terms only — never general prose. Keys are
  // accent-stripped and lowercase; both forms map to the same pair so a body
  // written either way lands on the right one. `lang` disambiguates the name.
  var GENDER_WORDS = {};
  function _sbPair(m, f, lang) {
    var pair = { m: m, f: f, lang: lang };
    GENDER_WORDS[sbStripAccents(m.toLowerCase())] = pair;
    GENDER_WORDS[sbStripAccents(f.toLowerCase())] = pair;
  }
  _sbPair('querido', 'querida', 'ES');
  _sbPair('estimado', 'estimada', 'ES');
  _sbPair('apreciado', 'apreciada', 'ES');
  _sbPair('distinguido', 'distinguida', 'ES');
  _sbPair('bienvenido', 'bienvenida', 'ES');
  _sbPair('encantado', 'encantada', 'ES');
  _sbPair('amigo', 'amiga', 'ES');
  _sbPair('prezado', 'prezada', 'PT');
  _sbPair('caro', 'cara', 'IT');
  _sbPair('carissimo', 'carissima', 'IT');
  _sbPair('gentilissimo', 'gentilissima', 'IT');
  _sbPair('benvenuto', 'benvenuta', 'IT');
  _sbPair('stimato', 'stimata', 'IT');
  _sbPair('amico', 'amica', 'IT');
  _sbPair('cher', 'chère', 'FR');
  _sbPair('bienvenu', 'bienvenue', 'FR');

  var _SB_LETTER = 'A-Za-zÀ-ÖØ-öø-ÿ';
  var _SB_TAIL_RE = new RegExp('([' + _SB_LETTER + ']+)([^' + _SB_LETTER + ']{0,3})$');

  function sbMatchCase(src, target) {
    if (src === src.toUpperCase() && src !== src.toLowerCase()) return target.toUpperCase();
    if (src.charAt(0) === src.charAt(0).toUpperCase()) return target.charAt(0).toUpperCase() + target.slice(1);
    return target;
  }

  // Re-inflects the greeting word already emitted at the tail of `out` to agree
  // with `value`, the field about to be appended. No-ops unless the tail word is
  // in the dictionary AND the value resolves to a known gender — so a date, an
  // amount, or an unrecognised name all leave the authored wording intact.
  // `lock` is the offset of text a {gender:} token wrote. Anything at or past it
  // was chosen explicitly by the author, so auto-inflection keeps its hands off.
  function sbInflectGreeting(out, value, lock) {
    if (!out) return out;
    var m = _SB_TAIL_RE.exec(out);
    if (!m || !/^[\s,:;]*$/.test(m[2])) return out;
    var start = out.length - m[0].length;
    if (lock >= 0 && start >= lock) return out;
    var pair = GENDER_WORDS[sbStripAccents(m[1].toLowerCase())];
    if (!pair) return out;
    var g = sbNameGender(value, pair.lang);
    if (!g) return out;
    return out.slice(0, start) + sbMatchCase(m[1], g === 'f' ? pair.f : pair.m) + m[2];
  }

  // Appends a resolved field value, inflecting any greeting word ahead of it.
  // `html` escapes the value for a formatted layout; the greeting is still
  // inflected from the value as typed, across the tags that open around the
  // value ("Querido <b>{NAME}</b>").
  function sbEmitValue(out, value, lock, html) {
    // A stray space at either end of what was typed (a phone keyboard adds one
    // after a suggested word) would print as "Eric , hello".
    var s = String(value).replace(/^\s+|\s+$/g, '');
    if (!html) return sbInflectGreeting(out, s, lock) + s;
    var tags = /(?:<[^>]*>)+$/.exec(out);
    var cut = tags ? tags.index : out.length;
    // A long text field holds several lines, and a layout only breaks a line
    // where a tag says so.
    return sbInflectGreeting(out.slice(0, cut), s, lock) + out.slice(cut) +
      sbEscapeHtml(s).replace(/\r\n?|\n/g, '<br>');
  }

  // ── FORMATTED LAYOUT ────────────────────────────────────────────
  // A snippet's layout (docs/FORMATTED_SNIPPETS_DESIGN.md) is resolved with
  // `opts.html`. Every value printed into it is escaped, so text typed into a
  // field or read from a web page stays text and can never become markup.
  function sbEscapeHtml(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  // What a value prints as: escaped inside a layout, as it is everywhere else.
  function _sbOut(value, html) {
    return html ? sbEscapeHtml(value) : String(value);
  }

  // ── PICTURES ────────────────────────────────────────────────────
  // {picture: src=https://…; alt=Company logo; size=small}
  // A picture shows where formatted text can go (an email, a Copy pasted into
  // one) and is left out of plain text, with the line it stands on. Only an
  // https address is a picture: anything else prints nothing anywhere.
  //
  // MIRRORED in app/public/mobile/index.html (sbParsePicture, sbPictureHtml)
  // and app/src/lib/pictureToken.ts. scripts/check-snippets.js pins the phone.
  var PICTURE_SIZES = { small: 160, medium: 320, full: 600 };
  var PICTURE_SRC_RE = /^https:\/\/[^\s"'<>{};\\]+$/i;

  function _isPictureHead(tokLow) { return tokLow.slice(0, 8) === 'picture:'; }

  function sbParsePicture(rest) {
    var p = { src: '', alt: '', size: 'medium' };
    var parts = String(rest).split(';');
    for (var i = 0; i < parts.length; i++) {
      var eq = parts[i].indexOf('=');
      if (eq === -1) continue;
      var k = _sTrim(parts[i].slice(0, eq)).toLowerCase();
      var v = _sTrim(parts[i].slice(eq + 1));
      if (k === 'src') p.src = PICTURE_SRC_RE.test(v) ? v : '';
      else if (k === 'alt') p.alt = v;
      else if (k === 'size' && Object.prototype.hasOwnProperty.call(PICTURE_SIZES, v.toLowerCase())) p.size = v.toLowerCase();
    }
    return p;
  }

  // The picture as it goes into an email. Its width is an attribute as well as
  // a style: Outlook reads only the attribute.
  function sbPictureHtml(p) {
    if (!p || !PICTURE_SRC_RE.test(p.src || '')) return '';
    var w = PICTURE_SIZES[p.size] || PICTURE_SIZES.medium;
    var attr = function(s) { return sbEscapeHtml(s).replace(/"/g, '&quot;'); };
    return '<img src="' + attr(p.src) + '" alt="' + attr(p.alt || '') + '" width="' + w +
      '" style="width:' + w + 'px;max-width:100%;height:auto;border:0">';
  }

  // The token the editor writes. ';', braces and line breaks would end a
  // setting or the token, so the description loses them.
  function buildPictureToken(cfg) {
    var c = cfg || {};
    var alt = _sTrim(String(c.alt || '').replace(/[;{}\r\n]/g, ' ').replace(/\s+/g, ' '));
    var size = Object.prototype.hasOwnProperty.call(PICTURE_SIZES, c.size) ? c.size : 'medium';
    return '{picture: src=' + String(c.src || '') + (alt ? '; alt=' + alt : '') + '; size=' + size + '}';
  }

  // A token that prints nothing and stands alone on its line takes the line
  // with it, so no empty line is left where it sat. `i` is just past the token.
  function _dropOwnLine(out, body, i) {
    var before = /(^|\n)[ \t]*$/.exec(out);
    var after = /^[ \t]*(\r?\n|$)/.exec(body.slice(i));
    if (before && after) {
      out = out.slice(0, out.length - (before[0].length - before[1].length));
      i += after[0].length;
      // Last line of the text: the break before it goes instead.
      if (after[1] === '' && before[1] === '\n') out = out.slice(0, -1);
    }
    return { out: out, i: i };
  }

  // ── SEASONAL LINE ───────────────────────────────────────────────
  // {seasonal} prints the sentence of the occasion in season today ("Merry
  // Christmas."), and nothing for the rest of the year. Which occasion, and
  // its words, are decided in shared/season.js from the person's calendar;
  // this only asks. `opts.seasonal` is the answer when the caller already has
  // it (a fill form, where the line can be left out this once: ''). Without
  // it the page's own SBSeason is asked, so every place that resolves a body
  // prints the line without being told to. A page without SBSeason prints
  // nothing.
  //
  // MIRRORED in app/public/mobile/index.html (sbIsSeasonalHead, sbSeasonalText,
  // sbDropQuietLine, sbDropQuietLineHtml), pinned by scripts/check-snippets.js.
  function _isSeasonalHead(tokLow) { return tokLow === 'seasonal'; }

  function sbSeasonalText(opts) {
    if (opts && typeof opts.seasonal === 'string') return opts.seasonal;
    var S = root.SBSeason;
    return S && typeof S.currentLine === 'function' ? String(S.currentLine((opts && opts.lang) || '') || '') : '';
  }

  // ── CURSOR POSITION ─────────────────────────────────────────────
  // {cursor} marks where the caret lands once the text is in a field on a
  // page. It prints nothing, on every surface, and keeps the line it stands
  // on: an empty line is often exactly where the person types next.
  //
  // A surface that can place a caret asks where the mark stood by passing
  // `opts.cursorMark` (CURSOR_MARK): the first {cursor} prints it, any other
  // prints nothing, and sbSplitCursor takes it out again and says where it
  // was. Everywhere else the option is absent and the text is clean.
  //
  // MIRRORED in app/public/mobile/index.html (sbIsCursorHead), where it only
  // prints nothing: the phone copies text and has no caret to place.
  function _isCursorHead(tokLow) { return tokLow === 'cursor'; }

  // ── SNIPPET INSIDE A SNIPPET ────────────────────────────────────
  // {import: ::shortcut} stands for another snippet's whole text. It is put in
  // BEFORE this engine sees the body (shared/fill-form.js, inlineSnippets),
  // because only the surface knows the library. What reaches the engine is an
  // import that could not be put in: no snippet with that shortcut, one that
  // would bring itself back in, or one nested too deep. It prints nothing, is
  // never a field, and alone on its line takes the line along, like {seasonal}.
  //
  // MIRRORED in app/public/mobile/index.html (sbIsImportHead), pinned by
  // scripts/check-snippets.js.
  function _isImportHead(tokLow) { return /^import\s*:/.test(tokLow); }

  // A private-use character: never typed, never in a body, printed by no font.
  var CURSOR_MARK = String.fromCharCode(0xE000);

  /**
   * A resolved text without its cursor mark, and where the mark stood.
   * @param {string} text  what resolveBody returned with `cursorMark` set
   * @returns {{ text: string, at: number }}  `at` is -1 when there was no mark
   */
  function sbSplitCursor(text) {
    var s = String(text === null || text === undefined ? '' : text);
    var at = s.indexOf(CURSOR_MARK);
    return { text: at === -1 ? s : s.split(CURSOR_MARK).join(''), at: at };
  }

  // ── YOUR DETAILS ────────────────────────────────────────────────
  // {my: name}, {my: company}, {my: job title} print what the account of the
  // person using the snippet holds, decided in shared/my-details.js (the page's
  // own SBMyDetails). A detail the account does not hold prints nothing and,
  // like the seasonal line, leaves no empty line behind.
  //
  // MIRRORED in app/public/mobile/index.html (sbIsMyHead, sbMyText), pinned by
  // scripts/check-snippets.js.
  function _isMyHead(tokLow) { return /^my\s*:/.test(tokLow); }

  function sbMyText(tok) {
    var D = root.SBMyDetails;
    return D && typeof D.value === 'function' ? String(D.value(D.wordOf(tok)) || '') : '';
  }

  // ── LOAN AMORTIZATION ───────────────────────────────────────────
  // {amortization: principal=LOAN; rate=RATE; years=YEARS; frequency=FREQ}
  // prints the schedule of a loan repaid in equal payments: one line a period
  // with the payment, the interest, the part of the loan repaid and what is
  // still owed. Each name is a field declared elsewhere in the body. The rate is
  // a percent a year; the frequency is a number of payments a year, or one of
  // the words below.
  //
  //   i = rate / 100 / k      n = years * k      R = C * i / (1 - (1 + i)^-n)
  //
  // Money is kept in cents: each line's interest is rounded, and the last line
  // repays whatever is left, so the balance closes at exactly 0.00 whatever
  // the rounding did on the way. An input that cannot give a schedule (empty,
  // not a number, a loan or a term of 0 or less, a rate of 0 or less, a term
  // that is not a whole number of payments) prints one plain sentence saying
  // which, never NaN or Infinity.
  //
  // MIRRORED in app/public/mobile/index.html (sbIsAmortizationHead,
  // sbAmortization, sbAmortizationText), pinned by scripts/check-snippets.js.
  var AMORT_MAX_PAYMENTS = 1200;
  var AMORT_FREQUENCIES = {
    yearly: 1, annual: 1, annually: 1, 'once a year': 1,
    'twice a year': 2, 'half-yearly': 2, 'semi-annual': 2, semiannual: 2, 'semi-annually': 2,
    quarterly: 4, 'every 3 months': 4,
    monthly: 12
  };
  // What each figure is called. Text names every figure on its line, since a
  // chat has no columns to line up; a formatted text gets a table, drawn with
  // inline styles because an email keeps nothing else.
  var AMORT_LABELS = ['Period', 'Payment', 'Interest', 'Principal repaid', 'Remaining balance'];
  var AMORT_CELL = 'border:1px solid #cccccc;padding:4px 10px;text-align:right';

  function _isAmortizationHead(tokLow) { return /^amortization\s*:/.test(tokLow); }

  function _amortSettings(tok) {
    var out = { principal: '', rate: '', years: '', frequency: '' };
    var parts = tok.slice(tok.indexOf(':') + 1).split(';');
    for (var i = 0; i < parts.length; i++) {
      var eq = parts[i].indexOf('=');
      if (eq === -1) continue;
      var k = _sTrim(parts[i].slice(0, eq)).toLowerCase();
      if (Object.prototype.hasOwnProperty.call(out, k)) out[k] = _sTrim(parts[i].slice(eq + 1));
    }
    return out;
  }

  function _amortRound(x) { return Math.round(x * 100) / 100; }

  // The schedule for plain numbers: { ok: true, payment, rows } or { ok: false,
  // error }. Each row holds the five figures of the header, already in cents.
  function sbAmortization(principal, ratePercent, years, perYear) {
    var C = principal, t = years, k = perYear, r = ratePercent;
    if (!(C > 0)) return { ok: false, error: 'the loan amount must be above 0.' };
    if (!(t > 0)) return { ok: false, error: 'the years must be above 0.' };
    if (!(r > 0)) return { ok: false, error: 'the rate must be above 0%. A loan with no interest has nothing to split.' };
    if (!(k > 0) || Math.round(k) !== k) return { ok: false, error: 'the payments a year must be a whole number above 0.' };
    var nRaw = t * k, n = Math.round(nRaw);
    if (Math.abs(nRaw - n) > 1e-9 || n < 1) {
      return { ok: false, error: 'the years times the payments a year must be a whole number of payments.' };
    }
    if (n > AMORT_MAX_PAYMENTS) {
      return { ok: false, error: 'that is ' + n + ' payments. The most is ' + AMORT_MAX_PAYMENTS + '.' };
    }
    var i = r / 100 / k;
    var R = _amortRound(C * i / (1 - Math.pow(1 + i, -n)));
    if (!isFinite(R) || !(R > 0)) return { ok: false, error: 'these numbers are too large or too small to work out.' };
    var rows = [], balance = _amortRound(C);
    for (var p = 1; p <= n; p++) {
      var interest = _amortRound(balance * i), repaid, payment;
      if (p === n) {
        repaid = balance;
        payment = _amortRound(repaid + interest);
        balance = 0;
      } else {
        payment = R;
        repaid = _amortRound(R - interest);
        balance = _amortRound(balance - repaid);
      }
      rows.push([p, payment, interest, repaid, balance]);
    }
    return { ok: true, payment: R, rows: rows };
  }

  function _amortFrequency(raw) {
    var s = _sTrim(raw === undefined || raw === null ? '' : raw).toLowerCase();
    if (s === '') return null;
    if (Object.prototype.hasOwnProperty.call(AMORT_FREQUENCIES, s)) return AMORT_FREQUENCIES[s];
    var n = sbToNumber(s);
    return n === null ? null : n;
  }

  // A value the schedule reads: null when the box is empty, NaN when it is not a number.
  function _amortInput(vals, name) {
    var raw = name ? vals[name] : undefined;
    if (raw === undefined || raw === null || _sTrim(raw) === '') return null;
    var n = sbToNumber(raw);
    return n === null ? NaN : n;
  }

  // The schedule as text for the token `tok`, read against `vals`. An error
  // is one line starting "Amortization:". `html` prints a real table.
  function sbAmortizationText(tok, vals, html) {
    var st = _amortSettings(tok), fixed = function(n) { return n.toFixed(2); };
    var named = [['principal', 'the loan amount'], ['years', 'the years'], ['rate', 'the interest rate']];
    var nums = {};
    for (var j = 0; j < named.length; j++) {
      var v = _amortInput(vals, st[named[j][0]]);
      if (v === null) return 'Amortization: enter ' + named[j][1] + '.';
      if (v !== v) return 'Amortization: enter a number for ' + named[j][1] + '.';
      nums[named[j][0]] = v;
    }
    var k = _amortFrequency(st.frequency ? vals[st.frequency] : '');
    if (k === null) return 'Amortization: pick how often the payments are made.';
    var res = sbAmortization(nums.principal, nums.rate, nums.years, k);
    if (!res.ok) return 'Amortization: ' + res.error;
    var rows = res.rows.map(function(row) {
      return row.map(function(n, c) { return c === 0 ? String(n) : fixed(n); });
    });
    if (html) {
      var line = function(cells, tag) {
        return '<tr>' + cells.map(function(cell) {
          return '<' + tag + ' style="' + AMORT_CELL + '">' + cell + '</' + tag + '>';
        }).join('') + '</tr>';
      };
      return '<table style="border-collapse:collapse"><thead>' + line(AMORT_LABELS, 'th') + '</thead><tbody>' +
        rows.map(function(cells) { return line(cells, 'td'); }).join('') + '</tbody></table>';
    }
    return rows.map(function(cells) {
      return AMORT_LABELS[0] + ' ' + cells[0] + ': ' + cells.slice(1).map(function(cell, c) {
        return AMORT_LABELS[c + 1] + ' ' + cell;
      }).join(' | ');
    }).join('\n');
  }

  // A token that prints nothing leaves no trace. Alone on its line, the line goes
  // (as _dropOwnLine), and so does the gap it would leave: a line that stood
  // between two empty lines takes one of them along, and so does one that
  // stood between an empty line and either end of the whole text (`edges`,
  // false inside an {if:} branch, whose ends are not the text's). Inside a
  // sentence, the space that set it apart from its neighbour goes instead.
  function _dropQuietLine(out, body, i, edges) {
    var rest = body.slice(i);
    var tail = /^[ \t]*(\r?\n|$)/.exec(rest);
    if (!(/(^|\n)[ \t]*$/.test(out) && tail)) {
      // Before a line end or a full stop, comma and the like, the space in
      // front of it goes: "and {my: job title}." reads "and.", not "and .".
      if (tail || /^[.,;:!?)]/.test(rest)) out = out.replace(/[ \t]+$/, '');
      else if (/(^|[ \t\n])$/.test(out)) i += /^[ \t]*/.exec(rest)[0].length;
      return { out: out, i: i };
    }
    var own = _dropOwnLine(out, body, i);
    out = own.out; i = own.i;
    if (tail[1] === '') {
      // It was the last line: an empty line now ending the text goes too.
      if (edges) out = out.replace(/\r?\n[ \t]*$/, '');
      return { out: out, i: i };
    }
    rest = body.slice(i);
    var prevEmpty = /(^|\n)[ \t]*\r?\n$/.test(out);
    var next = /^[ \t]*\r?\n/.exec(rest);
    if (next && (prevEmpty || (edges && out === ''))) i += next[0].length;
    else if (edges && prevEmpty && /^[ \t]*$/.test(rest)) out = out.replace(/[ \t]*\r?\n$/, '');
    return { out: out, i: i };
  }

  // The same inside a layout, where a line is a <div> (or a list item) and an
  // empty line is <div><br></div>. Any other shape keeps its markup: the line
  // then prints nothing, and that is all.
  var _QUIET_OPEN_RE = /<(div|li)>(?:<(?:b|i|u|span)\b[^>]*>)*$/;
  var _EMPTY_LINE_HTML = '<div><br></div>';

  function _dropQuietLineHtml(out, body, i, edges) {
    var open = _QUIET_OPEN_RE.exec(out);
    if (!open) return { out: out, i: i };
    var close = new RegExp('^(?:</(?:b|i|u|span)>)*</' + open[1] + '>').exec(body.slice(i));
    if (!close) return { out: out, i: i };
    out = out.slice(0, open.index);
    i += close[0].length;
    if (open[1] !== 'div') return { out: out, i: i };
    var rest = body.slice(i), n = _EMPTY_LINE_HTML.length;
    var prevEmpty = out.slice(-n) === _EMPTY_LINE_HTML;
    if (rest.slice(0, n) === _EMPTY_LINE_HTML && (prevEmpty || (edges && out === ''))) i += n;
    else if (edges && prevEmpty && rest === '') out = out.slice(0, -n);
    return { out: out, i: i };
  }

  var _HTML_PART_RE =/(<[^>]*>|&(?:#[0-9]+|#[xX][0-9a-fA-F]+|[A-Za-z][A-Za-z0-9]*);)/;
  var _HTML_NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
  // Formatting that sits inside a line of text. Any other tag (a line break, a
  // cell, a paragraph) separates the words on either side of it.
  var _HTML_INLINE_RE = /^<\/?(?:a|b|strong|i|em|u|s|span|font|small|sub|sup|mark|code)\b/i;

  // The character an entity stands for, or '' for a name this table does not
  // know (that entity is kept as it is).
  function _sbEntityChar(ent) {
    var name = ent.slice(1, -1);
    if (name.charAt(0) === '#') {
      var code = /^#[xX]/.test(name) ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      return (code > 0 && code <= 0x10FFFF) ? String.fromCodePoint(code) : '';
    }
    return Object.prototype.hasOwnProperty.call(_HTML_NAMED, name) ? _HTML_NAMED[name] : '';
  }

  // {case:} inside a layout changes the letters of the text, never a tag or an
  // entity. The text is cased as one run, so a sentence that a <b> splits
  // still reads as one sentence; a tag that separates words (a line break, a
  // cell) is cased as a line break. A mode that changes the length of the text
  // (ß in capitals) is applied to each run of text on its own instead.
  function _applyCaseModeHtml(s, mode, lang) {
    if (!s || !mode) return s;
    var parts = String(s).split(_HTML_PART_RE), text = '', marks = [], i, ch;
    for (i = 0; i < parts.length; i++) {
      if (i % 2 === 0) { text += parts[i]; continue; }
      ch = parts[i].charAt(0) === '&' ? _sbEntityChar(parts[i]) : '';
      if (ch) { text += ch; continue; }
      var gap = parts[i].charAt(0) === '<' && !_HTML_INLINE_RE.test(parts[i]);
      marks.push({ at: text.length, tag: parts[i], gap: gap });
      if (gap) text += '\n';
    }
    var cased = _applyCaseMode(text, mode, lang);
    if (cased.length !== text.length) {
      return parts.map(function(p, k) {
        return k % 2 ? p : sbEscapeHtml(_applyCaseMode(p, mode, lang));
      }).join('');
    }
    var out = '', pos = 0;
    for (i = 0; i < marks.length; i++) {
      out += sbEscapeHtml(cased.slice(pos, marks[i].at)) + marks[i].tag;
      pos = marks[i].at + (marks[i].gap ? 1 : 0);
    }
    return out + sbEscapeHtml(cased.slice(pos));
  }

  // {gender: FIELD; m=Querido; f=Querida[; u=Hola][; lang=IT]}
  // `u` is the fallback when the name is unknown or unisex; it defaults to the
  // masculine form, which is the unmarked one in every language here.
  function sbResolveGenderToken(rest, vals, opts) {
    var parts = String(rest).split(';');
    var field = parts[0].replace(/^\s+|\s+$/g, '');
    var cfg = { m: '', f: '', u: null, lang: '' };
    for (var i = 1; i < parts.length; i++) {
      var eq = parts[i].indexOf('=');
      if (eq === -1) continue;
      var k = parts[i].slice(0, eq).replace(/^\s+|\s+$/g, '').toLowerCase();
      if (k !== 'm' && k !== 'f' && k !== 'u' && k !== 'lang') continue;
      cfg[k] = parts[i].slice(eq + 1).replace(/^\s+|\s+$/g, '');
    }
    var val = (vals && vals[field] !== undefined && vals[field] !== null) ? String(vals[field]) : '';
    var g = sbNameGender(val, cfg.lang || (opts && opts.lang) || '');
    if (g === 'f') return cfg.f;
    if (g === 'm') return cfg.m;
    return cfg.u !== null ? cfg.u : cfg.m;
  }

  // Field name a {gender:} token reads, so the overlay still prompts for it.
  function sbGenderTokenField(rest) {
    var f = String(rest).split(';')[0].replace(/^\s+|\s+$/g, '');
    return /^[A-Za-z_][A-Za-z0-9_]*$/.test(f) ? f : '';
  }

  // round(X, N): N decimals, a fraction of N is dropped, and a negative N rounds
  // to tens and hundreds. Clamped to ±10 so a typo cannot overflow Math.pow.
  // MIRRORED in app/public/mobile/index.html (sbRoundTo).
  function _roundTo(x, n) {
    if (!isFinite(n)) return NaN;
    var d = n < 0 ? Math.ceil(n) : Math.floor(n);
    if (d > 10) d = 10;
    if (d < -10) d = -10;
    var p = Math.pow(10, d);
    return Math.round(x * p) / p;
  }

  // ── SAFE MATH EVALUATOR ─────────────────────────────────────────
  // Recursive descent — no eval(), no Function(). CSP-safe.
  function safeEval(expr) {
    var pos = 0;
    var str = expr.replace(/\s+/g, '');

    function parseExpr() {
      var left = parseTerm();
      while (pos < str.length && (str[pos] === '+' || str[pos] === '-')) {
        var op = str[pos++];
        var right = parseTerm();
        left = op === '+' ? left + right : left - right;
      }
      return left;
    }

    function parseTerm() {
      var left = parseFactor();
      while (pos < str.length && (str[pos] === '*' || str[pos] === '/')) {
        var op = str[pos++];
        var right = parseFactor();
        left = op === '*' ? left * right : left / right;
      }
      return left;
    }

    function parseFactor() {
      if (str[pos] === '-') { pos++; return -parseFactor(); }
      if (str[pos] === '+') { pos++; return parseFactor(); }
      var fnMatch = str.slice(pos).match(/^(round|floor|ceil|abs|min|max|avg|pow)\(/);
      if (fnMatch) {
        var fn = fnMatch[1];
        pos += fn.length + 1;
        var args = parseArgs();
        if (str[pos] === ')') pos++;
        // The second argument used to be read and dropped, so round(X, 1)
        // printed a whole number with no sign anything was wrong.
        if (fn === 'round') return args.length > 1 ? _roundTo(args[0], args[1]) : Math.round(args[0]);
        if (fn === 'avg') {
          var sum = 0;
          for (var ai = 0; ai < args.length; ai++) sum += args[ai];
          return sum / args.length;
        }
        if (fn === 'floor') return Math.floor(args[0]);
        if (fn === 'ceil')  return Math.ceil(args[0]);
        if (fn === 'abs')   return Math.abs(args[0]);
        if (fn === 'min')   return Math.min.apply(null, args);
        if (fn === 'max')   return Math.max.apply(null, args);
        if (fn === 'pow')   return Math.pow(args[0], args[1]);
      }
      if (str[pos] === '(') {
        pos++;
        var val = parseExpr();
        if (str[pos] === ')') pos++;
        return val;
      }
      var numStr = '';
      while (pos < str.length && (str[pos] >= '0' && str[pos] <= '9' || str[pos] === '.')) {
        numStr += str[pos++];
      }
      if (numStr === '') return NaN;
      return parseFloat(numStr);
    }

    function parseArgs() {
      var args = [parseExpr()];
      while (str[pos] === ',') { pos++; args.push(parseExpr()); }
      return args;
    }

    var result = parseExpr();
    return pos === str.length ? result : NaN;
  }

  // ── NUMERIC VALUE READER ────────────────────────────────────────
  // Every surface hands a formula the raw string an operator typed, so this is
  // the single place where a typed value becomes a number.
  //
  // parseFloat cannot do this job: parseFloat("1.200,50") is 1.2 — not an
  // error, a plausible and completely wrong number — and that is exactly the
  // shape Fibonax's operators write.
  //
  //   absent, empty        0        "not answered" is not a wrong answer
  //   "1200.5"             1200.5
  //   "1.200,50"           1200.5   both separators present: the LAST is decimal
  //   "1,200.50"           1200.5
  //   "1.200.000"          1200000  a separator used twice is grouping
  //   "1.500", "1,500"     1500     one mark, then exactly three digits: thousands
  //   "1,5", "12.50"       1.5 12.5 one mark, then one, two or four+ digits: decimal
  //   "0.125", "1234.567"  decimal  a leading 0, or four digits before the mark
  //   "€1.200", "abc"      null     present, but not a number
  //
  // One mark followed by exactly three digits is how people on either side of
  // the Atlantic write a round amount: "2.400" in Madrid, "2,400" in London.
  // Reading it as 2.4 turned a quote's "save 900€" into a negative number. The
  // cost falls on a number with exactly three decimals and a 1 to 3 digit
  // whole part: "1.125" now reads 1125, while "1.1250" and "0.125" stay
  // decimals. One rule for both marks, so it never depends on the locale.
  //
  // null is the point of the function: it lets a caller tell "no answer" (0)
  // from "an answer that is not a number", which the engine used to collapse.
  function sbToNumber(raw) {
    if (raw === null || raw === undefined) return 0;
    if (typeof raw === 'number') return isFinite(raw) ? raw : null;
    var s = String(raw).replace(/[\s ]/g, '');
    if (s === '') return 0;
    var neg = false;
    if (s.charAt(0) === '+') s = s.slice(1);
    else if (s.charAt(0) === '-') { neg = true; s = s.slice(1); }
    if (!/^[0-9.,]+$/.test(s)) return null;
    var dots = s.split('.').length - 1;
    var commas = s.split(',').length - 1;
    var dec = -1;
    var thousands = /^[1-9][0-9]{0,2}[.,][0-9]{3}$/.test(s);
    if (dots && commas) dec = Math.max(s.lastIndexOf('.'), s.lastIndexOf(','));
    else if (dots === 1 && !thousands) dec = s.lastIndexOf('.');
    else if (commas === 1 && !thousands) dec = s.lastIndexOf(',');
    var whole = (dec === -1 ? s : s.slice(0, dec)).replace(/[.,]/g, '');
    var frac = dec === -1 ? '' : s.slice(dec + 1);
    // Grouping marks are gone by now, so anything left in the fraction is a
    // third separator: "1.2.3" is not a number in any locale.
    if (/[.,]/.test(frac)) return null;
    if (whole === '' && frac === '') return null;
    var n = parseFloat((whole === '' ? '0' : whole) + (frac === '' ? '' : '.' + frac));
    if (isNaN(n) || !isFinite(n)) return null;
    return neg ? -n : n;
  }

  // ── NUMBER OUTPUT FORMATTING ────────────────────────────────────
  // Formatting happens on the way OUT and nowhere else. The value stored, and
  // the value a formula reads, stay the raw number in every case — otherwise
  // {=SUBTOTAL * VAT / 100} would start doing arithmetic on "€1.200,50".
  //
  // Intl.NumberFormat was rejected on purpose: its output depends on the
  // runtime's locale, so the same snippet would print differently in the
  // browser, on the phone and in the dashboard preview. Five surfaces have to
  // agree on one string, so the rules are spelled out here instead.
  //
  // Symbol goes in front for every currency. Several of these are written after
  // the number in their home locale, but picking per-currency placement makes
  // the output depend on which currency was chosen rather than on one rule, and
  // one rule is what keeps the surfaces honest.
  var CURRENCIES = {
    EUR: { symbol: '€',   group: 'dot',   decimals: 2 },
    USD: { symbol: '$',   group: 'comma', decimals: 2 },
    GBP: { symbol: '£',   group: 'comma', decimals: 2 },
    CHF: { symbol: 'CHF', group: 'comma', decimals: 2 },
    CAD: { symbol: 'CA$', group: 'comma', decimals: 2 },
    AUD: { symbol: 'A$',  group: 'comma', decimals: 2 },
    // Yen has no minor unit, so ¥1,200 rather than ¥1,200.00.
    JPY: { symbol: '¥',   group: 'comma', decimals: 0 }
  };
  var DEFAULT_CURRENCY = 'EUR';

  // `decimals` of -1 means "however many the number already has", which is what
  // percent wants: 15 prints as 15, not 15.00.
  function _groupNumber(n, style, decimals) {
    var neg = n < 0, abs = Math.abs(n);
    var s = decimals >= 0 ? abs.toFixed(decimals) : String(abs);
    var dot = s.indexOf('.');
    var whole = dot === -1 ? s : s.slice(0, dot);
    var frac  = dot === -1 ? '' : s.slice(dot + 1);
    var gsep = style === 'dot' ? '.' : ',';
    var dsep = style === 'dot' ? ',' : '.';
    whole = whole.replace(/\B(?=(\d{3})+(?!\d))/g, gsep);
    return (neg ? '-' : '') + whole + (frac === '' ? '' : dsep + frac);
  }

  /**
   * The printed form of one field value.
   *
   * @param {*} raw     what the operator typed
   * @param {string} format   'plain' | 'currency' | 'percent'
   * @param {string} currency ISO code, only read when format is 'currency'
   */
  function sbFormatNumber(raw, format, currency) {
    var s = (raw === null || raw === undefined) ? '' : String(raw);
    // Unanswered prints nothing. Formatting an empty field into "€0.00" would
    // put a price in a message nobody agreed to.
    if (s.replace(/\s/g, '') === '') return '';
    var n = sbToNumber(s);
    // Present but not a number: print it back verbatim rather than inventing a
    // formatted zero. The formula path is where that gets surfaced as an error.
    if (n === null) return s;
    if (format === 'percent') return _groupNumber(n, 'comma', -1) + '%';
    if (format === 'currency') {
      var c = CURRENCIES[String(currency || '').toUpperCase()] || CURRENCIES[DEFAULT_CURRENCY];
      return c.symbol + _groupNumber(n, c.group, c.decimals);
    }
    // Plain prints exactly what was typed, which is what it promises.
    return s;
  }


  // ── DATE / TIME FIELD FORMATS ───────────────────────────────────
  // A date field prints whatever the picker put in it — "2026-09-04" — unless
  // the author chose a format. The choices are written into the token literally
  // ("format=DD/MM/YYYY") rather than behind a short code, because that is
  // already the spelling {time: FORMAT} uses and the one sbFormatDate reads:
  // one vocabulary for dates across the whole grammar.
  //
  // No format means no formatting, and that is what keeps this backward
  // compatible: every {formdate:} written before the attribute existed carries
  // none, so all of them keep printing exactly what they printed.
  //
  // The lists are closed on purpose. An arbitrary format string would let a
  // typo reach a customer as a half-substituted date, and the two builders only
  // ever offer these five.
  // `long` is the date written out in the snippet's own language (see
  // sbLongDate): the only format whose words follow the language.
  var DATE_FORMATS = ['DD/MM/YYYY', 'MM/DD/YYYY', 'DD/MM/dddd', LONG_FORMAT];
  var TIME_FORMATS = ['HH:mm', 'hh:mm A'];

  // Only a date or a time field carries a format. A datetime holds both halves
  // and neither list can print it whole, so it stays raw rather than silently
  // losing the half the format does not mention.
  function _dateFormatOk(type, fmt) {
    // A datetime prints both halves, so its format is one from each list with a
    // space between - the same pair the Date/Time group already offers, rather
    // than a third vocabulary. Split on the FIRST space: 'hh:mm A' has one of
    // its own, and the date formats have none.
    if (type === 'datetime') {
      var sp = String(fmt).indexOf(' ');
      if (sp === -1) return '';
      var dPart = fmt.slice(0, sp), tPart = fmt.slice(sp + 1);
      return (DATE_FORMATS.indexOf(dPart) !== -1 && TIME_FORMATS.indexOf(tPart) !== -1) ? fmt : '';
    }
    var list = type === 'date' ? DATE_FORMATS : (type === 'time' ? TIME_FORMATS : null);
    if (!list) return '';
    return list.indexOf(fmt) === -1 ? '' : fmt;
  }

  /**
   * The printed form of one date or time value.
   *
   * @param {*} raw    what the picker put in the field ("2026-09-04", "14:30")
   * @param {string} format  one of DATE_FORMATS / TIME_FORMATS, or '' for raw
   * @param {string} [lang]  the body's language, read by the `long` format only
   *
   * Mirrors sbFormatNumber's two refusals, for the same reasons: an unanswered
   * field prints nothing rather than today's date, and a value the parser
   * cannot read prints back verbatim rather than becoming an invented one.
   */
  function sbFormatDateValue(raw, format, lang) {
    var s = (raw === null || raw === undefined) ? '' : String(raw);
    s = s.replace(/^\s+|\s+$/g, '');
    if (s === '' || !format) return s;
    var d = sbParseUserDate(s);
    return d ? sbFormatDate(d, format, lang) : s;
  }

  // The three kinds a {formdate:} can declare. `date` is what the token has
  // always meant, so an absent or unrecognised type reads as that rather than
  // dropping the field: a typo must not cost the author their picker.
  var DATE_TYPES = { date: 1, time: 1, datetime: 1 };

  function _dateCfg(attrSrc, defVal) {
    var typeM = /(?:^|;)\s*type\s*=\s*([A-Za-z]+)/i.exec(attrSrc);
    var type = typeM ? typeM[1].toLowerCase() : '';
    if (!Object.prototype.hasOwnProperty.call(DATE_TYPES, type)) type = 'date';
    var out = { type: type, 'default': defVal };
    // Case carries meaning here — MM is the month, mm the minute — so the value
    // is matched exactly. Only the attribute name is case-insensitive.
    var fmtM = /(?:^|;)\s*format\s*=\s*([^;]+)/i.exec(attrSrc);
    var fmt = _dateFormatOk(type, fmtM ? fmtM[1].replace(/^\s+|\s+$/g, '') : '');
    if (fmt) out.format = fmt;
    // `after=FIELD` orders this field against ANOTHER field, which is a
    // different rule from limiting it against today: with two dates months
    // ahead, both are valid future dates and only their order is wrong. The
    // picker's minimum follows whatever that field currently holds.
    var aftM = /(?:^|;)\s*after\s*=\s*([A-Za-z_][A-Za-z0-9_]*)/i.exec(attrSrc);
    if (aftM && (type === 'date' || type === 'datetime')) out.after = aftM[1];
    var link = _linkAttr(attrSrc);
    if (link) out.link = link;
    return out;
  }

  // Which fields in a body print formatted, and how. Only formats that actually
  // change the output are listed, so a plain number and an unformatted date
  // both cost nothing here.
  //
  // Reads the body's own tokens. A stored field_cfg override is not consulted:
  // nothing writes one today, and resolveBody has no route to it.
  //
  // `override` is resolveBody's `fmtOverride` opt: a format chosen while the
  // form is being filled in, rather than by the author. Only a date, a time or
  // a datetime accepts one, and only from its own closed list, so a stray key can
  // never turn a number field into a date. '' is a real answer there (print
  // the picker's own value, which is what a {formdate:} with no format= has
  // always done), so the override is read with hasOwnProperty rather than for
  // truthiness.
  //
  // `lang` is the body's language, which a name field needs: "signor rossi"
  // prints as "signor Rossi" in Italian and "Signor Rossi" in English.
  function _fieldFormatMap(body, override, lang) {
    var cfg = buildFormFieldCfg(body), out = null, ov = override || null;
    for (var k in cfg) {
      if (!Object.prototype.hasOwnProperty.call(cfg, k)) continue;
      var f = cfg[k];
      if (f.type === 'number') {
        if (!f.format || f.format === 'plain') continue;
        if (!out) out = {};
        out[k] = { kind: 'number', format: f.format, currency: f.currency || DEFAULT_CURRENCY };
      } else if (f.type === 'date' || f.type === 'time' || f.type === 'datetime') {
        var dfmt = f.format || '';
        if (ov && Object.prototype.hasOwnProperty.call(ov, k)) {
          var ovRaw = String(ov[k] === null || ov[k] === undefined ? '' : ov[k])
            .replace(/^\s+|\s+$/g, '');
          var ovFmt = _dateFormatOk(f.type, ovRaw);
          // '' is a real answer: print the picker's own value. A non-empty
          // override this kind of field does not have is a caller bug, and
          // honouring it would quietly drop the author's format, so it is
          // ignored and the token keeps printing what it always printed.
          if (ovRaw === '' || ovFmt) dfmt = ovFmt;
        }
        if (!dfmt) continue;
        if (!out) out = {};
        out[k] = { kind: 'date', format: dfmt, lang: lang || '' };
      } else if (f.type === 'text' &&
                 (f.format === 'name' || (!f.format && sbIsPersonNameKey(k)))) {
        if (!out) out = {};
        out[k] = { kind: 'name', lang: lang || '', dflt: f['default'] || '' };
      }
    }
    // A plain {guest_name} declares no settings, so buildFormFieldCfg never
    // lists it, and it has no default. It is still a box somebody types a
    // person's name into.
    var keys = extractFields(body);
    for (var b = 0; b < keys.length; b++) {
      var bk = keys[b];
      if (Object.prototype.hasOwnProperty.call(cfg, bk) || !sbIsPersonNameKey(bk)) continue;
      if (!out) out = {};
      out[bk] = { kind: 'name', lang: lang || '', dflt: '' };
    }
    return out;
  }

  function _emitField(key, value, fmtMap) {
    var f = fmtMap && key ? fmtMap[key] : null;
    if (!f) return value;
    if (f.kind === 'name') {
      // The default is the author's own wording and prints as they wrote it:
      // "Estimado {formtext: name=NAME; format=name; default=huésped}" must not
      // turn the generic word into "Huésped". Only what was typed is a name.
      return String(value) === f.dflt ? value : sbFormatPersonName(value, f.lang);
    }
    return f.kind === 'date'
      ? sbFormatDateValue(value, f.format, f.lang)
      : sbFormatNumber(value, f.format, f.currency);
  }

  // ── FORMULA EVALUATOR ───────────────────────────────────────────
  function evalFormula(expr, vals) {
    try {
      // An impossible span makes the whole formula unanswerable. Checked before
      // anything else, so no arithmetic is built on a number that is not there.
      var span = sbResolveDateSpan(expr, vals);
      if (!span.ok) return null;
      var s = sbResolveDatetimeDiff(span.expr, vals);
      var unreadable = false;
      s = s.replace(/[A-Za-z_][A-Za-z0-9_]*/g, function(n) {
        if (FUNS[n]) return n;
        var v = sbToNumber(vals[n]);
        // Present, but not a number. Substituting 0 here is how a wrong total
        // used to reach a customer looking exactly like a right one: an input
        // of "€1.200" made {=TOTAL * 2} resolve to 0 with no error at all.
        if (v === null) { unreadable = true; return '0'; }
        return String(v);
      });
      if (unreadable) return null;
      var r = safeEval(s);
      // !isFinite catches NaN AND ±Infinity (e.g. divide-by-zero like {{= 1/0 }}),
      // so a bad formula resolves to '' instead of leaking the literal "Infinity".
      return (r === null || !isFinite(r)) ? null : Math.round(r * 100) / 100;
    } catch(e) { return null; }
  }

  // ── CONDITION EVALUATOR ─────────────────────────────────────────
  // Extends evalFormula with string comparison:
  //   VAR = "value"   VAR == "value"   VAR != "value"   VAR <> "value"
  //   VAR contains "value"
  // Both ignore case. Mirrored by sbEvalCondition in app/public/mobile/index.html;
  // scripts/check-snippets.js holds the two to the same answers.
  function evalCondition(expr, vals) {
    var e = String(expr).replace(/^\s+|\s+$/g, '');
    // Checked first: the quoted value may itself hold a < or a >, which the
    // numeric form below would otherwise split on. A multiple choice holds its
    // picks as one line, so this is also how a rule asks "was this one ticked".
    var cs = /^([A-Za-z_][A-Za-z0-9_]*)\s+contains\s+["']([^"']*)["']$/i.exec(e);
    if (cs) {
      var hay = String(vals[cs[1]] !== undefined && vals[cs[1]] !== null ? vals[cs[1]] : '');
      return hay.toLowerCase().indexOf(cs[2].toLowerCase()) !== -1 ? 1 : 0;
    }
    var sm = /^([A-Za-z_][A-Za-z0-9_]*)\s*(==|!=|<>|=)\s*["']([^"']*)["']$/.exec(e);
    if (sm) {
      var lhs = String(vals[sm[1]] !== undefined && vals[sm[1]] !== null ? vals[sm[1]] : '');
      var op = sm[2], rhs = sm[3];
      var eq = lhs.toLowerCase() === rhs.toLowerCase();
      return (op === '=' || op === '==') ? (eq ? 1 : 0) : (eq ? 0 : 1);
    }
    sm = /^["']([^'"]*)['"]\s*(==|!=|<>|=)\s*([A-Za-z_][A-Za-z0-9_]*)$/.exec(e);
    if (sm) {
      var rhs2 = sm[1], op2 = sm[2];
      var lhs2 = String(vals[sm[3]] !== undefined && vals[sm[3]] !== null ? vals[sm[3]] : '');
      var eq2 = lhs2.toLowerCase() === rhs2.toLowerCase();
      return (op2 === '=' || op2 === '==') ? (eq2 ? 1 : 0) : (eq2 ? 0 : 1);
    }
    // Numeric comparison: LHS (>|<|>=|<=|==|!=) RHS, operands evaluated numerically.
    // Quoted string-equality is handled above; this fires for unquoted comparisons
    // that previously fell through to safeEval and returned NaN (e.g. {if: PRICE > 0}).
    var cm = /^(.+?)\s*(>=|<=|==|!=|>|<)\s*(.+)$/.exec(e);
    if (cm) {
      var lv = evalFormula(cm[1], vals), rv = evalFormula(cm[3], vals);
      if (lv === null || rv === null) return 0;
      switch (cm[2]) {
        case '>=': return lv >= rv ? 1 : 0;
        case '<=': return lv <= rv ? 1 : 0;
        case '>':  return lv >  rv ? 1 : 0;
        case '<':  return lv <  rv ? 1 : 0;
        case '==': return lv === rv ? 1 : 0;
        case '!=': return lv !== rv ? 1 : 0;
      }
    }
    return evalFormula(e, vals);
  }

  // ── IF/ELSEIF/ELSE BRANCH SPLITTER ──────────────────────────────
  function _splitIfBranches(firstCond, inner) {
    var branches = [], currentCond = firstCond, lastIdx = 0;
    var re = /\{(else(?:if:[^}]*)?)\}/g, m;
    while ((m = re.exec(inner)) !== null) {
      branches.push({ cond: currentCond, body: inner.slice(lastIdx, m.index) });
      var tag = m[1].replace(/^\s+|\s+$/g, '');
      currentCond = (tag === 'else') ? null : tag.slice(7).replace(/^\s+|\s+$/g, '');
      lastIdx = m.index + m[0].length;
    }
    branches.push({ cond: currentCond, body: inner.slice(lastIdx) });
    return branches;
  }

  // ── SINGULAR OR PLURAL ──────────────────────────────────────────
  // A word right after a number can carry its plural ending in brackets:
  // "1 item(s)", "3 DAY(S)", "2 unidad(es)". The finished message keeps the
  // ending for any number but 1 and drops it for 1, so it reads "1 item" and
  // "3 DAYS". A word whose ending changes takes both endings: "1 giorn(o/i)"
  // prints "1 giorno", "2 giorn(o/i)" prints "2 giorni". The number may be
  // typed, picked or worked out (a formula, the days between two dates): only
  // the finished text is read, once, at the outermost resolveBody. A bracket
  // with no number right before it, or a number glued to a letter ("A1"), is
  // left as written. 1, 1.0 and 1,00 are singular; 0, 1.5 and 1.000 plural.
  // Mirrored by sbCountEndings in app/public/mobile/index.html;
  // scripts/check-snippets.js holds the two to the same answers.
  var COUNT_LETTER = 'A-Za-z\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u024F';
  var COUNT_WORD = '(\\d+(?:[.,]\\d+)*)';
  var COUNT_TAIL = '([' + COUNT_LETTER + ']+)\\(([' + COUNT_LETTER + ']{0,4})(?:\\/([' + COUNT_LETTER + ']{0,4}))?\\)';
  var COUNT_ENDING_RE = new RegExp('(^|[^0-9' + COUNT_LETTER + '])' + COUNT_WORD + '([ \\u00A0]+)' + COUNT_TAIL, 'g');
  // In a formatted text the number and the word may sit in different tags.
  var COUNT_ENDING_HTML_RE = new RegExp('(^|[^0-9' + COUNT_LETTER + '])' + COUNT_WORD +
    '((?:<[^>]*>)*(?:[ \\u00A0]|&nbsp;)+(?:<[^>]*>)*)' + COUNT_TAIL, 'g');
  function sbCountEndings(text, html) {
    return String(text).replace(html ? COUNT_ENDING_HTML_RE : COUNT_ENDING_RE,
      function(all, pre, num, gap, word, one, many) {
        var both = typeof many === 'string';
        if (!one && !many) return all;
        var single = /^1(?:[.,]0{1,2})?$/.test(num);
        return pre + num + gap + word + (both ? (single ? one : many) : (single ? '' : one));
      });
  }

  // ── BODY RESOLVER ───────────────────────────────────────────────
  // `opts.lang` — the snippet's language, used only to gender ambiguous names
  // in a {gender:} token that omits its own `lang=`. `opts.html` resolves a
  // formatted layout: every printed value is escaped (see sbEscapeHtml).
  function resolveBody(body, vals, opts) {
    if (!body) return '';
    var out = '', i = 0, gLock = -1, html = !!(opts && opts.html);
    // Which fields print formatted is decided by the WHOLE body, not by the
    // fragment being resolved: an {if:} branch can print a field declared
    // outside it. So the map is built once at the outermost call and carried
    // down. `opts` belongs to the caller, so the carrier is a copy.
    //
    // `opts.fmtOverride` is a per-run answer from the fill form — the person
    // filling it in chose how a date prints, over the format the author wrote.
    // It is read once, here, for the same reason the map is: an override that
    // applied only to the fragment being resolved would print one format inside
    // an {if:} branch and another outside it.
    var _o = opts || {};
    var fmtMap, subOpts;
    var outer = !Object.prototype.hasOwnProperty.call(_o, '_fmtMap');
    if (!outer) {
      fmtMap = _o._fmtMap; subOpts = _o;
    } else {
      fmtMap = _fieldFormatMap(body, _o.fmtOverride, _o.lang);
      subOpts = {};
      for (var _k in _o) if (Object.prototype.hasOwnProperty.call(_o, _k)) subOpts[_k] = _o[_k];
      subOpts._fmtMap = fmtMap;
      // One cursor per text, whichever branch or region it stands in.
      subOpts._cursor = { used: false };
    }
    while (i < body.length) {
      if (body[i] === '{') {
        // Double-brace: {{= EXPR}} or {{VARNAME}}
        if (body[i+1] === '{') {
          var cll = body.indexOf('}}', i+2);
          if (cll === -1) { out += body[i++]; continue; }
          var dtok = body.slice(i+2, cll).replace(/^\s+|\s+$/g, '');
          if (dtok.charAt(0) === '=') {
            var dfv = (_o.formula || evalFormula)(dtok.slice(1).replace(/^\s+|\s+$/g, ''), vals);
            out += dfv !== null ? _sbOut(dfv, html) : '';
          } else {
            var dval = _o.value ? _o.value(dtok, vals) : vals[dtok];
            if (dval !== undefined && dval !== null) out = sbEmitValue(out, dval, gLock, html);
            else out += _sbOut('{{' + dtok + '}}', html);
          }
          i = cll + 2; continue;
        }
        // Single-brace token
        var cl = body.indexOf('}', i);
        if (cl === -1) { out += body[i++]; continue; }
        var tok = body.slice(i+1, cl).replace(/^\s+|\s+$/g, '');
        if (tok.slice(0,4) === 'var:') {
          var vdecl = tok.slice(4).replace(/^\s+|\s+$/g, '');
          var veq = vdecl.indexOf('=');
          if (veq > -1) {
            var vname = vdecl.slice(0, veq).replace(/^\s+|\s+$/g, '');
            var vexpr = vdecl.slice(veq+1).replace(/^\s+|\s+$/g, '');
            try {
              var vres = (_o.formula || evalFormula)(vexpr, vals, vname);
              vals[vname] = (vres !== null && typeof vres === 'number' && !isNaN(vres)) ? vres : 0;
            } catch(e) { vals[vname] = 0; }
          }
          i = cl+1; continue;
        }
        if (tok.charAt(0) === '=') {
          var fv = (_o.formula || evalFormula)(tok.slice(1), vals);
          out += fv !== null ? _sbOut(fv, html) : '';
          i = cl+1; continue;
        }
        if (tok.slice(0,5).toLowerCase() === 'time:') {
          out += _sbOut(sbParseTimeToken(tok.slice(5), vals, _o.lang), html);
          i = cl+1; continue;
        }
        var tokLow = tok.toLowerCase();
        // {button …}code{/button} — an interface control, never text. The whole
        // region drops out, then `trim` removes the whitespace it left behind.
        if (_isButtonHead(tokLow)) {
          var bClose = body.indexOf(BUTTON_CLOSE, cl + 1);
          // Unclosed: drop only the head so the rest still renders. The template
          // validator flags this shape as 'unclosed-button'.
          if (bClose === -1) { i = cl + 1; continue; }
          var bTrim = String(_parseButtonAttrs(tok.slice(6)).trim || '').toLowerCase();
          if (bTrim === 'left' || bTrim === 'yes') out = out.replace(/[ \t]*\r?\n?[ \t]*$/, '');
          i = bClose + BUTTON_CLOSE.length;
          if (bTrim === 'right' || bTrim === 'yes') {
            var after = /^[ \t]*\r?\n?[ \t]*/.exec(body.slice(i));
            if (after) i += after[0].length;
          }
          continue;
        }
        // {case: upper}…{/case} — resolve the region, then case it.
        if (_isCaseHead(tokLow)) {
          var cClose = body.indexOf(CASE_CLOSE, cl + 1);
          // Unclosed: drop only the head so the rest still renders. The template
          // validator flags this shape as 'unclosed-case'.
          if (cClose === -1) { i = cl + 1; continue; }
          out += (html ? _applyCaseModeHtml : _applyCaseMode)(
            resolveBody(body.slice(cl + 1, cClose), vals, subOpts),
            _caseMode(tok.slice(5)), _o.lang);
          i = cClose + CASE_CLOSE.length;
          continue;
        }
        if (tok === '/case') { i = cl + 1; continue; }
        // A picture: markup in a layout, whatever `opts.picture` prints for it
        // (the fill form's place marker), and otherwise nothing, line and all.
        if (_isPictureHead(tokLow)) {
          var pic = sbParsePicture(tok.slice(8));
          if (pic.src && html) out += sbPictureHtml(pic);
          else if (pic.src && _o.picture) out += _o.picture(pic);
          else { var pDrop = _dropOwnLine(out, body, cl + 1); out = pDrop.out; i = pDrop.i; continue; }
          i = cl + 1; continue;
        }
        if (tokLow.slice(0,9) === 'formtext:' || tokLow.slice(0,9) === 'formdate:' || tokLow.slice(0,9) === 'formmenu:') {
          if (tokLow.slice(0,9) === 'formmenu:' && !_parseMenuSettings(tok.slice(9)).print) {
            // A menu set to print=no prints nothing, and takes its line along.
            var qDrop = _dropOwnLine(out, body, cl + 1);
            out = qDrop.out; i = qDrop.i;
            continue;
          }
          var fKey = _formFieldName(tokLow, tok.slice(9));
          var fRaw = fKey && vals[fKey] !== undefined ? vals[fKey] : '';
          out = sbEmitValue(out, _emitField(fKey, fRaw, fmtMap), gLock, html);
          i = cl+1; continue;
        }
        if (tokLow.slice(0,7) === 'gender:') {
          gLock = out.length;
          out += _sbOut(sbResolveGenderToken(tok.slice(7), vals, opts), html);
          i = cl+1; continue;
        }
        if (_isGreetingHead(tokLow)) {
          out += _sbOut(sbResolveGreetingToken(_greetingRest(tok), opts), html);
          i = cl+1; continue;
        }
        if (_isSeasonalHead(tokLow)) {
          var sText = sbSeasonalText(_o);
          if (sText !== '') { out += _sbOut(sText, html); i = cl+1; continue; }
          var sDrop = (html ? _dropQuietLineHtml : _dropQuietLine)(out, body, cl + 1, outer);
          out = sDrop.out; i = sDrop.i;
          continue;
        }
        if (_isImportHead(tokLow)) {
          var iDrop = (html ? _dropQuietLineHtml : _dropQuietLine)(out, body, cl + 1, outer);
          out = iDrop.out; i = iDrop.i;
          continue;
        }
        if (_isCursorHead(tokLow)) {
          var cur = subOpts._cursor;
          if (typeof _o.cursorMark === 'string' && _o.cursorMark !== '' && cur && !cur.used) {
            cur.used = true;
            out += _o.cursorMark;
          }
          i = cl+1; continue;
        }
        if (_isAmortizationHead(tokLow)) {
          var aText = sbAmortizationText(tok, vals, html);
          // A fill form asks for the table too, to carry beside the text.
          out += _o.table && !html ? _o.table(aText, sbAmortizationText(tok, vals, true)) : aText;
          i = cl+1; continue;
        }
        if (_isMyHead(tokLow)) {
          var mText = sbMyText(tok);
          if (mText !== '') { out += _sbOut(mText, html); i = cl+1; continue; }
          var mDrop = (html ? _dropQuietLineHtml : _dropQuietLine)(out, body, cl + 1, outer);
          out = mDrop.out; i = mDrop.i;
          continue;
        }
        if (tok.slice(0,3) === 'if:') {
          var cond = tok.slice(3).replace(/^\s+|\s+$/g, '');
          var ei = '{endif}', eidx = body.indexOf(ei, cl+1);
          var fullInner = eidx !== -1 ? body.slice(cl+1, eidx) : '';
          var branches = _splitIfBranches(cond, fullInner);
          for (var bi = 0; bi < branches.length; bi++) {
            var br = branches[bi];
            var brOk = false;
            if (br.cond === null) { brOk = true; }
            else { try { var cr = evalCondition(br.cond, vals); brOk = cr !== null && cr !== 0; } catch(e) {} }
            if (brOk) { out += resolveBody(br.body, vals, subOpts); break; }
          }
          i = eidx !== -1 ? eidx + ei.length : cl+1; continue;
        }
        if (tok === 'endif' || tok === 'else' || tok.slice(0,7).toLowerCase() === 'elseif:') {
          i = cl+1; continue;
        }
        var fval = _o.value ? _o.value(tok, vals) : vals[tok];
        if (fval !== undefined && fval !== null) {
          out = sbEmitValue(out, _emitField(tok, fval, fmtMap), gLock, html);
        }
        i = cl+1;
      } else {
        out += body[i++];
      }
    }
    out = out.replace(/\*\*([^*]+)\*\*/g, '$1')
             .replace(/\[(blue|yellow|red)\]([\s\S]*?)\[\/(?:blue|yellow|red)\]/g, '$2');
    // Singular or plural is read off the whole message, never a fragment: the
    // number can sit outside the {if:} or {case:} that holds the word.
    return outer ? sbCountEndings(out, html) : out;
  }

  // ── FORM TOKEN FIELD NAME ───────────────────────────────────────
  // formtext/formdate have no options segment: their attributes start at 0.
  function _formAttrSrc(tokLow, rest) {
    if (tokLow.slice(0, 9) !== 'formmenu:') return rest;
    return _parseMenuSettings(rest).attrs;
  }

  function _formFieldName(tokLow, rest) {
    if (tokLow.slice(0, 9) === 'formmenu:') return _parseMenuSettings(rest).name;
    var m = /(?:^|;)\s*name\s*=\s*([A-Za-z_][A-Za-z0-9_]*)/i.exec(rest);
    return m ? m[1] : '';
  }

  // ── FORM MENU SETTINGS ──────────────────────────────────────────
  // Text Blaze separates a menu's options with ';' and lets them sit in any
  // order among the named settings:
  //
  //   {formmenu: 1980; 1985; name=year; default=1985}
  //   {formmenu: name=year; 1980; 1985}
  //
  // Fibonax's own writer emits them comma-separated in one segment
  // ({formmenu: a,b,c; name=X}). Both are accepted: a ';' segment is a named
  // setting only when it opens with one of the keys below, otherwise it is
  // positional and its commas split further. That keeps every snippet already
  // authored here working while importing Text Blaze bodies without dropping
  // options — before this, everything after the first ';' was read as settings
  // and silently discarded.
  // `link` joined in v3.65.0 (Fill from link). Without it here, a menu's
  // reading rule became one more option to pick.
  //
  // `print=no` joined in v3.70.0: the menu is still asked, and its pick still
  // decides Show or hide rules, formulas and {NAME}, but the token itself prints
  // nothing. It is how a choice that only decides what shows stays out of the
  // message.
  //
  // `other=LABEL` joined in v3.71.0: the menu offers one more choice, LABEL,
  // and picking it opens a box whose typed text is the field's value. The
  // label is the attribute's own text, "Other" when it is left empty.
  var MENU_KEYS = /^\s*(name|default|multiple|cols|link|print|other)\s*=/i;
  var MENU_PRINT = /^\s*print\s*=/i;
  var MENU_QUIET = /^\s*print\s*=\s*(?:no|false|0)\s*$/i;
  var MENU_OTHER = /^\s*other\s*=\s*(.*)$/i;
  var MENU_OTHER_LABEL = 'Other';

  function _parseMenuSettings(rest) {
    var segs = String(rest === null || rest === undefined ? '' : rest).split(';');
    var options = [], attrs = '', name = '', prints = true, other = '', keySegs = [];
    for (var i = 0; i < segs.length; i++) {
      var seg = segs[i];
      if (MENU_KEYS.test(seg)) {
        attrs += ';' + seg;
        var nm = /^\s*name\s*=\s*([A-Za-z_][A-Za-z0-9_]*)/i.exec(seg);
        if (nm && !name) name = nm[1];
        if (MENU_QUIET.test(seg)) prints = false;
        var ot = MENU_OTHER.exec(seg);
        if (ot && !other) other = _sTrim(ot[1]) || MENU_OTHER_LABEL;
        // Switching print or Other on or off must not rename an unnamed menu:
        // a rule that checks it would stop matching. So the key reads neither.
        if (!MENU_PRINT.test(seg) && !ot) keySegs.push(seg);
        continue;
      }
      keySegs.push(seg);
      var parts = seg.split(',');
      for (var j = 0; j < parts.length; j++) {
        var opt = _sTrim(parts[j]);
        if (opt !== '' && options.indexOf(opt) === -1) options.push(opt);
      }
    }
    // An unnamed menu is legal in Text Blaze, so give it a key derived from the
    // token itself: stable wherever it is read from (extractFields, the config
    // builder, resolveBody's {if:} recursion) without depending on walk order.
    if (!name) name = options.length ? 'MENU_' + _menuKeyHash(keySegs.join(';')) : '';
    return { options: options, attrs: attrs, name: name, print: prints, other: other };
  }

  function _menuKeyHash(src) {
    var h = 5381, s = String(src);
    for (var i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
    return h.toString(36);
  }

  // ── BUTTON COMMAND ──────────────────────────────────────────────
  // {button label="Text" trim=left}FIELD = expr{/button}
  //
  // Unlike every other token, a button is an *interface* element: it renders in
  // the fill form and contributes nothing to the resolved text. Its code block
  // assigns to fields, evaluated through evalFormula — the same recursive-descent
  // evaluator as {= }, so no user string ever reaches eval()/Function().
  var BUTTON_CLOSE = '{/button}';
  var BUTTON_TRIMS = { yes: 1, no: 1, left: 1, right: 1 };

  // Attributes are space-separated key=value; values may be quoted to carry
  // spaces. Deliberately not the ';'-separated form of the other commands — the
  // {button} spec is written this way.
  function _parseButtonAttrs(head) {
    var re = /([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|(\S+))/g;
    var attrs = {}, m;
    while ((m = re.exec(head)) !== null) {
      var val = m[2] !== undefined ? m[2] : (m[3] !== undefined ? m[3] : m[4]);
      attrs[m[1].toLowerCase()] = val;
    }
    return attrs;
  }

  // True when the token opens a button, so a field called "buttonish" doesn't.
  function _isButtonHead(tokLow) {
    if (tokLow.slice(0, 6) !== 'button') return false;
    return tokLow.length === 6 || /\s/.test(tokLow.charAt(6));
  }

  // ── CASE REGION ─────────────────────────────────────────────────
  // {case: upper}…{/case} wraps a stretch of body and prints it in the case the
  // author asked for. The region is resolved FIRST and transformed after, so a
  // field, a formula or a greeting inside it expands normally and only then
  // takes the case: the author writes {case: upper}{formtext: name}{/case} and
  // gets the value the guest typed in capitals, not the literal token.
  var CASE_CLOSE = '{/case}';
  var CASE_MODES = { upper: 1, lower: 1, title: 1, sentence: 1 };
  // Latin-1 plus Latin Extended-A and B, so Łódź and Ştefan are words too.
  var _CASE_LETTER = 'A-Za-zÀ-ÖØ-öø-ÿĀ-ɏ';
  var _CASE_WORD_RE = new RegExp("[" + _CASE_LETTER + "'’]+", 'g');
  // Title case keeps the small joining words lowercase: the articles, the
  // coordinating conjunctions, and the prepositions of three letters or fewer.
  // "The Art of Public Speaking", not "The Art Of Public Speaking". The first
  // and last word are always capitalised, whatever they are, and so is the word
  // that opens a subtitle after a colon.
  var CASE_SMALL_WORDS = {
    a: 1, an: 1, the: 1,
    and: 1, but: 1, or: 1, nor: 1, for: 1, yet: 1, so: 1,
    as: 1, at: 1, by: 1, in: 1, of: 1, off: 1, on: 1, per: 1, to: 1, up: 1, via: 1
  };

  // ── LANGUAGE CASING ─────────────────────────────────────────────
  // Which words carry a capital depends on the language being written. Two
  // features need the same answer: a text field that holds a person's name
  // (format=name), and the sentence and title modes of {case:}.
  //
  //   Names           capitalized in all four languages.
  //   Days, months    EN capitalized (Monday, September). IT, ES, FR lowercase.
  //   Languages and   EN capitalized (Italian wine, I speak English). IT, ES, FR
  //   nationalities   lowercase, except that Italian and French capitalize the
  //                   plural noun for a people (gli Italiani, les Italiens).
  //   Titles          EN capitalized before a name (Doctor Rossi). IT, ES, FR
  //                   lowercase in running text (il dottor Rossi), with the
  //                   capital kept for the abbreviation (Dott., Sr., M.).
  //
  // One rule sits above the lists: a capital someone typed on purpose is never
  // taken away. A word that carries a capital without being in all caps
  // (Giovanni, McDonald, Julio) prints as written, and only lowercase words and
  // words in all caps are re-cased. That is what keeps Julio or Russo intact in
  // a language where julio and russo are ordinary words too, at the price of
  // leaving an author's "Lunedì" as they wrote it.
  //
  // Keys are lowercase with accents stripped (sbStripAccents), so "lunedi"
  // matches lunedì and LUNEDÌ alike.
  function _sbWordSet(words) {
    var set = {}, list = String(words).split(' ');
    for (var i = 0; i < list.length; i++) if (list[i]) set[list[i]] = 1;
    return set;
  }

  // Own keys only, so a word like "constructor" never matches a list.
  function _sbIn(set, key) {
    return !!set && Object.prototype.hasOwnProperty.call(set, key);
  }

  // English writes these with a capital wherever they fall. "may" and "march"
  // are kept apart: as verbs they are far more common than as months, so they
  // take a capital only where the context says month (see _caseEnMonth).
  var EN_CAPITAL_WORDS = _sbWordSet(
    'monday tuesday wednesday thursday friday saturday sunday ' +
    'january february april june july august september october november december ' +
    'english italian spanish french german dutch portuguese russian chinese japanese ' +
    'korean arabic greek turkish hebrew latin catalan basque galician ' +
    'american british irish scottish welsh european canadian australian mexican ' +
    'brazilian argentinian argentine swiss belgian austrian swedish norwegian danish ' +
    'finnish hungarian czech croatian romanian ukrainian israeli indian moroccan ' +
    'italians spaniards americans germans europeans canadians australians mexicans ' +
    'brazilians belgians austrians norwegians russians greeks');
  var EN_MONTH_VERBS = _sbWordSet('may march');
  // A word in front that makes "may" or "march" read as the month: "in May".
  var EN_MONTH_CUES = _sbWordSet('in of since until till from during early late mid next last');

  // Abbreviated titles take a capital in every language. Each needs its full
  // stop to count, so "ing" or "rag" inside a sentence is never taken for one.
  // The few written without a stop are listed apart. French "Me" (Maître) is
  // left out on purpose: "me" is also an everyday French pronoun.
  var TITLE_ABBR = {
    EN: _sbWordSet('mr mrs ms dr prof'),
    IT: _sbWordSet('sig sigg dott prof avv ing geom rag arch egr gent spett cav comm dr'),
    ES: _sbWordSet('sr sra srta sres dr dra dna lic ing arq'),
    FR: _sbWordSet('m mm mme mmes mlle mlles dr pr mgr')
  };
  var TITLE_ABBR_BARE = {
    EN: _sbWordSet('mr mrs ms dr'),
    FR: _sbWordSet('mme mmes mlle mlles dr pr')
  };
  // Titles spelled out. English capitalizes them before a name; the other
  // three write them lowercase.
  var TITLE_WORDS = {
    EN: _sbWordSet('doctor professor mister miss sir madam lady lord'),
    IT: _sbWordSet('signor signore signora signorina signori dottor dottore dottoressa ' +
      'professor professore professoressa avvocato avvocata ingegner ingegnere ' +
      'architetto geometra ragionier ragioniere don'),
    ES: _sbWordSet('senor senora senorita senores doctor doctora don dona ' +
      'licenciado licenciada ingeniero ingeniera'),
    FR: _sbWordSet('monsieur madame mademoiselle messieurs mesdames docteur maitre professeur')
  };

  // Parts of a surname that stay lowercase once the name has started: Maria de
  // la Cruz, Jean de La Fontaine, Ludwig van Beethoven. Leading the name they
  // take the capital (De la Cruz on its own). Italian lists none: Di Maio and
  // De Luca are written with the capital.
  var NAME_PARTICLES_ANY = _sbWordSet('van von der den ter ten');
  var NAME_PARTICLES = {
    ES: _sbWordSet('de del la las los y e'),
    FR: _sbWordSet('de du des')
  };
  var NAME_ROMAN = _sbWordSet('ii iii iv vi vii viii ix');

  // Italian and French capitalize a nationality used as the plural noun for a
  // people (gli Italiani, les Italiens) and write it lowercase everywhere else
  // (un vino italiano, un vin italien). The plural article in front is what
  // tells the two apart. The singular is left alone: "le français" is the
  // language.
  var PEOPLE_ARTICLES = {
    IT: _sbWordSet('gli i degli agli dagli negli sugli dei ai dai nei sui'),
    FR: _sbWordSet('les des aux')
  };
  var PEOPLE_NOUNS = {
    IT: _sbWordSet('italiani spagnoli francesi inglesi tedeschi americani europei olandesi ' +
      'belgi svizzeri portoghesi russi cinesi giapponesi irlandesi scozzesi austriaci ' +
      'greci polacchi svedesi norvegesi danesi argentini brasiliani messicani canadesi ' +
      'australiani'),
    FR: _sbWordSet('italiens italiennes espagnols espagnoles francais francaises anglais ' +
      'anglaises allemands allemandes americains americaines europeens europeennes belges ' +
      'suisses hollandais hollandaises neerlandais neerlandaises portugais portugaises ' +
      'russes chinois chinoises japonais japonaises irlandais irlandaises grecs grecques ' +
      'polonais polonaises suedois suedoises canadiens canadiennes quebecois quebecoises')
  };

  // Written lowercase inside a title in Italian, Spanish and French: the days,
  // the months, the languages and the nationalities.
  var CASE_LOWER_WORDS = {
    IT: _sbWordSet('lunedi martedi mercoledi giovedi venerdi sabato domenica ' +
      'gennaio febbraio marzo aprile maggio giugno luglio agosto settembre ottobre ' +
      'novembre dicembre italiano italiana italiani italiane inglese inglesi spagnolo ' +
      'spagnola spagnoli spagnole francese francesi tedesco tedesca tedeschi tedesche ' +
      'portoghese portoghesi olandese olandesi russo russa russi russe cinese cinesi ' +
      'giapponese giapponesi americano americana americani americane europeo europea ' +
      'europei europee'),
    ES: _sbWordSet('lunes martes miercoles jueves viernes sabado domingo ' +
      'enero febrero marzo abril mayo junio julio agosto septiembre setiembre octubre ' +
      'noviembre diciembre espanol espanola espanoles espanolas ingles inglesa ingleses ' +
      'inglesas italiano italiana italianos italianas frances francesa franceses francesas ' +
      'aleman alemana alemanes alemanas portugues portuguesa ruso rusa rusos rusas chino ' +
      'chinos japones japonesa americano americana americanos americanas europeo europea ' +
      'europeos europeas catalan catalana'),
    FR: _sbWordSet('lundi mardi mercredi jeudi vendredi samedi dimanche ' +
      'janvier fevrier mars avril mai juin juillet aout septembre octobre novembre ' +
      'decembre francais francaise anglais anglaise italien italienne espagnol espagnole ' +
      'allemand allemande portugais portugaise russe chinois chinoise japonais japonaise ' +
      'americain americaine europeen europeenne')
  };

  // Title case in Italian, Spanish and French: the articles, the prepositions
  // and the conjunctions stay lowercase. English keeps CASE_SMALL_WORDS, and so
  // does a body with no single language.
  var CASE_SMALL_WORDS_BY_LANG = {
    IT: _sbWordSet('il lo la i gli le un uno una di a da in con su per tra fra ' +
      'del dello della dei degli delle al allo alla ai agli alle dal dallo dalla dai ' +
      'dagli dalle nel nello nella nei negli nelle sul sullo sulla sui sugli sulle ' +
      'col coi e ed o od ma'),
    ES: _sbWordSet('el la los las lo un una unos unas de del a al en con por para sin ' +
      'y e o u ni que'),
    FR: _sbWordSet('le la les un une des du de au aux a en et ou sur par pour dans ' +
      'avec chez')
  };

  // Elided articles and prepositions glued to the next word: l'hotel,
  // dell'isola, d'Italie. Inside a title the elided part stays lowercase and
  // the word after it takes the capital (dell'Isola). Leading it, both do.
  var CASE_ELISIONS = {
    IT: _sbWordSet('l dell all dall nell sull un d'),
    FR: _sbWordSet('l d qu j')
  };

  var _SB_IS_LETTER_RE = new RegExp('[' + _CASE_LETTER + ']');
  var _SB_NOT_LETTER_RE = new RegExp('[^' + _CASE_LETTER + ']', 'g');
  var _SB_PREV_WORD_RE = new RegExp('([' + _CASE_LETTER + "'’]+)\\s+$");
  var _SB_NEXT_WORD_RE = new RegExp('^\\s+([' + _CASE_LETTER + "'’]+)");

  // A capital typed on purpose: the word mixes capitals with lowercase letters
  // (Giovanni, McDonald). A word in all caps is shouting, and a lone letter
  // says nothing either way: in "I HAVE A ROOM" the A is an article.
  function _sbDeliberateCaps(w) {
    var letters = w.replace(_SB_NOT_LETTER_RE, '');
    return letters !== letters.toUpperCase() && letters !== letters.toLowerCase();
  }

  function _sbCap(low) {
    return low.charAt(0).toUpperCase() + low.slice(1);
  }

  // A capital on the first letter and again after a hyphen or an apostrophe:
  // jean-luc is Jean-Luc, o'brien is O'Brien, d'angelo is D'Angelo.
  function _sbNameCase(low) {
    var out = '', up = true;
    for (var i = 0; i < low.length; i++) {
      var ch = low.charAt(i);
      if (_SB_IS_LETTER_RE.test(ch)) {
        out += up ? ch.toUpperCase() : ch;
        up = false;
      } else {
        out += ch;
        if (ch === '-' || ch === "'" || ch === '’') up = true;
      }
    }
    return out;
  }

  // 'abbr' for an abbreviated title (dott., Sr., Mme), 'word' for one spelled
  // out (signor, doctor), '' for anything else. `low` is the word lowercased
  // with its stop still attached.
  function _sbTitleKind(low, lang) {
    var key = sbStripAccents(low), dot = key.indexOf('.');
    if (dot > 0 && _sbIn(TITLE_ABBR[lang], key.slice(0, dot))) return 'abbr';
    var bare = key.replace(/[.,;:]+$/, '');
    if (_sbIn(TITLE_ABBR_BARE[lang], bare)) return 'abbr';
    if (_sbIn(TITLE_WORDS[lang], bare)) return 'word';
    return '';
  }

  // One word of a name, lowercased. `named` is true once an earlier word
  // started the name, which is when particles stay lowercase.
  function _sbNamePart(low, lang, named) {
    var key = sbStripAccents(low);
    if (named) {
      if (_sbIn(NAME_PARTICLES_ANY, key) || _sbIn(NAME_PARTICLES[lang], key)) return low;
      if (_sbIn(NAME_ROMAN, key)) return low.toUpperCase();
      // French elides "de" before a vowel: Valéry Giscard d'Estaing.
      if (lang === 'FR' && /^d['’]./.test(low)) return low.slice(0, 2) + _sbNameCase(low.slice(2));
    }
    return _sbNameCase(low);
  }

  /**
   * What someone typed into a name field, with the capitals a person's name
   * takes in `lang` ('EN', 'IT', 'ES', 'FR', or '' when the body has no single
   * language). Only letter case changes: spacing and punctuation print as typed.
   *
   *   giovanni rossi     Giovanni Rossi
   *   GIOVANNI ROSSI     Giovanni Rossi
   *   maria de la cruz   Maria de la Cruz     (ES)
   *   signor rossi       signor Rossi         (IT)
   *   dott.ssa bianchi   Dott.ssa Bianchi     (IT)
   *   mr smith           Mr Smith             (EN)
   *   McDonald           McDonald             (a capital typed on purpose stays)
   */
  function sbFormatPersonName(value, lang) {
    var s = (value === null || value === undefined) ? '' : String(value);
    var L = String(lang || '').toUpperCase();
    var parts = s.split(/(\s+)/), named = false;
    for (var i = 0; i < parts.length; i++) {
      var w = parts[i];
      if (!_SB_IS_LETTER_RE.test(w)) continue;
      var keep = _sbDeliberateCaps(w), low = w.toLowerCase();
      var kind = _sbTitleKind(low, L);
      if (kind === 'abbr') {
        if (!keep) parts[i] = _sbNameCase(low);
        continue;
      }
      if (kind === 'word') {
        if (!keep) parts[i] = L === 'EN' ? _sbNameCase(low) : low;
        continue;
      }
      if (!keep) parts[i] = _sbNamePart(low, L, named);
      named = true;
    }
    return parts.join('');
  }

  // ── A FIELD THAT HOLDS A PERSON'S NAME ─────────────────────────
  // What someone types into a field called guest_name, nome or nombre is a
  // person's name, so it prints with a name's capitals without the author
  // having to say so: "francesco" becomes "Francesco". The field's own name is
  // the signal, the way fill-form.js reads CHECKIN_DATE as a date. What was
  // typed cannot be: "rosa", "may" and "mark" are names and words alike.
  //
  // The key splits into words at anything that is not a letter and where a
  // lowercase letter meets a capital (GuestName, Nombre_Provedor). A word
  // counts when it is a name word, or when name, nome or nombre is glued to
  // its start or end (guestname, nomecliente). Any word naming something other
  // than a person rules the field out: a company, a product or a file has a
  // name too, and "acme srl" must not print as "Acme Srl".
  //
  // The author decides either way on any field: format=name turns the capitals
  // on, format=plain turns them off.
  //
  // MIRRORED in app/public/mobile/index.html (sbIsPersonNameKey) and in
  // app/src/lib/formTextToken.ts (isPersonNameKey), which shows the editor's
  // Person name switch already on. scripts/check-snippets.js and
  // formTextField.test.ts hold all three to the same answers.
  var PERSON_NAME_WORDS = _sbWordSet(
    'name names firstname lastname fullname surname nickname ' +
    'nome nomi cognome nominativo nombre nombres apellido apellidos nom prenom');
  var PERSON_NAME_STEMS = ['name', 'nome', 'nombre'];
  var NOT_PERSON_WORDS = _sbWordSet(
    'user file host domain company business brand product model provider supplier vendor ' +
    'utente azienda ditta societa prodotto marca modello fornitore dominio ' +
    'usuario archivo empresa compania producto modelo proveedor provedor ' +
    'utilisateur fichier societe entreprise produit marque modele fournisseur domaine ' +
    'date time datetime');

  function sbIsPersonNameKey(key) {
    var spaced = String(key === null || key === undefined ? '' : key)
      .replace(/([a-z0-9])([A-Z])/g, '$1 $2');
    var words = sbStripAccents(spaced.toLowerCase()).split(/[^a-z]+/);
    var found = false;
    for (var i = 0; i < words.length; i++) {
      var w = words[i];
      if (!w) continue;
      if (_sbIn(NOT_PERSON_WORDS, w)) return false;
      if (_sbIn(PERSON_NAME_WORDS, w)) { found = true; continue; }
      for (var j = 0; j < PERSON_NAME_STEMS.length; j++) {
        var stem = PERSON_NAME_STEMS[j], rest = null;
        if (w.length <= stem.length) continue;
        if (w.slice(0, stem.length) === stem) rest = w.slice(stem.length);
        else if (w.slice(w.length - stem.length) === stem) rest = w.slice(0, w.length - stem.length);
        if (rest === null) continue;
        // username, companyname, nomeazienda: the name of a login or a firm.
        if (_sbIn(NOT_PERSON_WORDS, rest)) return false;
        found = true;
        break;
      }
    }
    return found;
  }

  // The word right before `off` when only spaces sit between the two, else ''.
  function _casePrevWord(s, off) {
    var m = _SB_PREV_WORD_RE.exec(s.slice(Math.max(0, off - 40), off));
    return m ? m[1] : '';
  }

  // True when the token right before `off` is an abbreviated title ("Dott.",
  // "Mme"), which makes the word at `off` the name it introduces. A number in
  // front of the token makes it a unit instead: "3 m. de large".
  function _caseFollowsTitle(s, off, lang) {
    var m = /(\S+)\s+$/.exec(s.slice(Math.max(0, off - 40), off));
    if (!m || _sbTitleKind(m[1].toLowerCase(), lang) !== 'abbr') return false;
    return !_casePrevIsNumber(s, off - m[0].length);
  }

  // The word right after `end` when only spaces sit between the two, else ''.
  function _caseNextWord(s, end) {
    var m = _SB_NEXT_WORD_RE.exec(s.slice(end, end + 40));
    return m ? m[1] : '';
  }

  // True when a number sits just before `off`: "200 ms" or "3 m." is a unit,
  // not a title.
  function _casePrevIsNumber(s, off) {
    return /\d[\s,.]*$/.test(s.slice(Math.max(0, off - 8), off));
  }

  // "may" and "march" are the month beside a number or after a word like "in":
  // "arriving 3 May", "in March". Anywhere else they are the verb.
  function _caseEnMonth(s, off, len) {
    if (_sbIn(EN_MONTH_CUES, _casePrevWord(s, off).toLowerCase())) return true;
    return _casePrevIsNumber(s, off) || /^[\s,.]*\d/.test(s.slice(off + len, off + len + 8));
  }

  // True when the word at `off` is a nationality used as the plural noun for a
  // people: gli Italiani, les Italiens.
  function _casePeopleNoun(s, off, key, lang) {
    if (!_sbIn(PEOPLE_NOUNS[lang], key)) return false;
    return _sbIn(PEOPLE_ARTICLES[lang], sbStripAccents(_casePrevWord(s, off).toLowerCase()));
  }

  // True when a sentence opens at `off`: the start of the text, or after
  // . ! ? and a space, with any closing quote or bracket in between.
  function _caseOpensSentence(s, off) {
    var i = off - 1;
    if (i < 0) return true;
    if (!/\s/.test(s.charAt(i))) return false;
    while (i >= 0 && /\s/.test(s.charAt(i))) i--;
    while (i >= 0 && '"\'”’)]'.indexOf(s.charAt(i)) !== -1) i--;
    return i >= 0 && '.!?'.indexOf(s.charAt(i)) !== -1;
  }

  // True when a lowercase word in the middle of a sentence takes a capital in
  // `lang` anyway: an English day, month, language or "I", an English title in
  // front of a name, an abbreviated title, the name that follows one, or a
  // people noun.
  function _caseTakesCapital(s, off, len, low, lang) {
    var key = sbStripAccents(low);
    if (_caseFollowsTitle(s, off, lang)) return true;
    if (lang === 'EN') {
      if (key === 'i' || /^i['’](m|ll|ve|d)$/.test(key)) return true;
      if (_sbIn(EN_CAPITAL_WORDS, key)) return true;
      if (_sbIn(EN_MONTH_VERBS, key)) return _caseEnMonth(s, off, len);
      if (_sbIn(TITLE_WORDS.EN, key)) return _sbDeliberateCaps(_caseNextWord(s, off + len));
    }
    if (!_casePrevIsNumber(s, off)) {
      if (_sbIn(TITLE_ABBR[lang], key) && s.charAt(off + len) === '.') return true;
      if (_sbIn(TITLE_ABBR_BARE[lang], key)) return true;
    }
    return _casePeopleNoun(s, off, key, lang);
  }

  function _caseSentence(s, lang) {
    return s.replace(_CASE_WORD_RE, function(w, off) {
      if (_sbDeliberateCaps(w)) return w;
      var low = w.toLowerCase();
      if (_caseOpensSentence(s, off) || _caseTakesCapital(s, off, w.length, low, lang)) {
        return _sbCap(low);
      }
      return low;
    });
  }

  // An elided word inside a title (dell'isola), or null when `low` is not one.
  // `opens` is true when the word starts the title or a clause in it, the only
  // place the elided part takes a capital: the word after it always does, so
  // closing a title ("La Guida dell'Isola") changes nothing.
  function _caseElision(low, lang, opens) {
    if (!CASE_ELISIONS[lang]) return null;
    var m = /^([^'’]+)(['’])(.+)$/.exec(low);
    if (!m || !_sbIn(CASE_ELISIONS[lang], sbStripAccents(m[1]))) return null;
    return (opens ? _sbCap(m[1]) : m[1]) + m[2] + _sbCap(m[3]);
  }

  function _caseTitle(s, lang) {
    // Where the first and last word sit, so they can be exempted below.
    var m, first = -1, last = -1;
    _CASE_WORD_RE.lastIndex = 0;
    while ((m = _CASE_WORD_RE.exec(s)) !== null) {
      if (first < 0) first = m.index;
      last = m.index;
    }
    if (first < 0) return s;
    var small = CASE_SMALL_WORDS_BY_LANG[lang] || CASE_SMALL_WORDS;
    return s.replace(_CASE_WORD_RE, function(w, off) {
      if (_sbDeliberateCaps(w)) return w;
      var low = w.toLowerCase(), key = sbStripAccents(low);
      var opens = off === first || _caseOpensClause(s, off);
      var edge = opens || off === last;
      var elided = _caseElision(low, lang, opens);
      if (elided !== null) return elided;
      if (!edge && _sbIn(small, key)) return low;
      if (_casePeopleNoun(s, off, key, lang)) return _sbCap(low);
      if (!edge && _sbIn(CASE_LOWER_WORDS[lang], key)) return low;
      return _sbCap(low);
    });
  }

  // True when the token opens a case region, so a field called "casework" doesn't.
  function _isCaseHead(tokLow) {
    return tokLow.slice(0, 5) === 'case:';
  }

  // The mode a {case:} head names, or '' when it names nothing recognised.
  // An unrecognised mode leaves the region's text untouched rather than
  // dropping it: a typo must never silently delete what the author wrote.
  function _caseMode(head) {
    var m = String(head).replace(/^\s+|\s+$/g, '').toLowerCase();
    return CASE_MODES[m] ? m : '';
  }

  // True when the word at `off` opens the text or follows a colon or a full
  // stop. A subtitle starts a new run, so "a" carries a capital in
  // "The Guide: A Manual for Beginners" even though it is a small word.
  function _caseOpensClause(s, off) {
    var i = off - 1;
    while (i >= 0 && /\s/.test(s.charAt(i))) i--;
    if (i < 0) return true;
    return ':.?!'.indexOf(s.charAt(i)) !== -1;
  }

  // `lang` is the body's language ('EN', 'IT', 'ES', 'FR', or '' for none),
  // which decides the language rules in sentence and title mode.
  function _applyCaseMode(s, mode, lang) {
    if (!s || !mode) return s;
    if (mode === 'upper') return s.toUpperCase();
    if (mode === 'lower') return s.toLowerCase();
    var L = String(lang || '').toUpperCase();
    return mode === 'title' ? _caseTitle(s, L) : _caseSentence(s, L);
  }

  /**
   * Splits a code block into `FIELD = expression` statements. Statements are
   * separated by newlines or ';'. A line the parser cannot read is reported
   * rather than dropped, so a typo never silently does nothing.
   */
  function parseButtonCode(code) {
    var lines = String(code === null || code === undefined ? '' : code).split(/[\n;]+/);
    var statements = [], errors = [];
    for (var i = 0; i < lines.length; i++) {
      var line = _sTrim(lines[i]);
      if (!line) continue;
      var eq = line.indexOf('=');
      var name = eq > -1 ? _sTrim(line.slice(0, eq)) : '';
      if (eq === -1 || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
        errors.push('"' + line + '" is not a FIELD = value line');
        continue;
      }
      var expr = _sTrim(line.slice(eq + 1));
      if (!expr) { errors.push('"' + name + '" has nothing to assign'); continue; }
      statements.push({ name: name, expr: expr });
    }
    return { statements: statements, errors: errors };
  }

  /**
   * Every button in a body, in document order, for the fill form to render.
   * `id` is the occurrence index — stable for a given body, which is all the UI
   * needs to map a click back to its code.
   */
  function extractButtons(body) {
    var src = (body === null || body === undefined) ? '' : String(body);
    var out = [], i = 0;
    while (i < src.length) {
      var open = src.indexOf('{', i);
      if (open === -1) break;
      var cl = src.indexOf('}', open);
      if (cl === -1) break;
      var tok = _sTrim(src.slice(open + 1, cl));
      if (!_isButtonHead(tok.toLowerCase())) { i = open + 1; continue; }
      var close = src.indexOf(BUTTON_CLOSE, cl + 1);
      if (close === -1) break;
      var attrs = _parseButtonAttrs(tok.slice(6));
      var code = src.slice(cl + 1, close);
      var parsed = parseButtonCode(code);
      out.push({
        id: 'btn' + out.length,
        label: attrs.label || 'Run',
        trim: BUTTON_TRIMS[String(attrs.trim || '').toLowerCase()] ? attrs.trim.toLowerCase() : 'no',
        code: code,
        statements: parsed.statements,
        errors: parsed.errors
      });
      i = close + BUTTON_CLOSE.length;
    }
    return out;
  }

  /**
   * Runs a button's statements against the current field values.
   * Assignments apply in order, so a later line sees an earlier line's result.
   * @returns {{ values: Object, errors: string[] }} values to write back
   */
  function applyButtonCode(statements, vals) {
    var scope = {}, values = {}, errors = [];
    for (var k in vals) { if (Object.prototype.hasOwnProperty.call(vals, k)) scope[k] = vals[k]; }
    var list = statements || [];
    for (var i = 0; i < list.length; i++) {
      var st = list[i], res = null;
      try { res = evalFormula(st.expr, scope); } catch (e) { res = null; }
      if (res === null || typeof res !== 'number' || isNaN(res)) {
        errors.push('Could not work out "' + st.expr + '"');
        continue;
      }
      scope[st.name] = res;
      values[st.name] = res;
    }
    return { values: values, errors: errors };
  }

  // ── FIELD EXTRACTOR ─────────────────────────────────────────────
  // The field a token declares, or '' when it declares none. Single source for
  // extractFields and fieldContext so the two can never disagree about what
  // counts as a field — a disagreement would label the wrong control.
  function _tokenFieldKey(t) {
    if (t.charAt(0) === '=' || t.charAt(0) === '{' ||
        t === 'endif' || t === 'else' || t === '/button' || t === '/case' ||
        t.slice(0,3) === 'if:' || t.slice(0,4) === 'var:' ||
        t.slice(0,7).toLowerCase() === 'elseif:' ||
        t.slice(0,5).toLowerCase() === 'time:' ||
        _isButtonHead(t.toLowerCase()) || _isCaseHead(t.toLowerCase()) ||
        _isGreetingHead(t.toLowerCase()) || _isPictureHead(t.toLowerCase()) ||
        _isSeasonalHead(t.toLowerCase()) || _isMyHead(t.toLowerCase()) || _isAmortizationHead(t.toLowerCase()) ||
        _isCursorHead(t.toLowerCase()) || _isImportHead(t.toLowerCase())) return '';
    var tokLow = t.toLowerCase();
    // A {gender:} token is not a field itself — it reads one, so surface that
    // field instead. It is usually declared elsewhere too; callers de-duplicate.
    if (tokLow.slice(0,7) === 'gender:') return sbGenderTokenField(t.slice(7));
    if (tokLow.slice(0,9) === 'formtext:' || tokLow.slice(0,9) === 'formdate:' || tokLow.slice(0,9) === 'formmenu:') {
      return _formFieldName(tokLow, t.slice(9));
    }
    return t;
  }

  // Returns unique field names for the overlay form.
  function extractFields(body) {
    var vars = [], re = /\{([^}]+)\}/g, m;
    while ((m = re.exec(body)) !== null) {
      var key = _tokenFieldKey(m[1].replace(/^\s+|\s+$/g, ''));
      if (key && vars.indexOf(key) === -1) vars.push(key);
    }
    return vars;
  }

  // ── FIELD CONTEXT ───────────────────────────────────────────────
  // The literal text sitting either side of a field token, so a fill form can
  // read like the snippet — "Rate Plan: [ Refundable ] per night" — instead of
  // labelling a control with a bare key like {MENU_1yvog3p}.
  //
  // Only text between this token and its neighbours counts, clipped at the
  // nearest newline: what is written on the next line says nothing about the
  // value chosen on this one. Every other token is a boundary and never
  // content, so a {button}'s code block and a {= } formula can't leak into a
  // label as if they were prose.
  //
  // MIRRORED in app/public/mobile/index.html (sbFieldContext) — mobile cannot
  // load this module. scripts/check-snippets.js asserts the two agree.
  var CTX_MAX = 40;

  // Show what the guest will read: resolveBody strips these markers, so a label
  // that kept them would quote text that never actually appears.
  function _ctxClean(s) {
    return String(s)
      .replace(/\*\*/g, '')
      .replace(/\[\/?(?:blue|yellow|red)\]/g, '')
      .replace(/\s+/g, ' ')
      .replace(/^\s+|\s+$/g, '');
  }

  // `before` truncates from the left and `after` from the right: the words
  // nearest the control are the ones that explain it.
  function _ctxClip(s, keepTail) {
    if (s.length <= CTX_MAX) return s;
    return keepTail ? '…' + s.slice(s.length - CTX_MAX) : s.slice(0, CTX_MAX) + '…';
  }

  /**
   * @param {string} body
   * @returns {Object} { FIELD_KEY: { before: string, after: string } }
   */
  function fieldContext(body) {
    var src = (body === null || body === undefined) ? '' : String(body);
    var re = /\{([^}]+)\}/g, m, toks = [];
    while ((m = re.exec(src)) !== null) {
      toks.push({
        start: m.index,
        end:   m.index + m[0].length,
        key:   _tokenFieldKey(m[1].replace(/^\s+|\s+$/g, ''))
      });
    }

    var out = {};
    for (var i = 0; i < toks.length; i++) {
      var tk = toks[i];
      // First occurrence wins — a field repeated later is the same input.
      if (!tk.key || Object.prototype.hasOwnProperty.call(out, tk.key)) continue;
      var before = src.slice(i > 0 ? toks[i - 1].end : 0, tk.start);
      var after  = src.slice(tk.end, i < toks.length - 1 ? toks[i + 1].start : src.length);
      var nl = before.lastIndexOf('\n');
      if (nl !== -1) before = before.slice(nl + 1);
      nl = after.indexOf('\n');
      if (nl !== -1) after = after.slice(0, nl);
      out[tk.key] = {
        before: _ctxClip(_ctxClean(before), true),
        after:  _ctxClip(_ctxClean(after), false)
      };
    }
    return out;
  }

  // ── FORM FIELD CONFIG BUILDER ───────────────────────────────────
  function _sTrim(s) { return String(s).replace(/^\s+|\s+$/g, ''); }

  // Derives type/options/default from {formtext/date/menu:} tokens.
  //
  // {formmenu:} carries three optional attributes beyond `name`:
  //   default=X[,Y]  — preselected option(s); silently dropped when not declared
  //   multiple=yes   — the field accepts several picks, joined with ", " on output
  //   cols=N         — field width in characters (presentation only)
  //   other=LABEL    : an Other choice whose typed text is the value (cfg.other)
  function buildFormFieldCfg(body) {
    var cfg = {}, re = /\{([^}]+)\}/g, m;
    while ((m = re.exec(body)) !== null) {
      var t = m[1].replace(/^\s+|\s+$/g, '');
      var tokLow = t.toLowerCase();
      var prefix = null;
      if (tokLow.slice(0,9) === 'formtext:') prefix = 'formtext';
      else if (tokLow.slice(0,9) === 'formdate:') prefix = 'formdate';
      else if (tokLow.slice(0,9) === 'formmenu:') prefix = 'formmenu';
      if (!prefix) continue;
      var rest = t.slice(9);
      var key = _formFieldName(tokLow, rest);
      if (!key) continue;
      if (cfg[key]) continue;
      var defM = /(?:^|;)\s*default\s*=\s*([^;]+)/i.exec(_formAttrSrc(tokLow, rest));
      var defVal = defM ? defM[1].replace(/^\s+|\s+$/g, '') : '';
      if (prefix === 'formdate') {
        cfg[key] = _dateCfg(_formAttrSrc(tokLow, rest), defVal);
      } else if (prefix === 'formmenu') {
        var menuSet = _parseMenuSettings(rest);
        var attrs = menuSet.attrs;
        var opts = menuSet.options;
        var multi = /(?:^|;)\s*multiple\s*=\s*(?:yes|true|1)\s*(?:;|$)/i.test(attrs);
        var colsM = /(?:^|;)\s*cols\s*=\s*(\d+)/i.exec(attrs);
        // Only declared options can be preselected — a default naming an option
        // that no longer exists must not become an unpickable value.
        var picks = defVal
          ? defVal.split(',').map(_sTrim).filter(function(d){ return opts.indexOf(d) !== -1; })
          : [];
        if (!multi) picks = picks.slice(0, 1);
        // A single-choice menu that declares no usable default opens on its
        // first option rather than on an empty one. "None" is not an answer the
        // grammar can express here: one option has to win. Left empty, a menu
        // the operator never touched resolved to nothing and the sentence
        // around it shipped with a hole in it ("...pas possible d'effectuer ,
        // car..."). A `multiple=yes` menu is exempt — picking none of several
        // is a real answer there.
        if (!multi && !picks.length && opts.length) picks = [opts[0]];
        var menu = { type: 'dd', opts: opts.join('\n'), default: picks.join(', ') };
        if (multi) menu.multiple = true;
        if (colsM) {
          var cols = parseInt(colsM[1], 10);
          if (cols > 0) menu.cols = cols;
        }
        var menuLink = _linkAttr(attrs);
        if (menuLink) menu.link = menuLink;
        if (menuSet.other) menu.other = menuSet.other;
        cfg[key] = menu;
      } else {
        cfg[key] = _numberOrTextCfg(_formAttrSrc(tokLow, rest), defVal);
      }
    }
    return cfg;
  }

  // ── NUMBER FIELD ────────────────────────────────────────────────
  // A number is declared as an attribute on {formtext:}, not as its own
  // {formnumber:} token, and that is a deliberate constraint rather than a
  // shortcut. Every parser reads a token's prefix with a literal slice(9):
  // 'formtext:', 'formdate:' and 'formmenu:' are all exactly nine characters,
  // and 'formnumber:' is eleven. A new token would have to land in 24 places
  // across this file and the phone's copy, in lockstep, before it rendered
  // anywhere. The attribute costs none of them, and it degrades the right way:
  // a surface too old to read `type=` still draws a text box, where an
  // unrecognised token would have dropped the field out of the form entirely.
  //
  // The user-facing product hides all of this. Number is its own field type
  // next to Date/Time, Text and Choice; the shared spelling underneath is an
  // implementation detail nobody authoring a snippet has to know.
  var NUMBER_FORMATS = ['plain', 'currency', 'percent'];

  // A declared default reaches every renderer in one plain spelling: "1.200,50"
  // arrives as "1200.5", which every box shows and sbToNumber reads back as the
  // same number. A default that is not a number at all opens the box empty.
  //
  // Empty stays empty. sbToNumber reads '' as 0 because an unanswered field
  // contributes nothing to a sum, but "no default" and "a default of zero"
  // are different statements about the form and must not collapse.
  function _numberDefault(defVal) {
    if (defVal === '') return '';
    var n = sbToNumber(defVal);
    return n === null ? '' : String(n);
  }

  // A text field that holds a person's name says so with `format=name`, and
  // what is typed into it prints with a name's capitals: "giovanni rossi"
  // becomes "Giovanni Rossi" (see sbFormatPersonName). A field whose own name
  // says it holds one (guest_name, nome) needs no attribute at all (see
  // sbIsPersonNameKey), so `format=plain` is how an author says no: print it
  // exactly as typed. It stays a text field in every other respect, so a
  // surface that cannot read the format still draws the same box and prints
  // the value as typed. Any other format on a text field is a typo and reads
  // as no format at all, the same way an unknown `type` does.
  // `label=Add: first number` names the box in the fill form. It is a caption
  // and nothing else: drawn above the box on every surface that fills a snippet
  // in, never printed, and read by nothing but the renderers. A release from
  // before it existed ignores the attribute, so the field still fills in.
  //
  // MIRRORED in app/public/mobile/index.html (sbLabelAttr).
  function _labelAttr(attrSrc) {
    var m = /(?:^|;)\s*label\s*=\s*([^;]+)/i.exec(attrSrc);
    return m ? m[1].replace(/^\s+|\s+$/g, '') : '';
  }

  // ── FILL FROM LINK: WHERE A FIELD'S VALUE IS ON A PAGE ──────────
  // `link=` tells the fill form where to find this field's value on a web page
  // the person pastes in. Two ways to point at it, both described by words the
  // AUTHOR writes, so the product itself names no trade:
  //
  //   link=after:Start date        the text right after the label "Start date"
  //   link=before:Boxes|Box        the number written before "Boxes" or "Box",
  //                                added up over every place it appears
  //
  // `|` separates alternatives (a page writes "1 Box" but "2 Boxes"). A rule
  // with no recognised `after:` / `before:` is a bare label and reads as after:,
  // which is what a label usually means. Reading the page is the fill form's
  // job (shared/fill-form.js, readFromPage); the engine only parses the rule,
  // once, so every surface and every builder agrees on what it says.
  //
  // `;` and `}` end the attribute and the token, so a label cannot hold them.
  // Writers strip them (see _linkValue).
  //
  // MIRRORED in app/public/mobile/index.html (sbParseLinkRule) and
  // app/src/lib/linkRule.ts.
  var LINK_MODES = ['after', 'before'];

  /**
   * A `link=` value as { mode, words }, or null when it says nothing usable.
   * @param {*} raw  'after:Start date', 'before:Boxes|Box', or a bare label
   */
  function sbParseLinkRule(raw) {
    var v = String(raw === null || raw === undefined ? '' : raw)
      .replace(/[;{}\r\n]/g, ' ').replace(/\s+/g, ' ').replace(/^\s+|\s+$/g, '');
    if (v === '') return null;
    var mode = 'after', rest = v, c = v.indexOf(':');
    if (c > -1) {
      var head = v.slice(0, c).replace(/^\s+|\s+$/g, '').toLowerCase();
      if (LINK_MODES.indexOf(head) !== -1) { mode = head; rest = v.slice(c + 1); }
    }
    var parts = rest.split('|'), words = [];
    for (var i = 0; i < parts.length; i++) {
      var w = parts[i].replace(/^\s+|\s+$/g, '');
      if (w !== '' && words.indexOf(w) === -1) words.push(w);
    }
    return words.length ? { mode: mode, words: words } : null;
  }

  // The rule in its one written spelling, or '' when there is none. What the
  // parsed config carries and what every writer emits, so a token read and
  // written back comes out identical.
  function _linkValue(raw) {
    var r = sbParseLinkRule(raw);
    return r ? r.mode + ':' + r.words.join('|') : '';
  }

  function _linkAttr(attrSrc) {
    var m = /(?:^|;)\s*link\s*=\s*([^;]+)/i.exec(attrSrc);
    return m ? _linkValue(m[1]) : '';
  }

  // LONG TEXT: `long=yes` asks for a box that holds several lines (a note, an
  // address, a message to pass on). It is still a text field: a release from
  // before the attribute draws the one-line box and prints what is typed. What
  // is typed prints as written, line breaks and all, so a long text is never
  // re-cased as a person's name, whatever the field is called.
  //
  // MIRRORED in app/public/mobile/index.html (sbTextCfg).
  function _textCfg(attrSrc, defVal) {
    var out = { type: 'text', 'default': defVal };
    var isLong = /(?:^|;)\s*long\s*=\s*(?:yes|true|1)\s*(?:;|$)/i.test(attrSrc);
    if (isLong) out.long = true;
    var fmtM = /(?:^|;)\s*format\s*=\s*([A-Za-z]+)/i.exec(attrSrc);
    var fmt = fmtM ? fmtM[1].toLowerCase() : '';
    if (isLong) out.format = 'plain';
    else if (fmt === 'name' || fmt === 'plain') out.format = fmt;
    var label = _labelAttr(attrSrc);
    if (label) out.label = label;
    var link = _linkAttr(attrSrc);
    if (link) out.link = link;
    return out;
  }

  function _numberOrTextCfg(attrSrc, defVal) {
    var typeM = /(?:^|;)\s*type\s*=\s*([A-Za-z]+)/i.exec(attrSrc);
    // An unrecognised type is a typo, not a field type the product has, so it
    // reads as the plain text field the token meant before `type` existed.
    if (!typeM || typeM[1].toLowerCase() !== 'number') {
      return _textCfg(attrSrc, defVal);
    }
    var fmtM = /(?:^|;)\s*format\s*=\s*([A-Za-z]+)/i.exec(attrSrc);
    var fmt = fmtM ? fmtM[1].toLowerCase() : '';
    // Same rule as `type`: `format=dollars` is a mistake to absorb here,
    // not a format to hand to a renderer that has no idea what it means.
    var format = NUMBER_FORMATS.indexOf(fmt) === -1 ? 'plain' : fmt;
    var out = { type: 'number', format: format, 'default': _numberDefault(defVal) };
    // `currency` is only meaningful alongside format=currency, so it is not
    // carried on a plain or percent field where nothing would read it.
    if (format === 'currency') {
      var curM = /(?:^|;)\s*currency\s*=\s*([A-Za-z]{3})/i.exec(attrSrc);
      var cur = curM ? curM[1].toUpperCase() : '';
      out.currency = Object.prototype.hasOwnProperty.call(CURRENCIES, cur) ? cur : DEFAULT_CURRENCY;
    }
    var label = _labelAttr(attrSrc);
    if (label) out.label = label;
    var link = _linkAttr(attrSrc);
    if (link) out.link = link;
    return out;
  }

  // ── NUMBER FIELD TOKEN WRITER ───────────────────────────────────
  // The React dashboard (FormNumberDialog) builds number fields and cannot
  // import extension source, so src/lib/formNumberToken.ts mirrors this writer
  // and formNumberField.test.ts pins the two against each other. Same
  // arrangement as buildFormMenuToken and buildFormButtonToken: one writer
  // here, so the two cannot drift into emitting different tokens for the same
  // choices.
  //
  // `plain` and the default currency are left unwritten: both are what the
  // parser falls back to, so spelling them would only lengthen the token.
  function buildFormNumberToken(cfg) {
    var c = cfg || {};
    var name = String(c.name === undefined ? '' : c.name).replace(/[^A-Za-z0-9_]/g, '');
    if (!/^[A-Za-z_]/.test(name)) name = 'NUM_' + name;
    var format = NUMBER_FORMATS.indexOf(c.format) === -1 ? 'plain' : c.format;
    // Anything that ends a token or splits it across two lines of the body has
    // to go, or the writer could emit a snippet that no longer parses.
    var value = String(c['default'] === undefined ? '' : c['default'])
      .replace(/[;{}]/g, ' ').replace(/\s+/g, '');
    var out = '{formtext: name=' + name + '; type=number';
    if (format !== 'plain') out += '; format=' + format;
    if (format === 'currency') {
      var cur = String(c.currency || '').toUpperCase();
      if (Object.prototype.hasOwnProperty.call(CURRENCIES, cur) && cur !== DEFAULT_CURRENCY) {
        out += '; currency=' + cur;
      }
    }
    if (value !== '') out += '; default=' + value;
    // The caption goes last: it is free text, and everything else is a fixed word.
    // `;`, braces and line breaks would end the token or split it, so they go.
    var label = String(c.label === undefined ? '' : c.label)
      .replace(/[;{}\r\n]/g, ' ').replace(/\s+/g, ' ').replace(/^\s+|\s+$/g, '');
    if (label !== '') out += '; label=' + label;
    var link = _linkValue(c.link);
    if (link !== '') out += '; link=' + link;
    return out + '}';
  }

  // The next free NAME_n for a body, for whichever prefix a builder hands out.
  // Counts a bare {NUM_1} as well as a declared one: to the engine they are the
  // same field, and handing the name out twice would wire two controls to one
  // value.
  function nextFieldName(body, prefix) {
    var p = String(prefix || '').replace(/[^A-Za-z0-9_]/g, '');
    var used = {}, re = new RegExp(p + '([0-9]+)', 'gi'), m;
    while ((m = re.exec(String(body || ''))) !== null) used[m[1]] = 1;
    var n = 1;
    while (used[String(n)]) n++;
    return p + n;
  }

  function nextNumberName(body) { return nextFieldName(body, 'NUM_'); }

  // ── FORM DATE TOKEN WRITER ──────────────────────────────────────
  // Serializes a {formdate:} token from the Date/Time builder — the exact
  // inverse of _dateCfg, so every token this writes parses back to the same
  // kind and format.
  //
  // MIRRORED in app/src/lib/formDateToken.ts, for the same reason as the number
  // and menu writers: the React dashboard cannot import extension source (see
  // app/CLAUDE.md §6). Change both together.
  //
  // No `default=` is written. A date or time field already opens on now (see
  // nowDefault in shared/fill-form.js), which is the answer nearly every one of
  // them wants, and a stale hardcoded date is worse than no default at all.
  function buildFormDateToken(cfg) {
    var c = cfg || {};
    var type = (c.type === 'time' || c.type === 'datetime') ? c.type : 'date';
    var name = String(c.name === undefined ? '' : c.name).replace(/[^A-Za-z0-9_]/g, '');
    if (!/^[A-Za-z_]/.test(name)) name = (type === 'time' ? 'TIME_' : 'DATE_') + name;
    var out = '{formdate: name=' + name;
    // `date` is what the token has always meant, so it is left unwritten: a
    // shorter token that parses back the same.
    if (type !== 'date') out += '; type=' + type;
    var after = String(c.after === undefined ? '' : c.after).replace(/[^A-Za-z0-9_]/g, '');
    if (after !== '' && /^[A-Za-z_]/.test(after) && type !== 'time') {
      out += '; after=' + after;
    }
    var fmt = _dateFormatOk(type,
      String(c.format === undefined ? '' : c.format).replace(/^\s+|\s+$/g, ''));
    if (fmt) out += '; format=' + fmt;
    var link = _linkValue(c.link);
    if (link !== '') out += '; link=' + link;
    return out + '}';
  }

  // ── AUTOMATIC DATE TOKEN WRITER ─────────────────────────────────
  // Serializes a {time:} token from the Date/Time builder — the inverse of
  // sbParseTimeToken, so every token this writes resolves to what the builder
  // previewed.
  //
  // Unlike {formdate:}, this is not a field: nobody fills it in. It is worked
  // out when the snippet expands, the way {greeting} is.
  //
  // MIRRORED in app/src/lib/formTimeToken.ts — the React dashboard cannot
  // import extension source (see app/CLAUDE.md §6). Change both together.
  //
  // A shift or a time the parser would ignore is dropped rather than written:
  // a token carrying `shift=whenever` resolves to today, which reads as a
  // working token printing the wrong day.
  function buildFormTimeToken(cfg) {
    var c = cfg || {};
    // `;` `{` `}` end a token or split it across two lines of the body, so no
    // caller can make this emit something that stops parsing.
    var fmt = String(c.format === undefined ? '' : c.format)
      .replace(/[;{}]/g, ' ').replace(/\s+/g, ' ').replace(/^ | $/g, '');
    var out = '{time: ' + (fmt || 'YYYY-MM-DD');
    var shift = String(c.shift === undefined ? '' : c.shift)
      .replace(/[;{}]/g, ' ').replace(/\s+/g, ' ').replace(/^ | $/g, '');
    if (shift !== '' && sbShiftIsValid(shift)) out += '; shift=' + shift;
    var at = String(c.at === undefined ? '' : c.at).replace(/\s+/g, '');
    // `at` is only meaningful when the format prints a clock. Written beside a
    // date-only format it would change nothing a reader can see.
    if (at !== '' && sbAtIsValid(at) && /[Hhms]/.test(fmt)) {
      out += '; at=' + at;
    }
    return out + '}';
  }

  // ── DATE RANGE TOKEN WRITER ─────────────────────────────────────
  // Two dates and the span between them, written as one block.
  //
  // The span is two different numbers and the difference matters: 1 to 3
  // September is 2 apart on a calendar and 3 days if you count both ends. A
  // hotel calls the first nights, a rental calls it days, a clinic calls it
  // sessions - so the engine writes the arithmetic and the author writes the
  // word. Nothing here names a trade (see the root CLAUDE.md).
  //
  // `calendar` rather than `day` because the count has to stay whole: `day`
  // divides elapsed milliseconds and answers 2.04 across the October clock
  // change, or 1.83 once the operator picks a time of day.
  //
  // MIRRORED in app/src/lib/dateRangeToken.ts - the React dashboard cannot
  // import extension source (see app/CLAUDE.md 6). Change both together.
  var RANGE_MODES = ['between', 'inclusive', 'both'];

  // Labels and the joiner are free text going straight into the body, so the
  // characters that end a token or split a line cannot survive.
  function _rangeText(v) {
    return String(v === undefined || v === null ? '' : v)
      .replace(/[{}]/g, ' ').replace(/\s+/g, ' ').replace(/^ | $/g, '');
  }

  function _rangeName(v, fallback) {
    var n = String(v === undefined ? '' : v).replace(/[^A-Za-z0-9_]/g, '');
    return /^[A-Za-z_]/.test(n) ? n : fallback;
  }

  // One count. `+ 1` is the whole difference between the two readings.
  function _rangeCount(startName, endName, inclusive, label) {
    // datespan, not datetimediff: a range the operator entered backwards prints
    // nothing rather than a negative.
    var expr = '{= datespan(' + startName + ',' + endName + ',"' +
      (inclusive ? 'inclusive' : 'between') + '") }';
    var text = _rangeText(label);
    return text === '' ? expr : expr + ' ' + text;
  }

  function buildDateRangeToken(cfg) {
    var c = cfg || {};
    var start = _rangeName(c.start, 'START_1');
    var end = _rangeName(c.end, 'END_1');
    var mode = RANGE_MODES.indexOf(c.mode) === -1 ? 'both' : c.mode;

    var parts = [];
    // The two pickers come first when the block has to stand on its own, so the
    // fields exist before the sentence that counts them.
    if (c.withFields) {
      var type = c.withTime ? 'datetime' : 'date';
      var fmt = _dateFormatOk(type, _rangeText(c.format));
      parts.push(buildFormDateToken({ name: start, type: type, format: fmt }));
      // The closing date cannot open before the opening one. Written onto the
      // token so the rule travels with the snippet to every surface, rather
      // than living in whichever builder happened to create it.
      parts.push(buildFormDateToken({ name: end, type: type, format: fmt, after: start }));
    }

    if (mode === 'both') {
      // Counting both ends reads first: "3 days and 2 nights", not the reverse.
      var joiner = _rangeText(c.joiner);
      parts.push(_rangeCount(start, end, true, c.inclusiveLabel));
      if (joiner !== '') parts.push(joiner);
      parts.push(_rangeCount(start, end, false, c.betweenLabel));
    } else {
      parts.push(_rangeCount(start, end, mode === 'inclusive',
        mode === 'inclusive' ? c.inclusiveLabel : c.betweenLabel));
    }
    return parts.join(' ');
  }

  // ── FORM MENU TOKEN WRITER ──────────────────────────────────────
  // Serializes a {formmenu:} token from an insert-dialog config — the exact
  // inverse of the formmenu branch above, so every token this writes parses
  // back to the same options / default / multiple / cols.
  //
  // `,` `;` `{` `}` are the token grammar's own delimiters, so they collapse to
  // a space inside an option label rather than breaking the snippet.
  //
  // MIRRORED in app/src/lib/formMenuToken.ts — the React dashboard cannot import
  // extension source (see app/CLAUDE.md §6). Change both together.
  function _menuSafe(s) {
    return _sTrim(String(s).replace(/[,;{}]/g, ' ').replace(/\s+/g, ' '));
  }

  // Reads a formmenu cfg `default` ("A, B") back into the picked options. Every
  // renderer preselects from this, so the separator is defined in one place.
  function formMenuPicks(defaultStr) {
    if (defaultStr === null || defaultStr === undefined) return [];
    return String(defaultStr).split(',').map(_sTrim).filter(function(v){ return v !== ''; });
  }

  function buildFormMenuToken(cfg) {
    var c = cfg || {};
    var opts = [], seen = {};
    var raw = c.options || [];
    for (var i = 0; i < raw.length; i++) {
      var o = _menuSafe(raw[i]);
      if (o !== '' && !seen[o]) { seen[o] = 1; opts.push(o); }
    }

    // A blank name is written as no `name=` at all, matching Text Blaze — the
    // parser then keys the menu from the token itself. A name that was typed
    // but is not a usable identifier is repaired rather than emitted broken.
    var name = String(c.name || '').replace(/[^A-Za-z0-9_]/g, '');
    if (name !== '' && !/^[A-Za-z_]/.test(name)) name = 'MENU_' + name;

    var picks = [];
    var sel = c.selected || [];
    for (var j = 0; j < sel.length; j++) {
      var p = _menuSafe(sel[j]);
      if (opts.indexOf(p) !== -1 && picks.indexOf(p) === -1) picks.push(p);
    }
    if (!c.multiple) picks = picks.slice(0, 1);

    var out = '{formmenu: ' + opts.join(',') + (name === '' ? '' : '; name=' + name);
    if (picks.length) out += '; default=' + picks.join(',');
    if (c.multiple) out += '; multiple=yes';
    var cols = parseInt(c.cols, 10);
    if (cols > 0) out += '; cols=' + cols;
    var link = _linkValue(c.link);
    if (link !== '') out += '; link=' + link;
    if (c.print === false) out += '; print=no';
    // `other` is the Other choice's label, or absent for a menu without one.
    // A label emptied by sanitising is still a wish for the choice, so it
    // falls back to the default word rather than dropping it.
    if (typeof c.other === 'string') out += '; other=' + (_menuSafe(c.other) || MENU_OTHER_LABEL);
    return out + '}';
  }

  // ── BUTTON TOKEN WRITER ─────────────────────────────────────────
  // Serializes a {button …}code{/button} token from an insert-dialog config —
  // the inverse of extractButtons(), so every token this writes parses back.
  //
  // MIRRORED in app/src/lib/formButtonToken.ts — the React dashboard cannot
  // import extension source (app/CLAUDE.md §6). Change both together.
  function _btnLabelSafe(s) {
    // `"` would close the attribute; braces would end the token early.
    return _sTrim(String(s).replace(/["{}]/g, '').replace(/\s+/g, ' '));
  }

  function _btnExprSafe(s) {
    // ';' and newlines separate statements; braces end the token.
    return _sTrim(String(s).replace(/[;{}\r\n]/g, ' ').replace(/\s+/g, ' '));
  }

  function buildFormButtonToken(cfg) {
    var c = cfg || {};
    var lines = [], raw = c.lines || [];
    for (var i = 0; i < raw.length; i++) {
      var field = String(raw[i].field || '').replace(/[^A-Za-z0-9_]/g, '');
      var expr = _btnExprSafe(raw[i].expr || '');
      if (!field || !expr) continue;
      if (!/^[A-Za-z_]/.test(field)) field = 'F' + field;
      lines.push(field + ' = ' + expr);
    }

    var head = '{button';
    var label = _btnLabelSafe(c.label || '');
    if (label) head += ' label="' + label + '"';
    var trim = String(c.trim || '').toLowerCase();
    if (BUTTON_TRIMS[trim] && trim !== 'no') head += ' trim=' + trim;
    return head + '}' + lines.join('; ') + BUTTON_CLOSE;
  }

  // ── PLACEHOLDER ENGINE (double-brace only) ──────────────────────
  function parsePlaceholders(body) {
    var regex = /\{\{([a-zA-Z0-9_]+)\}\}/g, found = {}, result = [], match;
    while ((match = regex.exec(body)) !== null) {
      if (!found[match[1]]) { found[match[1]] = true; result.push(match[1]); }
    }
    return result;
  }

  function interpolateSnippet(body, varMap) {
    return body.replace(/\{\{([a-zA-Z0-9_]+)\}\}/g, function(match, key) {
      return Object.prototype.hasOwnProperty.call(varMap, key) ? varMap[key] : match;
    });
  }

  // ── TEMPLATE VALIDATOR ──────────────────────────────────────────
  // Structural faults that make resolveBody() emit visibly wrong output while
  // failing silently — the user only finds out after pasting to a guest.
  // Walks the same tokenizer as resolveBody so a verdict here matches what the
  // engine actually does with the body.
  //
  // Deliberately narrow: only faults with no legitimate authoring reason. A
  // stray "{" around prose or code still resolves to an unknown field (and is
  // dropped), but that shape is common enough in real bodies that flagging it
  // would be noise, not a signal.
  //
  // MIRRORED in app/src/lib/statusSignals.ts (the dashboard cannot import
  // extension source — see app/CLAUDE.md §6). Change both together.
  function validateTemplate(body) {
    var src = (body === null || body === undefined) ? '' : String(body);
    var i = 0, depth = 0, caseDepth = 0;
    while (i < src.length) {
      if (src.charAt(i) !== '{') { i++; continue; }
      if (src.charAt(i + 1) === '{') {
        var dcl = src.indexOf('}}', i + 2);
        if (dcl === -1) return _invalid('unterminated-token');
        i = dcl + 2; continue;
      }
      var cl = src.indexOf('}', i);
      if (cl === -1) return _invalid('unterminated-token');
      var tok = src.slice(i + 1, cl).replace(/^\s+|\s+$/g, '');
      if (tok.slice(0, 3) === 'if:') {
        depth++;
      } else if (tok === 'endif') {
        if (depth === 0) return _invalid('orphan-branch');
        depth--;
      } else if (tok === 'else' || tok.slice(0, 7).toLowerCase() === 'elseif:') {
        if (depth === 0) return _invalid('orphan-branch');
      } else if (_isButtonHead(tok.toLowerCase())) {
        // An unclosed button prints its own code block at the guest. A closed one
        // is skipped whole — the block is code, not text to be validated.
        var bClose = src.indexOf(BUTTON_CLOSE, cl + 1);
        if (bClose === -1) return _invalid('unclosed-button');
        i = bClose + BUTTON_CLOSE.length;
        continue;
      } else if (tok === '/button') {
        return _invalid('orphan-branch');
      } else if (_isCaseHead(tok.toLowerCase())) {
        // A case region wraps ordinary body text, so unlike a button it is NOT
        // skipped whole — what is inside it still has to validate.
        caseDepth++;
      } else if (tok === '/case') {
        if (caseDepth === 0) return _invalid('orphan-branch');
        caseDepth--;
      }
      i = cl + 1;
    }
    if (caseDepth > 0) return _invalid('unclosed-case');
    if (depth > 0) return _invalid('unclosed-if');
    return { ok: true, code: null, message: '' };
  }

  var VALIDATION_MESSAGES = {
    'unterminated-token': 'A { is never closed — it prints literally instead of filling in.',
    'orphan-branch': 'A branch tag has no matching {if:} — the condition is ignored.',
    'unclosed-if': 'An {if:} is never closed with {endif} — its content is dropped.',
    'unclosed-button': 'A {button} is never closed with {/button} — its code prints as text.',
    'unclosed-case': 'A {case:} is never closed with {/case} — the text after it is not cased.'
  };

  function _invalid(code) {
    return { ok: false, code: code, message: VALIDATION_MESSAGES[code] };
  }

  // ── PUBLIC API ──────────────────────────────────────────────────
  var API = {
    resolveBody:       resolveBody,
    extractFields:     extractFields,
    fieldContext:      fieldContext,
    validateTemplate:  validateTemplate,
    buildFormFieldCfg: buildFormFieldCfg,
    buildFormNumberToken: buildFormNumberToken,
    nextNumberName:    nextNumberName,
    buildFormDateToken: buildFormDateToken,
    buildFormTimeToken: buildFormTimeToken,
    buildDateRangeToken: buildDateRangeToken,
    RANGE_MODES:       RANGE_MODES,
    sbCalendarDayDiff: sbCalendarDayDiff,
    sbResolveDateSpan: sbResolveDateSpan,
    sbIsCalendarUnit:  sbIsCalendarUnit,
    nextFieldName:     nextFieldName,
    NAMED_SHIFTS:      NAMED_SHIFTS,
    sbNamedShift:      sbNamedShift,
    sbApplyShift:      sbApplyShift,
    sbApplyAt:         sbApplyAt,
    sbShiftIsValid:    sbShiftIsValid,
    sbAtIsValid:       sbAtIsValid,
    DATE_FORMATS:      DATE_FORMATS,
    TIME_FORMATS:      TIME_FORMATS,
    buildFormMenuToken: buildFormMenuToken,
    formMenuPicks:     formMenuPicks,
    buildFormButtonToken: buildFormButtonToken,
    extractButtons:    extractButtons,
    parseButtonCode:   parseButtonCode,
    applyButtonCode:   applyButtonCode,
    parsePlaceholders: parsePlaceholders,
    interpolateSnippet: interpolateSnippet,
    evalFormula:       evalFormula,
    sbToNumber:        sbToNumber,
    sbAmortization:    sbAmortization,
    sbAmortizationText: sbAmortizationText,
    sbFormatNumber:    sbFormatNumber,
    sbFormatDateValue: sbFormatDateValue,
    CURRENCIES:        CURRENCIES,
    evalCondition:     evalCondition,
    sbNameGender:      sbNameGender,
    sbFormatDate:      sbFormatDate,
    sbLongDate:        sbLongDate,
    sbDateLang:        sbDateLang,
    DATE_WORDS:        DATE_WORDS,
    LONG_FORMAT:       LONG_FORMAT,
    sbParseLinkRule:   sbParseLinkRule,
    LINK_MODES:        LINK_MODES,
    sbGreetingSlot:    sbGreetingSlot,
    sbGreetingText:    sbGreetingText,
    sbParseTimeToken:  sbParseTimeToken,
    sbFormatPersonName: sbFormatPersonName,
    sbIsPersonNameKey: sbIsPersonNameKey,
    PERSON_NAME_WORDS: PERSON_NAME_WORDS,
    PERSON_NAME_STEMS: PERSON_NAME_STEMS,
    NOT_PERSON_WORDS:  NOT_PERSON_WORDS,
    sbApplyCaseMode:   _applyCaseMode,
    sbApplyCaseModeHtml: _applyCaseModeHtml,
    sbEscapeHtml:      sbEscapeHtml,
    CURSOR_MARK:       CURSOR_MARK,
    sbSplitCursor:     sbSplitCursor,
    sbParsePicture:    sbParsePicture,
    sbPictureHtml:     sbPictureHtml,
    buildPictureToken: buildPictureToken,
    PICTURE_SIZES:     PICTURE_SIZES
  };

  // UMD: supports browser globals, CommonJS (Node), and AMD.
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = API;
  } else if (typeof define === 'function' && define.amd) {
    define(function() { return API; });
  } else {
    root.SBFormulaEngine = API;
  }

}(typeof globalThis !== 'undefined' ? globalThis : typeof self !== 'undefined' ? self : this));
