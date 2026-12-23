/**
 * FiboTokens: counting each use of a snippet, a prompt or a Brain.
 *
 * Every day has free uses of each kind; past them a use takes one FiboToken,
 * and on Pro nothing is counted. The server decides and keeps the count
 * (fibotoken_spend, services/supabase/migrations/20261118120000_fibotokens.sql).
 * This module is the device's half, written once for every surface:
 *
 *   - check()   may these uses go ahead? Answered from the last count this
 *               device knows, so handing text out never waits for the network;
 *   - add()     a use happened: it joins a queue, sent in the background;
 *   - params()  what one queued use sends to fibotoken_spend;
 *   - answered(), failed(), withStatus()  what came back.
 *
 * A use made without a connection is never blocked. It waits in the queue and
 * is counted, on the day it happened, once the connection is back.
 *
 * Everything here is pure: a state goes in, a new state comes out. createDevice()
 * adds the storage and the calls, which each surface hands over. The phone
 * carries a generated copy (scripts/sync-token-use.js).
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.SBTokenUse = api;
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var STORAGE_KEY = 'sb_token_use';
  var BILLING_URL = 'https://app.fibonax.com/settings?tab=billing';
  // The server counts a late use at most 7 days back; an older one is let go.
  var KEEP_MS = 7 * 24 * 60 * 60 * 1000;
  var PLURAL = { snippet: 'snippets', prompt: 'prompts', brain: 'brains' };
  // As a person reads them. "Brains" is a name, so it keeps its capital.
  var LABEL = { snippet: 'snippets', prompt: 'prompts', brain: 'Brains' };

  function isKind(kind) { return Object.prototype.hasOwnProperty.call(PLURAL, kind); }
  function whole(n) { return typeof n === 'number' && isFinite(n) ? Math.max(0, Math.trunc(n)) : 0; }

  /** The calendar day on this device, as YYYY-MM-DD. */
  function dayOf(now) {
    var d = new Date(now);
    function two(n) { return (n < 10 ? '0' : '') + n; }
    return d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate());
  }

  function timeZone() {
    try { return Intl.DateTimeFormat().resolvedOptions().timeZone || null; } catch (e) { return null; }
  }

  function newUseId() {
    if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
    var b = crypto.getRandomValues(new Uint8Array(16));
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    var hex = Array.prototype.map.call(b, function (x) { return (x + 256).toString(16).slice(1); }).join('');
    return hex.slice(0, 8) + '-' + hex.slice(8, 12) + '-' + hex.slice(12, 16) + '-' + hex.slice(16, 20) + '-' + hex.slice(20);
  }

  /**
   * The stored state, read safely, for the account `uid`. The count belongs to
   * one account, so another person signing in starts without one. Queued uses
   * carry their own account and wait for it.
   */
  function read(raw, uid) {
    var data = raw && typeof raw === 'object' ? raw : {};
    var queue = (Array.isArray(data.queue) ? data.queue : []).filter(function (u) {
      return u && typeof u.id === 'string' && isKind(u.kind) && typeof u.at === 'number' && typeof u.uid === 'string';
    });
    var owner = uid === undefined ? (data.uid || null) : (uid || null);
    return { uid: owner, status: owner && data.uid === owner && data.status ? data.status : null, queue: queue };
  }

  /** What fibotoken_status answered, kept with the day it was true. */
  function withStatus(state, raw, now) {
    if (!raw || typeof raw !== 'object' || typeof raw.balance !== 'number') return state;
    var status = { from: Date.parse(raw.counting_from), pro: raw.pro === true, balance: whole(raw.balance), day: dayOf(now), free: {}, left: {} };
    Object.keys(PLURAL).forEach(function (kind) {
      var row = raw[PLURAL[kind]] || {};
      status.free[kind] = whole(row.free);
      status.left[kind] = whole(row.left);
    });
    return { uid: state.uid, status: status, queue: state.queue };
  }

  function counting(status, now) { return !(status && now < status.from); }

  /** Free uses left today, before the queue: a new day starts full. */
  function leftOf(status, kind, now) {
    return status.day === dayOf(now) ? status.left[kind] : status.free[kind];
  }

  /**
   * May these uses go ahead? `kinds` has one entry per use: ['prompt', 'brain']
   * for a prompt that carries a Brain. Yes whenever this device cannot tell:
   * no count yet, no connection, before counting starts.
   *
   * @returns {{ok: true}|{ok: false, kind: string, free: number, balance: number, needed: number}}
   */
  function check(state, kinds, now, online) {
    var status = state.status;
    if (!status || status.pro || online === false || !counting(status, now)) return { ok: true };
    var today = dayOf(now), left = {}, balance = status.balance;
    Object.keys(PLURAL).forEach(function (kind) { left[kind] = leftOf(status, kind, now); });
    // Uses on their way to the server are already spent.
    state.queue.forEach(function (use) {
      if (use.uid !== state.uid || dayOf(use.at) !== today) return;
      if (left[use.kind] > 0) left[use.kind] -= 1; else balance = Math.max(0, balance - 1);
    });
    var needed = 0, blocked = null;
    kinds.forEach(function (kind) {
      if (left[kind] > 0) { left[kind] -= 1; return; }
      needed += 1;
      if (needed > balance && !blocked) blocked = kind;
    });
    if (!blocked) return { ok: true };
    return { ok: false, kind: blocked, free: status.free[blocked], balance: balance, needed: needed };
  }

  /** Uses that happened, one per kind listed, added to the queue. */
  function add(state, kinds, now, online) {
    if (!state.uid || !counting(state.status, now)) return state;
    var uses = kinds.filter(isKind).map(function (kind) {
      return { id: newUseId(), uid: state.uid, kind: kind, at: now, late: online === false };
    });
    return { uid: state.uid, status: state.status, queue: state.queue.concat(uses) };
  }

  /** The next use to send for this account, or null. */
  function next(state) {
    for (var i = 0; i < state.queue.length; i++) if (state.queue[i].uid === state.uid) return state.queue[i];
    return null;
  }

  /** The fibotoken_spend call for one use. The time goes along only when it is late. */
  function params(use) {
    return {
      p_kind: use.kind, p_use_id: use.id, p_time_zone: timeZone(),
      p_used_at: use.late ? new Date(use.at).toISOString() : null, p_offline: use.late
    };
  }

  function without(queue, id) { return queue.filter(function (u) { return u.id !== id; }); }

  /** The server's answer to one use: it leaves the queue and the count moves. */
  function answered(state, use, answer, now) {
    var status = state.status;
    if (status && answer && answer.paid_by === 'pro') {
      status = Object.assign({}, status, { pro: true });
    } else if (status && answer && !answer.error && answer.paid_by !== 'not_started') {
      var today = dayOf(now);
      var left = {};
      Object.keys(PLURAL).forEach(function (kind) { left[kind] = leftOf(status, kind, now); });
      if (dayOf(use.at) === today) left[use.kind] = whole(answer.free_left);
      status = Object.assign({}, status, { pro: false, balance: whole(answer.balance), day: today, left: left });
    }
    return { uid: state.uid, status: status, queue: without(state.queue, use.id) };
  }

  /** The use could not be sent: it stays, as a late one. */
  function failed(state, use) {
    return {
      uid: state.uid, status: state.status,
      queue: state.queue.map(function (u) { return u.id === use.id ? Object.assign({}, u, { late: true }) : u; })
    };
  }

  function dropOld(state, now) {
    var queue = state.queue.filter(function (u) { return now - u.at < KEEP_MS; });
    return queue.length === state.queue.length ? state : { uid: state.uid, status: state.status, queue: queue };
  }

  /**
   * The words of the window shown when a use cannot go ahead
   * (SBFillFormUI.usesDialog). `phone`: Pro is bought on the dashboard, which
   * a phone cannot open, so the second button only closes the window.
   */
  function notice(blocked, phone) {
    var many = LABEL[blocked.kind];
    var none = blocked.balance === 0;
    return {
      title: none ? 'Today’s free ' + many + ' are used up' : 'Not enough FiboTokens',
      text: (none
        ? 'You have used your ' + blocked.free + ' free ' + many + ' for today, and you have no FiboTokens left.'
        : 'This needs ' + blocked.needed + ' FiboTokens and you have ' + blocked.balance + '.') +
        ' Your free uses come back tomorrow. To keep going now, buy FiboTokens' +
        (phone ? '. Pro has no limit: get it on a computer at app.fibonax.com.' : ' or get Pro, which has no limit.'),
      buy: 'Buy FiboTokens',
      pro: phone ? 'Not now' : 'Get Pro'
    };
  }

  /**
   * Runs `go` when these uses may go ahead, at once in the usual case. When
   * the count says no, the server is asked first: the person may have bought
   * FiboTokens, or got Pro, a moment ago somewhere else. Still no: `stop` with
   * the words to show. No answer from the server never blocks anyone.
   *
   * @param {Object} o
   * @param {string[]} o.kinds
   * @param {function(): Object} o.state   the state this surface holds
   * @param {function(): Promise<Object>} o.refresh   the state after asking the server
   * @param {function(): boolean} o.online
   * @param {function()} o.go
   * @param {function()} [o.late]   instead of `go` when the server was asked
   *   first, for a surface that may only copy inside the tap
   * @param {function(Object)} o.stop
   * @param {boolean} [o.phone]   the phone's words (see notice)
   */
  function guard(o) {
    var first = check(o.state(), o.kinds, Date.now(), o.online());
    if (first.ok) { o.go(); return; }
    var settled = false;
    function settle(answer) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (answer.ok) (o.late || o.go)(); else o.stop(notice(answer, o.phone === true));
    }
    // A slow connection: go by the count this device has.
    var timer = setTimeout(function () { settle(first); }, 2500);
    o.refresh().then(function (state) {
      settle(state ? check(state, o.kinds, Date.now(), true) : { ok: true });
    }, function () { settle({ ok: true }); });
  }

  /**
   * "Free uses left today: 12 snippets, 10 prompts, 5 Brains.", from what
   * fibotoken_status answered, or '' when nothing is counted.
   */
  function leftLine(raw) {
    if (!raw || raw.counting !== true || raw.pro === true) return '';
    return 'Free uses left today: ' + Object.keys(PLURAL).map(function (kind) {
      var n = whole((raw[PLURAL[kind]] || {}).left);
      return n + ' ' + (n === 1 ? LABEL[kind].slice(0, -1) : LABEL[kind]);
    }).join(', ') + '.';
  }

  /**
   * One device's counter: the state kept in storage and the queue sent in turn.
   *
   * @param {Object} io
   * @param {function(): Promise<Object>} io.load   the stored state
   * @param {function(Object): Promise} io.save
   * @param {function(): Promise<string|null>} io.user   the signed-in account's id
   * @param {function(string, Object): Promise} io.rpc   calls a database function.
   *   Rejects when it did not get through; an error with `permanent` true is a
   *   request the server will never take, so that use is let go
   * @param {function(): boolean} io.online
   */
  function createDevice(io) {
    var writes = Promise.resolve();
    var sending = null;

    // Changes run one after another, so two uses at once cannot undo each other.
    function change(fn) {
      var job = writes.then(function () {
        return Promise.all([io.load(), io.user()]).then(function (got) {
          var before = read(got[0], got[1]);
          var after = fn(before);
          return Promise.resolve(io.save(after)).then(function () { return after; });
        });
      });
      writes = job.then(function () {}, function () {});
      return job;
    }

    function refresh() {
      return io.user().then(function (uid) {
        if (!uid) return null;
        return io.rpc('fibotoken_status', { p_time_zone: timeZone() }).then(function (raw) {
          return change(function (state) { return state.uid === uid ? withStatus(state, raw, Date.now()) : state; });
        });
      });
    }

    function sendAll() {
      return change(function (state) { return dropOld(state, Date.now()); }).then(function (state) {
        var use = next(state);
        if (!use) return null;
        return io.rpc('fibotoken_spend', params(use)).then(function (answer) {
          // Signed out in between: the use waits for its account.
          if (answer && answer.error === 'signed_out') return null;
          return change(function (s) { return answered(s, use, answer, Date.now()); }).then(sendAll);
        }, function (err) {
          if (err && err.permanent) {
            return change(function (s) { return { uid: s.uid, status: s.status, queue: without(s.queue, use.id) }; }).then(sendAll);
          }
          return change(function (s) { return failed(s, use); }).then(function () { return null; });
        });
      });
    }

    /** Sends what waits, one use at a time; a second call joins the first. */
    function flush() {
      if (!sending) {
        sending = sendAll().then(function () { sending = null; }, function (err) { sending = null; throw err; });
      }
      return sending;
    }

    return {
      refresh: refresh,
      flush: flush,
      /** Uses that happened. Kept first, sent after. */
      record: function (kinds) {
        return change(function (state) { return add(state, kinds, Date.now(), io.online()); }).then(function (state) {
          if (!next(state)) return null;
          // A flush already on its last use may have read the queue before this
          // one joined it, so go round once more.
          return flush().then(flush).then(function () { return state.status ? null : refresh(); });
        });
      },
      /** What waits, and then the count as the server has it. */
      sync: function () { return flush().then(refresh); }
    };
  }

  return {
    STORAGE_KEY: STORAGE_KEY, BILLING_URL: BILLING_URL,
    read: read, withStatus: withStatus, check: check, add: add, next: next, params: params,
    answered: answered, failed: failed, dropOld: dropOld, notice: notice, guard: guard, leftLine: leftLine,
    createDevice: createDevice
  };
}));
