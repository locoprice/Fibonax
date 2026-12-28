// ── FIBONAX BACKGROUND v2.32.0 — Fix: Notion sync no longer overwrites manually-edited snippets ──
importScripts('../auth/auth.js');
// The shared memory pack, for a prompt that carries a Brain (promptTexts below).
importScripts('../shared/memory-pack.js');
// The Pomodoro timer's rules (sbFocusApply below).
importScripts('../shared/focus-timer.js');
// Counting uses against the free daily uses and FiboTokens (sbTokens below).
importScripts('../shared/token-use.js');
// What usually comes next after a snippet (sbRefreshNext below).
importScripts('../shared/usage-analytics.js');
// The prompt menu's list, as it is cached (refreshPromptCache below).
importScripts('../shared/prompt-cache.js');
// Your details, for {my: …} in snippets and wishes (refreshMyDetails below).
importScripts('../shared/my-details.js');

var SUPA_URL = SB_SUPA_URL;

// Authed GET. Returns the parsed JSON body, or [] when not signed in.
function supaFetch(table, qs) {
  return new Promise(function(resolve) {
    sbAuthHeaders(function(err, headers) {
      if (err || !headers) { resolve([]); return; }
      _supaFetchWithHeaders(table, qs, headers, false, resolve);
    });
  });
}

function _supaFetchWithHeaders(table, qs, headers, retried, resolve) {
  fetch(SUPA_URL + '/rest/v1/' + table + '?' + qs, {
    headers: { 'apikey': headers.apikey, 'Authorization': headers.Authorization }
  }).then(function(r) {
    if (r.status === 401 && !retried) {
      sbRefreshToken(function(rerr, fresh) {
        if (rerr || !fresh) { resolve([]); return; }
        _supaFetchWithHeaders(table, qs,
          { apikey: SB_SUPA_ANON_KEY, Authorization: 'Bearer ' + fresh.access_token },
          true, resolve);
      });
      return;
    }
    if (!r.ok) { resolve([]); return; }
    r.json().then(resolve, function(){ resolve([]); });
  }).catch(function() { resolve([]); });
}

// Every row a query matches, a page at a time, or a rejection that says why.
// supaFetch answers [] on any failure, which suits a list that may simply be
// empty; it does not suit the Brain suggestion, which reads the whole library
// and would offer the wrong Brain, confidently, from a page that never came.
// Pages because the server stops a read at its row cap without a word.
var PAGE_ROWS = 1000;
function supaFetchAll(table, qs) {
  return new Promise(function(resolve, reject) {
    sbAuthHeaders(function(err, headers) {
      if (err || !headers) { reject(new Error('not signed in')); return; }
      var rows = [];
      function page(offset, auth, retried) {
        fetch(SUPA_URL + '/rest/v1/' + table + '?' + qs + '&limit=' + PAGE_ROWS + '&offset=' + offset, {
          headers: { 'apikey': auth.apikey, 'Authorization': auth.Authorization }
        }).then(function(r) {
          if (r.status === 401 && !retried) {
            sbRefreshToken(function(rerr, fresh) {
              if (rerr || !fresh) { reject(new Error('not signed in')); return; }
              page(offset, { apikey: SB_SUPA_ANON_KEY, Authorization: 'Bearer ' + fresh.access_token }, true);
            });
            return;
          }
          if (!r.ok) { reject(new Error(table + ' answered HTTP ' + r.status)); return; }
          return r.json().then(function(data) {
            if (!Array.isArray(data)) { reject(new Error(table + ' did not answer with a list')); return; }
            rows = rows.concat(data);
            if (data.length === PAGE_ROWS) page(offset + PAGE_ROWS, auth, false);
            else resolve(rows);
          });
        }).catch(reject);
      }
      page(0, headers, false);
    });
  });
}

// ── ANALYTICS-001: log per-trigger events from content.js ─────────
// Stamps user_id from the live session (overrides any payload value to prevent spoofing).
function supaPost(table, body) {
  return new Promise(function(resolve, reject) {
    sbAuthHeaders(function(err, headers) {
      if (err || !headers) { reject(new Error('not_authed')); return; }
      sbCurrentUserId(function(uid) {
        var payload = Object.assign({}, body || {});
        if (uid) payload.user_id = uid;
        fetch(SUPA_URL + '/rest/v1/' + table, {
          method: 'POST',
          headers: {
            'apikey': headers.apikey,
            'Authorization': headers.Authorization,
            'Content-Type': 'application/json',
            'Prefer': 'return=minimal'
          },
          body: JSON.stringify(payload)
        }).then(resolve, reject);
      });
    });
  });
}

chrome.runtime.onMessage.addListener(function(msg, sender, sendResponse) {
  if (msg && msg.type === 'log_event' && msg.payload) {
    supaPost('snippet_events', msg.payload).catch(function() {});
    sbRecordUses(['snippet']);
    try { sendResponse({ ok: true }); } catch(e) {}
    return true;
  }
  // One use of a saved prompt from the """ menu: bumps its shared counter and
  // logs the use, tagged as a computer use, in one call (see the migration
  // 20261030120000_usage_device_and_prompt_events.sql).
  if (msg && msg.type === 'log_prompt_use' && typeof msg.prompt_id === 'string' && msg.prompt_id) {
    supaRpc('increment_prompt_usage', { p_prompt_id: msg.prompt_id, p_device: 'computer' }).catch(function(e) {
      if (!e || e.message !== 'not_authed') console.warn('[Fibonax] prompt use not recorded:', e);
    });
    sbRecordUses(msg.brain ? ['prompt', 'brain'] : ['prompt']);
    try { sendResponse({ ok: true }); } catch(e) {}
    return true;
  }
  // Uses with no log of their own: a Brain copied in the popup, and what the
  // Context panel put into a chat.
  if (msg && msg.type === 'token_uses' && Array.isArray(msg.kinds)) {
    sbRecordUses(msg.kinds);
    try { sendResponse({ ok: true }); } catch(e) {}
    return true;
  }
  // A page or the popup is about to say the free uses are used up: ask the
  // server first, in case FiboTokens or Pro were bought a moment ago.
  if (msg && msg.type === 'token_refresh') {
    sbTokens.refresh().then(function(state) {
      try { sendResponse({ ok: true, state: state }); } catch(e) {}
    }, function(e) {
      console.warn('[Fibonax] could not read the FiboToken count:', e && e.message);
      try { sendResponse({ ok: false }); } catch(e2) {}
    });
    return true;
  }
});

// ── FIBOTOKENS: this browser's count ──────────────────────────────
// The worker is the only writer. It keeps the count and the uses still to be
// sent in chrome.storage.local, where every page and the popup read the count
// before they hand anything out (shared/token-use.js holds the rules).
var sbTokens = SBTokenUse.createDevice({
  load: function() {
    return new Promise(function(resolve) {
      chrome.storage.local.get(SBTokenUse.STORAGE_KEY, function(d) { resolve(d && d[SBTokenUse.STORAGE_KEY]); });
    });
  },
  save: function(state) {
    return new Promise(function(resolve, reject) {
      var next = {};
      next[SBTokenUse.STORAGE_KEY] = state;
      chrome.storage.local.set(next, function() {
        if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message)); else resolve();
      });
    });
  },
  user: function() { return new Promise(function(resolve) { sbCurrentUserId(resolve); }); },
  rpc: function(fn, params) {
    return supaRpc(fn, params).catch(function(e) {
      // A request the server will never take, whatever the connection does.
      if (e && (e.message === 'rpc_400' || e.message === 'rpc_422')) e.permanent = true;
      throw e;
    });
  },
  online: function() { return navigator.onLine !== false; }
});

function sbSessionUser(session) { return (session && session.user_id) || null; }

function sbRecordUses(kinds) {
  sbTokens.record(kinds).catch(function(e) {
    console.warn('[Fibonax] a use could not be counted yet:', e && e.message);
  });
}

// Sends the uses made offline and reads the count again. Runs with every
// library refresh, so a pack bought in the dashboard is known on the next tab.
function sbTokenSync() {
  sbTokens.sync().catch(function(e) {
    if (!e || e.message !== 'not_authed') console.warn('[Fibonax] could not read the FiboToken count:', e && e.message);
  });
}

// ── MEMORY-001: working-memory reads for the composer picker ──────
//
// Two calls, deliberately. memory_index returns everything the ranking needs
// (name, summary, token_estimate, labels) and NO bodies, so opening the picker
// is cheap no matter how large the library is. Bodies are fetched only for the
// shards a step's budget actually admits.
//
// These go through supaFetch, so they carry the user's own session and RLS
// decides what comes back. The token-authenticated memory_mcp_* functions are
// for the headless MCP server, which has no session; the extension has one and
// must not use a shared secret instead.
function memoryIndex() {
  return Promise.all([
    supaFetch('memory_steps',
      'select=key,name,token_budget,sort_order,memory_step_labels(label_id,weight)&order=sort_order.asc'),
    // deleted_at=is.null keeps trashed shards out of the picker. RLS still shows
    // them to their owner, deliberately, so the dashboard can list a trash view;
    // filtering is each surface's job, and the memory_mcp_* functions do the
    // same for the MCP server.
    // review_status=neq.archived: an archived item is kept to be restored, not
    // to be added to a chat (AI-KNOWLEDGE P2).
    supaFetch('memory_shards',
      'select=id,name,summary,token_estimate,pinned,priority,memory_shard_labels(label_id)&deleted_at=is.null&review_status=neq.archived')
  ]).then(function(res) {
    return { steps: res[0] || [], shards: res[1] || [] };
  });
}

// memory_shards.id is a uuid column. Anything that is not uuid-shaped must
// never reach the filter, because PostgREST casts the WHOLE in.() list at once:
// one bad value fails the entire request rather than just its own row.
var MEMORY_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// snippets.id is TEXT, not uuid, and more than half the production library
// predates uuids entirely (ids like `s17798785560855oo`). So a snippet id has no
// safe alphabet to assume and every value is double-quoted, which is how
// PostgREST takes a list item containing a comma, a space or a parenthesis.
function inListQuoted(values) {
  return values.map(function(v) {
    return '"' + String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
  }).join(',');
}

/**
 * Bodies for the ids the user accepted in the injection panel.
 *
 * Takes `{id, kind}` pairs, never bare ids, because the kinds live in
 * different tables, some with different id types, and there is no one query that
 * serves them all. Reading only memory_shards was the original defect: a snippet id
 * matched nothing there, and because it is not uuid-shaped it also made the
 * request 400, so the whole batch came back empty and every accepted item was
 * inserted as a heading over a blank line.
 *
 * Rows come back tagged with their kind. A snippet id and a shard id are drawn
 * from different spaces and 59 snippets are themselves uuid-shaped, so keying
 * the result on the id alone would be one collision away from serving the wrong
 * body.
 *
 * RLS composes exactly as knowledge_search did: this carries the user's own JWT
 * and each table applies its own policy, so nothing is readable here that the
 * search did not already return.
 *
 * Snippet rows also carry `lang` and `bodies`, because the panel inserts ONE
 * translation of each fact and a translation can live inside another row's
 * `bodies` map rather than in a row of its own. The panel picks the one body
 * with SBMemoryPack.bodyForLang, the same precedence expansion uses. Every
 * translation is never inserted at once: that would multiply the package and
 * make the budget a fiction.
 */
function memoryBodies(items) {
  var list = Array.isArray(items) ? items : [];
  var shardIds = [];
  var snippetIds = [];
  var promptIds = [];

  for (var i = 0; i < list.length; i++) {
    var entry = list[i];
    if (!entry || !entry.id) continue;
    var id = String(entry.id);
    if (entry.kind === 'snippet') snippetIds.push(id);
    else if (!MEMORY_ID_RE.test(id)) continue;
    else if (entry.kind === 'prompt') promptIds.push(id);
    else shardIds.push(id);
  }

  function tag(kind) {
    return function(rows) {
      var out = [];
      for (var j = 0; j < (rows || []).length; j++) {
        var row = { kind: kind, id: rows[j].id, body: rows[j].body || '' };
        if (kind === 'snippet') {
          row.lang = rows[j].lang || '';
          row.bodies = (rows[j].bodies && typeof rows[j].bodies === 'object') ? rows[j].bodies : {};
        }
        out.push(row);
      }
      return out;
    };
  }

  var jobs = [];
  if (shardIds.length) {
    jobs.push(supaFetch('memory_shards',
      'select=id,body&deleted_at=is.null&review_status=neq.archived&id=in.(' + shardIds.join(',') + ')').then(tag('memory')));
  }
  if (snippetIds.length) {
    jobs.push(supaFetch('snippets',
      'select=id,lang,body,bodies&is_active=is.true&review_status=neq.archived&id=in.(' + inListQuoted(snippetIds) + ')').then(tag('snippet')));
  }
  if (promptIds.length) {
    // A prompt keeps its text in `content`; the alias hands it back as `body`.
    jobs.push(supaFetch('prompts',
      'select=id,body:content&review_status=neq.archived&id=in.(' + promptIds.join(',') + ')').then(tag('prompt')));
  }
  if (!jobs.length) return Promise.resolve([]);

  return Promise.all(jobs).then(function(batches) {
    var rows = [];
    for (var k = 0; k < batches.length; k++) rows = rows.concat(batches[k]);
    return rows;
  });
}

// ── MEMORY-002 I1: retrieval for the injection panel ──────────────
//
// A separate helper from supaPost, which stamps user_id into the body. That is
// right for a table insert and wrong for an RPC: knowledge_search takes named
// p_* parameters, and an extra key makes PostgREST reject the call.
//
// knowledge_search is SECURITY INVOKER on purpose, so this carries the user's
// own JWT and RLS decides what comes back. See the migration for why promoting
// it to definer would hand every caller everyone's rows.
function supaRpc(fn, params) {
  return new Promise(function(resolve, reject) {
    sbAuthHeaders(function(err, headers) {
      if (err || !headers) { reject(new Error('not_authed')); return; }
      fetch(SUPA_URL + '/rest/v1/rpc/' + fn, {
        method: 'POST',
        headers: {
          'apikey': headers.apikey,
          'Authorization': headers.Authorization,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(params || {})
      }).then(function(r) {
        if (!r.ok) { reject(new Error('rpc_' + r.status)); return; }
        return r.json().then(resolve, reject);
      }, reject);
    });
  });
}

// Updates the rows a filter matches and answers with them as saved. RLS
// decides what may be written, so an empty answer means nothing was: the
// caller tells that apart from success rather than assuming it.
function supaPatch(table, qs, body) {
  return new Promise(function(resolve, reject) {
    sbAuthHeaders(function(err, headers) {
      if (err || !headers) { reject(new Error('not_authed')); return; }
      fetch(SUPA_URL + '/rest/v1/' + table + '?' + qs, {
        method: 'PATCH',
        headers: {
          'apikey': headers.apikey,
          'Authorization': headers.Authorization,
          'Content-Type': 'application/json',
          'Prefer': 'return=representation'
        },
        body: JSON.stringify(body || {})
      }).then(function(r) {
        if (!r.ok) { reject(new Error(table + ' answered HTTP ' + r.status)); return; }
        return r.json().then(function(rows) { resolve(Array.isArray(rows) ? rows : []); }, reject);
      }, reject);
    });
  });
}

// "Don't warn me about this snippet again", ticked on the unfinished-text
// warning. Saved on the snippet itself so every device and the editor see it,
// then written into the expansion cache at once, so the very next expansion
// already honours it rather than waiting for the next sync.
function setCheckUnfinished(id, on) {
  return supaPatch('snippets', 'id=eq.' + encodeURIComponent(id) + '&select=id,check_unfinished',
    { check_unfinished: on }).then(function(rows) {
    if (!rows.length) return false;
    return new Promise(function(resolve) {
      chrome.storage.local.get('snippets', function(data) {
        var list = (data && Array.isArray(data.snippets)) ? data.snippets : null;
        if (chrome.runtime.lastError || !list) { resolve(true); return; }
        var next = list.map(function(s) {
          return s && s.id === id ? Object.assign({}, s, { check_unfinished: on }) : s;
        });
        chrome.storage.local.set({ snippets: next }, function() {
          if (chrome.runtime.lastError) {
            console.warn('[Fibonax] expansion cache write:', chrome.runtime.lastError.message);
          }
          resolve(true);
        });
      });
    });
  });
}

/**
 * Prompts that carry a Brain, finished: each Brain's items where its token
 * sits, as "Copy whole Brain" hands them out (SBMemoryPack.resolvePromptBrains,
 * shared/memory-pack.js). One read for every Brain the prompts name, however
 * many prompts ask. Read here, as every memory read is, because a content
 * script runs in the page's world. Live Brains and live items only, archived
 * items left out, pinned first and newest next, the order the popup and the
 * phone use. A Brain the reader cannot see (a teammate's behind a shared
 * prompt, one in the trash) becomes one visible line in the prompt; a read
 * that fails says so in the same place, never silently.
 */
function promptTexts(texts, plain) {
  var list = (texts || []).map(function(t) { return String(t == null ? '' : t); });
  var seen = {};
  var ids = [];
  list.forEach(function(t) {
    SBMemoryPack.promptBrainRefs(t).forEach(function(r) {
      if (!seen[r.id]) { seen[r.id] = true; ids.push(r.id); }
    });
  });
  // Each prompt comes back with the sentence a surface shows when a Brain was
  // left out (SBMemoryPack.brainGapNote), '' when none was.
  function finish(lookup, fallbackReason) {
    return list.map(function(t) {
      return {
        text: SBMemoryPack.resolvePromptBrains(t, lookup, fallbackReason, plain),
        note: SBMemoryPack.brainGapNote(SBMemoryPack.promptBrainGaps(t, lookup, fallbackReason))
      };
    });
  }
  if (!ids.length) return Promise.resolve(finish({}, 'missing'));
  // Ids come from the token's own pattern (36 hex characters and dashes), so
  // they are safe in the filter as they are.
  ids = ids.join(',');
  return Promise.all([
    supaFetchAll('memory_spaces', 'select=id,name&deleted_at=is.null&id=in.(' + ids + ')'),
    supaFetchAll('memory_shards',
      'select=space_id,name,body&deleted_at=is.null&review_status=neq.archived&space_id=in.(' + ids + ')' +
      '&order=pinned.desc,updated_at.desc,id.asc')
  ]).then(function(res) {
    var lookup = {};
    (res[0] || []).forEach(function(b) { lookup[b.id] = { name: b.name, items: [] }; });
    (res[1] || []).forEach(function(it) {
      if (lookup[it.space_id]) lookup[it.space_id].items.push({ name: it.name, body: it.body || '' });
    });
    return finish(lookup, 'missing');
  }, function(err) {
    console.error('[Fibonax] Could not read the Brain a prompt carries:', err && err.message);
    return finish({}, 'failed');
  });
}

/**
 * memory_bodies rows, the prompts among them finished by promptTexts, so the
 * Context panel inserts a Brain's items and never the token. The items go in
 * plain, without the block's own markers: the panel wraps what it inserts in
 * that block already. A finished prompt is counted again: the search counted
 * the token, not the Brain, and the panel budgets on this number.
 *
 * A prompt with blanks is filled in by the panel first, so it also comes back
 * as written, with the text of each Brain reference beside it, for the Brain
 * to go in after the answers (SBMemoryPack.putBrains).
 */
function withPromptBrains(rows) {
  var list = rows || [];
  var prompts = list.filter(function(row) { return row.kind === 'prompt'; });
  if (!prompts.length) return Promise.resolve(list);
  var written = prompts.map(function(row) { return row.body; });
  var refs = [];
  written.forEach(function(text) {
    if (SBMemoryPack.promptBlanks(text).length) refs = refs.concat(SBMemoryPack.brainTokens(text));
  });
  return promptTexts(written.concat(refs), true).then(function(done) {
    var brains = {};
    refs.forEach(function(ref, i) { brains[ref] = done[written.length + i].text; });
    prompts.forEach(function(row, i) {
      if (SBMemoryPack.promptBlanks(written[i]).length) {
        row.written = written[i];
        row.brains = brains;
      }
      row.body = done[i].text;
      row.tokens = SBMemoryPack.estimateTokens(done[i].text);
      // Its Brain went in with it, which is a Brain use as well.
      row.brain = SBMemoryPack.brainWentIn(written[i], done[i].text);
    });
    return list;
  });
}

/**
 * Rank candidates for a draft. Summaries and scores, never bodies: the panel
 * lists what it found before anything is fetched to insert.
 *
 * Brain items and prompts. Snippets are text to expand, not context, and
 * listing them buried the Brain items. The search leaves prompts out unless
 * they are asked for by name, which is why 'prompt' is spelled out here.
 *
 * `kinds` narrows that to one of the two, for the panel's Prompts and Brains
 * choices. It can only narrow: anything else in it is ignored, and a list
 * that names neither gets both, so a snippet still never reaches the panel.
 */
function knowledgeSearch(query, limit, kinds) {
  var offered = ['memory', 'prompt'];
  var wanted = offered.filter(function(kind) {
    return Array.isArray(kinds) && kinds.indexOf(kind) !== -1;
  });
  return supaRpc('knowledge_search', {
    p_query: query || null,
    p_kinds: wanted.length ? wanted : offered,
    p_label_ids: null,
    p_container_ids: null,
    p_limit: typeof limit === 'number' ? limit : 40
  });
}

/**
 * Brain items by id, as the Context panel lists them: name, summary and size,
 * in the shape of a knowledge_search row, never the text. The panel asks for
 * the items a prompt usually goes in with ("usually added together").
 *
 * Live items only, as everywhere else: a trashed or archived item is not
 * suggested. The reader's own JWT, so RLS decides what comes back. Ids are
 * checked against the uuid pattern before they reach the filter, and the list
 * is short by design.
 */
function memoryFacts(ids) {
  var wanted = (Array.isArray(ids) ? ids : []).map(String).filter(function(id) {
    return MEMORY_ID_RE.test(id);
  }).slice(0, 21);
  if (!wanted.length) return Promise.resolve([]);
  return supaFetch('memory_shards',
    'select=id,name,summary,token_estimate,review_status&deleted_at=is.null&review_status=neq.archived' +
    '&id=in.(' + wanted.join(',') + ')').then(function(rows) {
    return (rows || []).map(function(row) {
      return {
        kind: 'memory', source_id: row.id, title: row.name, summary: row.summary || '',
        tokens: row.token_estimate || 0, rank: 0, review_status: row.review_status
      };
    });
  });
}

chrome.runtime.onMessage.addListener(function(msg, sender, sendResponse) {
  if (!msg) return;

  if (msg.type === 'memory_facts') {
    memoryFacts(msg.ids).then(function(rows) {
      try { sendResponse({ ok: true, rows: rows }); } catch(e) {}
    }, function() {
      try { sendResponse({ ok: false }); } catch(e) {}
    });
    return true;
  }

  if (msg.type === 'knowledge_search') {
    knowledgeSearch(msg.query, msg.limit, msg.kinds).then(function(rows) {
      try { sendResponse({ ok: true, rows: rows || [] }); } catch(e) {}
    }, function() {
      try { sendResponse({ ok: false }); } catch(e) {}
    });
    return true;
  }

  if (msg.type === 'memory_index') {
    memoryIndex().then(function(data) {
      try { sendResponse({ ok: true, data: data }); } catch(e) {}
    }, function() {
      try { sendResponse({ ok: false }); } catch(e) {}
    });
    return true;
  }

  if (msg.type === 'memory_bodies') {
    memoryBodies(msg.items).then(withPromptBrains).then(function(rows) {
      try { sendResponse({ ok: true, rows: rows }); } catch(e) {}
    }, function() {
      try { sendResponse({ ok: false }); } catch(e) {}
    });
    return true;
  }

  // Prompts finished before they go out: the """ menu asks once per menu for
  // the prompts the popup cached, tokens and all; the popup asks when a prompt
  // is copied. One reader for both, so they hand out the same text.
  if (msg.type === 'prompt_texts') {
    var texts = Array.isArray(msg.texts) ? msg.texts.slice(0, 100) : [];
    promptTexts(texts).then(function(done) {
      try {
        sendResponse({
          ok: true,
          texts: done.map(function(d) { return d.text; }),
          notes: done.map(function(d) { return d.note; })
        });
      } catch(e) {}
    }, function() {
      try { sendResponse({ ok: false }); } catch(e) {}
    });
    return true;
  }

  // The Brains a capture can go to, with what the Brain suggestion reads:
  // each Brain's description and every item's name and summary
  // (SBMemoryChunk.suggestBrain). Save to Brain and the popup's chat capture
  // both ask here, so they offer the same list in the same order and suggest
  // from the same words the phone does.
  if (msg.type === 'memory_spaces') {
    Promise.all([
      supaFetchAll('memory_spaces',
        'select=id,name,description&deleted_at=is.null&order=is_default.desc,name.asc,id.asc'),
      supaFetchAll('memory_shards',
        'select=space_id,name,summary&deleted_at=is.null&order=id.asc')
    ]).then(function(res) {
      try { sendResponse({ ok: true, rows: res[0], items: res[1] }); } catch(e) {}
    }, function(err) {
      console.error('[Fibonax] Could not load the Brains to save into:', err && err.message);
      try { sendResponse({ ok: false }); } catch(e) {}
    });
    return true;
  }

  // Writes one shard. The page never calls this itself: a content script runs
  // in the page's world, so giving it the session would hand every site the
  // user visits a way to write into their memory.
  if (msg.type === 'memory_save') {
    supaRpc('memory_save_shard', msg.payload || {}).then(function(id) {
      try { sendResponse({ ok: true, id: id }); } catch(e) {}
    }, function() {
      try { sendResponse({ ok: false }); } catch(e) {}
    });
    return true;
  }

  // The unfinished-text switch, from the warning in the page or the popup.
  // Only this one column, and only a yes or no: the page never writes a
  // snippet's content through here.
  if (msg.type === 'snippet_check_unfinished') {
    if (typeof msg.id !== 'string' || msg.id === '' || typeof msg.on !== 'boolean') {
      try { sendResponse({ ok: false }); } catch(e) {}
      return;
    }
    setCheckUnfinished(msg.id, msg.on).then(function(saved) {
      try { sendResponse({ ok: saved }); } catch(e) {}
    }, function(err) {
      console.error('[Fibonax] Could not save the unfinished-text switch:', err && err.message);
      try { sendResponse({ ok: false }); } catch(e) {}
    });
    return true;
  }
});

// ── FILL FROM LINK: read a pasted page for a fill form ────────────
// The page is fetched by the read-link server function, never from here: one
// reader for every surface, the phone included, so the same link can never
// read two ways (see extension/shared/fill-form.js). This only carries the
// call. The overlay asks here because a content script runs in the page's
// world and must never hold the session; the popup asks here too, so both go
// through one path.
//
// Answers { ok: true, pieces } or { ok: false, error } with a code that
// SBFillForm.linkText words: the server's own, 'offline' when Fibonax could
// not be reached, 'failed' when its reply could not be read, 'unauthorized'
// when there is no session or it cannot be refreshed.
//
// The link is never logged: it can work like a password to the page it opens.
function readLink(url, lang) {
  return new Promise(function(resolve) {
    sbAuthHeaders(function(err, headers) {
      if (err || !headers) { resolve({ ok: false, error: _readLinkAuthError(err) }); return; }
      _readLinkWithHeaders(url, lang, headers, false, resolve);
    });
  });
}

// A refresh that failed for want of a network is not a signed-out session, and
// telling someone offline to sign in again sends them the wrong way.
function _readLinkAuthError(reason) {
  return reason === 'refresh_transient' ? 'offline' : 'unauthorized';
}

function _readLinkWithHeaders(url, lang, headers, retried, resolve) {
  fetch(SUPA_URL + '/functions/v1/read-link', {
    method: 'POST',
    headers: {
      'apikey': headers.apikey,
      'Authorization': headers.Authorization,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ url: url, lang: lang })
  }).then(function(r) {
    if (r.status === 401 && !retried) {
      sbRefreshToken(function(rerr, fresh) {
        if (rerr || !fresh) { resolve({ ok: false, error: _readLinkAuthError(rerr) }); return; }
        _readLinkWithHeaders(url, lang,
          { apikey: SB_SUPA_ANON_KEY, Authorization: 'Bearer ' + fresh.access_token },
          true, resolve);
      });
      return;
    }
    return r.json().then(null, function() { return null; }).then(function(data) {
      if (r.ok && data && data.ok === true && Array.isArray(data.pieces)) {
        resolve({ ok: true, pieces: data.pieces });
        return;
      }
      if (data && typeof data.error === 'string' && data.error) {
        resolve({ ok: false, error: data.error });
        return;
      }
      // Turned away again with a token refreshed a moment ago.
      if (r.status === 401) { resolve({ ok: false, error: 'unauthorized' }); return; }
      // No code of ours: the platform answered instead of the function, for
      // instance a 404 while it is not deployed.
      console.error('[Fibonax] read-link answered HTTP ' + r.status +
        (data ? ' without an error code' : ' with a body that is not JSON'));
      resolve({ ok: false, error: 'failed' });
    });
  }).catch(function() {
    resolve({ ok: false, error: 'offline' });
  });
}

chrome.runtime.onMessage.addListener(function(msg, sender, sendResponse) {
  if (!msg || msg.type !== 'read_link') return;
  readLink(typeof msg.url === 'string' ? msg.url : '',
    typeof msg.lang === 'string' ? msg.lang : '').then(function(res) {
    try { sendResponse(res); } catch(e) {}
  });
  return true;
});

// ── AUTH-EXT-002/003: accept session handoff from the dashboard ───
// externally_connectable in manifest already restricts senders to the dashboard
// origin; we double-check the URL prefix as defense in depth.
//
// Preferred payload (AUTH-EXT-003) carries a one-time token_hash: redeeming it
// at /auth/v1/verify gives the extension a session of its OWN. Storing the
// dashboard's raw tokens (the original AUTH-EXT-002 shape, kept as fallback)
// shared one rotating refresh-token family between the two surfaces — whichever
// refreshed second got the family revoked, signing the extension out.
var SB_DASHBOARD_ORIGINS = ['https://app.fibonax.com/', 'https://app.sprintbrain.com/'];
chrome.runtime.onMessageExternal.addListener(function(msg, sender, sendResponse) {
  if (!sender || !sender.url || !SB_DASHBOARD_ORIGINS.some(function(o) { return sender.url.indexOf(o) === 0; })) {
    sendResponse({ ok: false, error: 'unauthorized_origin' });
    return false;
  }
  if (msg && msg.type === 'session_handoff') {
    var legacy = (msg.session && msg.session.access_token) ? msg.session : null;
    var acceptLegacy = function() {
      if (!legacy) { sendResponse({ ok: false, error: 'invalid_payload' }); return; }
      sbSetSession(legacy, function() {
        // Rebuild context menus immediately under the new identity.
        try { initMenus(); } catch(e) {}
        sendResponse({ ok: true, user_id: legacy.user_id || null });
      });
    };
    if (msg.token_hash) {
      sbVerifyTokenHash(msg.token_hash, function(err, session) {
        if (err || !session) { acceptLegacy(); return; }
        try { initMenus(); } catch(e) {}
        sendResponse({ ok: true, user_id: session.user_id || null });
      });
    } else {
      acceptLegacy();
    }
    return true; // keep the channel open for the async sendResponse
  }
  sendResponse({ ok: false, error: 'invalid_payload' });
  return false;
});

// ── LOAD SNIPPETS + FOLDERS + STATS FROM SUPABASE ─────────────────
// Shows the current user's own snippets plus any in a folder shared with them.
//
// Phase B: snippet visibility is now folder-level (View/Edit/Owner), not the
// legacy global `is_shared` flag. The accessible_snippets() RPC (SECURITY
// DEFINER, STABLE) returns personal + folder-readable rows in one call; PostgREST
// lets us project/filter/order the result set just like a table. Folders ride on
// their own RLS (own + org-readable), so shared folders surface automatically.
function loadData() {
  return new Promise(function(resolve) {
    sbCurrentUserId(function() {
      // is_active=eq.true filters out soft-disabled snippets (SNIPPET-DISABLE-001):
      // disabled rows must not appear in the right-click context menu and must
      // not expand when their shortcut is typed. The dashboard is the only
      // surface that exposes disabled snippets (so they can be re-enabled).
      // The body/field_cfg columns are not needed to draw the context
      // menu — they are here so this one fetch can also refresh the expansion
      // cache content.js reads (see writeExpansionCache below). Without them the
      // service worker had no body to cache, which is why a snippet edited on
      // the dashboard kept expanding its old text until the popup was opened.
      // body_html and bodies_html are the layouts (the formatting bar, pictures,
      // an email layout). Left out, this refresh wiped them from the cache a
      // moment after sign-in, and every formatted snippet expanded as plain
      // text. scripts/check-fill-form.js pins that every column
      // writeExpansionCache reads is asked for here.
      var snipQs = 'select=id,title,shortcut,alternative_queries,folder_id,lang,lang_group_id,sort_order,' +
        'body,bodies,body_html,bodies_html,field_cfg,pinned,review_status,check_unfinished,usage_description' +
        // Archived snippets never expand (AI-KNOWLEDGE P2), like disabled ones.
        '&is_active=eq.true&review_status=neq.archived&order=sort_order';
      Promise.all([
        supaFetch('folders',  'select=*&order=sort_order'),
        supaFetch('rpc/accessible_snippets', snipQs),
        supaFetch('snippet_stats', 'select=snippet_id,uses,last_used&order=last_used.desc.nullslast&limit=20')
      ]).then(function(res) {
        resolve({
          // `ok` separates "fetched fine, the user has no snippets" from "the
          // fetch failed". Both look like an empty array, and the expansion
          // cache must never be cleared on the second — that would silently
          // disable every trigger until the next successful sync.
          ok: Array.isArray(res[1]),
          folders:  Array.isArray(res[0]) ? res[0] : [],
          snippets: Array.isArray(res[1]) ? res[1] : [],
          stats:    Array.isArray(res[2]) ? res[2] : []
        });
      }).catch(function() { resolve({ ok: false, folders: [], snippets: [], stats: [] }); });
    });
  });
}

// ── FOLDER-ICON VOCABULARY (emoji projection of the canonical keyword set) ──
// The right-click menu is a native chrome.contextMenus tree — it can only render
// text + emoji, never SVG — so these emoji are this surface's projection of the
// SAME folder-icon vocabulary the dashboard draws with Lucide
// (app/src/lib/folderIcons.tsx) and the popup + mobile draw with _FOLDER_SVGS.
// Keep the keys in parity with FOLDER_ICON_KEYS in those files. A snippet shows
// its FOLDER's glyph (the product-wide convention — see app/public/mobile/index.html),
// so the same item shows the same icon on every surface.
var FOLDER_ICON_EMOJI = {
  folder: '📁', clipboard: '📋', home: '🏠', message: '💬', cpu: '🖥️',
  star: '⭐', key: '🔑', dollar: '💵', 'file-text': '📄', globe: '🌐'
};
// Legacy dashboard emoji → canonical key, mirroring resolveFolderIcoKey on the
// other surfaces so folders created before the vocabulary was unified keep a
// meaningful glyph; anything unknown falls back to the folder glyph.
var FOLDER_LEGACY_EMOJI = {
  '🏠': 'home', '🌍': 'globe', '🏢': 'folder', '📋': 'clipboard', '📊': 'folder',
  '💬': 'message', '✈️': 'folder', '🔧': 'key', '📝': 'file-text', '⭐': 'star'
};
function resolveFolderIcoKey(raw) {
  if (!raw) return 'folder';
  if (FOLDER_ICON_EMOJI[raw]) return raw;
  if (FOLDER_LEGACY_EMOJI[raw]) return FOLDER_LEGACY_EMOJI[raw];
  return 'folder';
}
// The emoji glyph for a folder's stored ico value (keyword key or legacy emoji).
function folderEmoji(ico) {
  return FOLDER_ICON_EMOJI[resolveFolderIcoKey(ico)];
}

// ── LANGUAGE ORDERING (EN → IT → ES → MULTI → rest) ───────────────
var LANG_ORDER = ['EN', 'IT', 'ES', 'FR', 'MULTI'];
function langRank(l) {
  var i = LANG_ORDER.indexOf((l || 'EN').toUpperCase());
  return i < 0 ? 99 : i;
}

// ── LABEL BUILDER: compact "{icon} TITLE · LANG" (shortcut dropped) ──
function snippetLabel(s, ico) {
  var title = String(s.title || 'Untitled').trim();
  var lang = s.lang ? String(s.lang).toUpperCase() : '';
  return lang ? (ico + ' ' + title + ' \u00B7 ' + lang) : (ico + ' ' + title);
}

// Child row inside a language submenu - just the language code.
function langChildLabel(s) {
  return String(s.lang || 'EN').toUpperCase();
}

// GROUP language variants (same lang_group_id) into one entry.
// Returns [{ items: [snippet, ...] }]. A snippet with no lang_group_id (or a
// group with a single member in this scope) is its own singleton entry, so it
// renders as a plain leaf rather than a needless one-item submenu.
function groupByLang(snips) {
  var groups = [];
  var byKey = {};
  snips.forEach(function(s) {
    var lg = (s.lang_group_id != null && String(s.lang_group_id).trim() !== '')
      ? 'g:' + s.lang_group_id
      : 's:' + s.id;
    if (!byKey[lg]) { byKey[lg] = { items: [] }; groups.push(byKey[lg]); }
    byKey[lg].items.push(s);
  });
  return groups;
}

// Lowest sort_order in a group (its position among siblings).
function groupMinSort(g) {
  var min = 1e9;
  g.items.forEach(function(s) {
    var v = (s.sort_order == null) ? 1e9 : s.sort_order;
    if (v < min) min = v;
  });
  return min;
}

// Order groups by sort_order then title; stable and predictable.
function sortGroups(groups) {
  return groups.slice().sort(function(a, b) {
    var sa = groupMinSort(a), sb = groupMinSort(b);
    if (sa !== sb) return sa - sb;
    var ta = (a.items[0].title || '').toLowerCase();
    var tb = (b.items[0].title || '').toLowerCase();
    return ta === tb ? 0 : (ta < tb ? -1 : 1);
  });
}

// Emit grouped snippet rows under parentId: singletons as sb-snip-<id> leaves,
// multi-language groups as a titled submenu with one sb-snip-<id> child per
// language (EN, IT, ES, FR, MULTI). Every clickable leaf keeps the
// sb-snip-<id> id the click handler expects, so the insertion path is unchanged.
var _grpN = 0;
function renderSnippetGroups(parentId, groups, ico) {
  groups.forEach(function(g) {
    if (g.items.length === 1) {
      var s = g.items[0];
      chrome.contextMenus.create({
        id: 'sb-snip-' + s.id,
        parentId: parentId,
        title: snippetLabel(s, ico),
        contexts: ['editable']
      });
      return;
    }
    var rep = g.items[0];
    var groupId = 'sb-grp-' + (++_grpN);
    chrome.contextMenus.create({
      id: groupId,
      parentId: parentId,
      title: ico + ' ' + String(rep.title || 'Untitled').trim(),
      contexts: ['editable']
    });
    g.items.slice().sort(function(a, b) {
      var r = langRank(a.lang) - langRank(b.lang);
      if (r !== 0) return r;
      return (a.title || '').toLowerCase() < (b.title || '').toLowerCase() ? -1 : 1;
    }).forEach(function(s) {
      chrome.contextMenus.create({
        id: 'sb-snip-' + s.id,
        parentId: groupId,
        title: langChildLabel(s),
        contexts: ['editable']
      });
    });
  });
}

// ── BUILD CONTEXT MENUS (v2.15.6: Recent + Folders + Unfiled) ─────
function buildContextMenus(data) {
  chrome.contextMenus.removeAll(function() {

    // Capture — the mirror image of the insert tree below. That one appears in
    // an editable field and pushes a snippet INTO the page; this one appears
    // over selected text and pulls the page OUT into memory. They are separate
    // roots rather than one menu because no context shows both: a selection is
    // not editable, and an empty field has nothing to select.
    //
    // Created here so it is rebuilt by the same removeAll the insert tree is,
    // and inside the signed-in path only: there is nowhere to save to until a
    // session exists.
    chrome.contextMenus.create({
      id: 'sb-save-selection',
      title: 'Save selection to Fibonax',
      contexts: ['selection']
    });
    // Shown where nothing is highlighted: Chrome drops 'page' as soon as there
    // is a selection, so the two never appear together.
    chrome.contextMenus.create({
      id: 'sb-save-page',
      title: 'Save page to Fibonax',
      contexts: ['page'],
      documentUrlPatterns: ['http://*/*', 'https://*/*']
    });

    // Root — only in editable fields
    chrome.contextMenus.create({
      id: 'sb-root',
      title: 'Insert Fibonax snippet',
      contexts: ['editable']
    });

    var folders  = data.folders  || [];
    var snippets = data.snippets || [];
    var stats    = data.stats    || [];

    if (snippets.length === 0) {
      chrome.contextMenus.create({
        id: 'sb-empty',
        parentId: 'sb-root',
        title: 'No snippets yet — open the popup to add one',
        contexts: ['editable'],
        enabled: false
      });
      chrome.contextMenus.create({
        id: 'sb-sep-empty',
        parentId: 'sb-root',
        type: 'separator',
        contexts: ['editable']
      });
      chrome.contextMenus.create({
        id: 'sb-open-dashboard',
        parentId: 'sb-root',
        title: '\uD83C\uDF10  Open Fibonax Dashboard',
        contexts: ['editable']
      });
      return;
    }

    // Index for quick lookup
    var byId = {};
    snippets.forEach(function(s) { byId[s.id] = s; });

    // A snippet's icon is its FOLDER's glyph (product-wide convention),
    // resolved to the emoji projection. Unfiled snippets fall back to 📁.
    var folderById = {};
    folders.forEach(function(f) { folderById[f.id] = f; });
    function snipIco(s) {
      var f = s.folder_id ? folderById[s.folder_id] : null;
      return folderEmoji(f ? f.ico : '');
    }

    // Group by folder
    var byFolder = {};
    var noFolder = [];
    snippets.forEach(function(s) {
      if (s.folder_id && folders.some(function(f) { return f.id === s.folder_id; })) {
        if (!byFolder[s.folder_id]) byFolder[s.folder_id] = [];
        byFolder[s.folder_id].push(s);
      } else {
        noFolder.push(s);
      }
    });

    var sepN = 0;
    function addSep(parent) {
      chrome.contextMenus.create({
        id: 'sb-sep-' + (++sepN),
        parentId: parent,
        type: 'separator',
        contexts: ['editable']
      });
    }

    // ── 1. RECENT (top 5 by last_used, only valid snippet IDs) ─────
    var recent = stats
      .map(function(st) { return byId[st.snippet_id]; })
      .filter(function(s) { return !!s; })
      .slice(0, 5);

    if (recent.length > 0) {
      chrome.contextMenus.create({
        id: 'sb-hdr-recent',
        parentId: 'sb-root',
        title: '\u2B50  Recent',  // ⭐
        contexts: ['editable'],
        enabled: false
      });
      recent.forEach(function(s) {
        chrome.contextMenus.create({
          id: 'sb-recent-' + s.id,
          parentId: 'sb-root',
          title: snippetLabel(s, snipIco(s)),
          contexts: ['editable']
        });
      });
    }

    // ── 2. FOLDERS — every folder with snippets is its own submenu ──
    // Single-snippet folders are no longer flattened to the root: showing each
    // folder consistently means a folder created in the dashboard is always
    // visible here, and the menu reads the same way every time.
    // Folders nest (Property > Category > Sub), so the menu nests with them:
    // a parent submenu holds its own snippets followed by its child folders.
    function sortFolders(list) {
      return list.slice().sort(function(a, b) {
        var sa = (a.sort_order == null) ? 1e9 : a.sort_order;
        var sb = (b.sort_order == null) ? 1e9 : b.sort_order;
        if (sa !== sb) return sa - sb;
        var na = (a.name || '').toLowerCase();
        var nb = (b.name || '').toLowerCase();
        return na === nb ? 0 : (na < nb ? -1 : 1);
      });
    }
    function childFolders(pid) {
      return sortFolders(folders.filter(function(f) {
        return f.id !== pid && (f.parent_id || '') === pid;
      }));
    }
    // Snippet groups in this folder and everything below it — drives the count
    // on the parent so it matches what opening the submenu leads to.
    function subtreeGroupCount(f, depth) {
      var n = (byFolder[f.id] || []).length ? sortGroups(groupByLang(byFolder[f.id])).length : 0;
      if (depth < 8) {
        childFolders(f.id).forEach(function(c) { n += subtreeGroupCount(c, depth + 1); });
      }
      return n;
    }
    function hasSnippetsDeep(f, depth) { return subtreeGroupCount(f, depth) > 0; }

    // A folder whose parent is not in the list is a root — RLS can share a
    // child without its parent, and it must still appear.
    var folderIds = {};
    folders.forEach(function(f) { folderIds[f.id] = 1; });
    var rootFolders = sortFolders(folders.filter(function(f) {
      var p = f.parent_id || '';
      return !p || p === f.id || !folderIds[p];
    })).filter(function(f) { return hasSnippetsDeep(f, 1); });

    function emitFolderMenu(parentMenuId, f, depth) {
      if (depth > 8) return;
      var folderIco = folderEmoji(f.ico);
      var menuId = 'sb-folder-' + f.id;
      chrome.contextMenus.create({
        id: menuId,
        parentId: parentMenuId,
        title: folderIco + '  ' + (f.name || 'Folder') + '  (' + subtreeGroupCount(f, depth) + ')',
        contexts: ['editable']
      });
      var own = byFolder[f.id] || [];
      if (own.length > 0) renderSnippetGroups(menuId, sortGroups(groupByLang(own)), folderIco);
      var kids = childFolders(f.id).filter(function(c) { return hasSnippetsDeep(c, depth + 1); });
      if (kids.length > 0 && own.length > 0) addSep(menuId);
      kids.forEach(function(c) { emitFolderMenu(menuId, c, depth + 1); });
    }

    var showingFolders = rootFolders.length > 0;
    if (recent.length > 0 && showingFolders) addSep('sb-root');

    rootFolders.forEach(function(f) { emitFolderMenu('sb-root', f, 1); });

    // ── 3. UNFILED (≥4 → submenu; 1–3 → inline) ───────────────────
    if (noFolder.length > 0) {
      var unfiledGroups = sortGroups(groupByLang(noFolder));
      if (showingFolders || recent.length > 0) addSep('sb-root');

      if (unfiledGroups.length >= 4) {
        chrome.contextMenus.create({
          id: 'sb-unfiled',
          parentId: 'sb-root',
          title: '\uD83D\uDCC4  Unfiled',  // 📄
          contexts: ['editable']
        });
        renderSnippetGroups('sb-unfiled', unfiledGroups, folderEmoji(''));
      } else {
        // 1-3 inline entries get a disabled header so they read as a section,
        // not loose rows floating at the root next to the folder submenus.
        chrome.contextMenus.create({
          id: 'sb-hdr-unfiled',
          parentId: 'sb-root',
          title: '📄  Unfiled',  // 📄
          contexts: ['editable'],
          enabled: false
        });
        renderSnippetGroups('sb-root', unfiledGroups, folderEmoji(''));
      }
    }

    // ── 4. DASHBOARD LINK (always at the bottom) ──────────────────
    addSep('sb-root');
    chrome.contextMenus.create({
      id: 'sb-open-dashboard',
      parentId: 'sb-root',
      title: '\uD83C\uDF10  Open Fibonax Dashboard',  // 🌐
      contexts: ['editable']
    });

  });
}

// ── DASHBOARD URL ─────────────────────────────────────────────────
var SB_DASHBOARD_URL = 'https://app.fibonax.com/';

// ── CONTEXT MENU CLICK HANDLER ────────────────────────────────────
chrome.contextMenus.onClicked.addListener(function(info, tab) {
  var id = String(info.menuItemId || '');
  if (!id) return;

  // Dashboard link — opens in a new tab (reuses existing tab if already open)
  if (id === 'sb-open-dashboard') {
    try {
      chrome.tabs.query({ url: SB_DASHBOARD_URL + '*' }, function(tabs) {
        if (tabs && tabs.length) {
          chrome.tabs.update(tabs[0].id, { active: true });
          if (tabs[0].windowId != null) {
            chrome.windows.update(tabs[0].windowId, { focused: true });
          }
        } else {
          chrome.tabs.create({ url: SB_DASHBOARD_URL });
        }
      });
    } catch (e) {
      chrome.tabs.create({ url: SB_DASHBOARD_URL });
    }
    return;
  }

  // Save selection — the page reads its own selection rather than taking
  // info.selectionText, which Chrome truncates. A silently shortened clipping
  // is the one outcome worth engineering against here: the user would have no
  // way to tell that the tail of what they highlighted never arrived.
  if (id === 'sb-save-selection') {
    if (!tab || typeof tab.id !== 'number' || tab.id < 0) return;
    chrome.tabs.sendMessage(tab.id, {
      type: 'SB_SAVE_SELECTION',
      // Only a fallback, for the case where the selection is gone by the time
      // the message lands. Truncated is better than empty.
      fallbackText: info.selectionText || ''
    }).catch(function() {
      // No content script here (chrome:// page, Web Store, PDF). Nothing to read.
    });
    return;
  }

  // Save page — the page reads itself (content/page-clip.js) and shows the same
  // card the selection does.
  if (id === 'sb-save-page') {
    if (!tab || typeof tab.id !== 'number' || tab.id < 0) return;
    chrome.tabs.sendMessage(tab.id, { type: 'SB_SAVE_PAGE' }).catch(function() {
      // No content script here (Web Store, PDF, a tab opened before the install).
    });
    return;
  }

  var snippetId = null;
  if (id.indexOf('sb-snip-') === 0)        snippetId = id.replace('sb-snip-', '');
  else if (id.indexOf('sb-recent-') === 0) snippetId = id.replace('sb-recent-', '');
  if (!snippetId) return;

  // Fetch full snippet body from Supabase then send to content script
  supaFetch('snippets', 'select=*&id=eq.' + snippetId)
    .then(function(rows) {
      var s = rows && rows[0];
      if (!s) return;
      var snippet = {
        id:        s.id,
        title:     s.title,
        shortcut:  s.shortcut || '',
        body:      s.body || '',
        bodyHtml:  s.body_html || '',
        lang:      s.lang || 'EN',
        folder:    s.folder_id || '',
        fieldCfg:  s.field_cfg || {},
      };
      chrome.tabs.sendMessage(tab.id, {
        type: 'SB_CONTEXT_INSERT',
        snippet: snippet
      }).catch(function () {
        // Target tab has no content script (chrome:// page, Web Store, PDF, or a
        // tab opened before the extension loaded) — nothing to insert into.
      });
    });
});

// ── INIT + REFRESH MENUS ──────────────────────────────────────────
function initMenus() {
  sbGetSession(function(session) {
    if (!session) {
      chrome.contextMenus.removeAll(function() {
        chrome.contextMenus.create({
          id: 'sb-signin-required',
          title: 'Sign in to Fibonax',
          contexts: ['editable'],
          enabled: false
        });
      });
      return;
    }
    loadData().then(function(data) {
      buildContextMenus(data);
      if (data.ok) {
        writeExpansionCache(data.snippets);
        sbRefreshNext(data.snippets);
      }
    });
    refreshPromptCache();
    refreshMyDetails();
  });
}

// ── YOUR DETAILS ───────────────────────────────────────────────────
// What {my: name}, {my: company} and {my: job title} print: the server works
// them out from the account (my_details) and the worker keeps the answer in
// chrome.storage.local, where the page script and the popup read it. Written
// only when it changed, so they are not told about a change that is none. A
// read that fails keeps the last answer.
function refreshMyDetails() {
  supaRpc(SBMyDetails.RPC, {}).then(function(raw) {
    var next = SBMyDetails.clean(raw);
    chrome.storage.local.get(SBMyDetails.STORAGE_KEY, function(d) {
      var have = d && d[SBMyDetails.STORAGE_KEY];
      if (have && JSON.stringify(SBMyDetails.clean(have)) === JSON.stringify(next)) return;
      var patch = {};
      patch[SBMyDetails.STORAGE_KEY] = next;
      chrome.storage.local.set(patch, function() {
        if (chrome.runtime.lastError) console.error('[Fibonax] could not keep your details:', chrome.runtime.lastError.message);
      });
    });
  }).catch(function(err) {
    console.error('[Fibonax] could not read your details:', err && err.message);
  });
}

// ── PROMPT CACHE ───────────────────────────────────────────────────
// The """ menu reads the person's prompts from chrome.storage.local.sb_prompts.
// The popup was its only writer, so a prompt created on the dashboard reached
// the menu only after the popup had been opened. The worker now fills it on
// every refresh, beside the snippets, through the mapping the popup uses
// (shared/prompt-cache.js).
//
// supaFetchAll, not supaFetch: a read that fails must leave the list as it
// was. supaFetch answers [] on any failure, and writing that would empty the
// menu until the next refresh that worked.
function refreshPromptCache() {
  supaFetchAll('prompts', SBPromptCache.QUERY).then(function(rows) {
    var patch = {};
    patch[SBPromptCache.KEY] = SBPromptCache.toRows(rows);
    chrome.storage.local.set(patch, function() {
      if (chrome.runtime.lastError) {
        console.warn('[Fibonax] prompt cache write:', chrome.runtime.lastError.message);
      }
    });
  }, function(err) {
    console.warn('[Fibonax] prompt cache refresh:', err && err.message);
  });
}

// ── EXPANSION CACHE ────────────────────────────────────────────────
// content.js expands from chrome.storage.local.snippets and live-updates from
// storage.onChanged, so whoever writes this key decides what a typed trigger
// produces. popup.js used to be its only writer, which meant a snippet edited
// on the dashboard (a direct Supabase write, no push to the worker) kept
// expanding its previous body until the user happened to open the popup —
// a menu added there would not appear in the overlay at all.
//
// The menu refresh already runs on the 5-minute alarm, on tab and window
// switches and on a typed trigger, so the cache now rides the same fetch and
// stays as fresh as the context menu.
//
// The row shape MUST match DB.loadAll() in popup/popup.js — content.js reads
// `folder`, `fieldCfg` and `bodies` off these objects. Change both together.
function writeExpansionCache(rows) {
  if (!Array.isArray(rows)) return;
  try {
    chrome.storage.local.set({
      snippets: rows.map(function(s) {
        return {
          id: s.id,
          title: s.title,
          shortcut: s.shortcut || '',
          body: s.body || '',
          bodies: (s.bodies && typeof s.bodies === 'object') ? s.bodies : {},
          // The formatted layout (Bold, lists), active language and per language.
          bodyHtml: s.body_html || '',
          bodiesHtml: (s.bodies_html && typeof s.bodies_html === 'object') ? s.bodies_html : {},
          lang: s.lang || 'EN',
          folder: s.folder_id || '',
          fieldCfg: s.field_cfg || {},
          lang_group_id: s.lang_group_id || s.id,
          sort_order: s.sort_order || 0,
          alternative_queries: Array.isArray(s.alternative_queries) ? s.alternative_queries : [],
          // The note on when to use it, shown under the name in the menu on a
          // page and searched with it. Null when there is none.
          usage_description: s.usage_description || null,
          pinned: s.pinned || false,
          // Read by content.js: a deprecated snippet expands with a warning.
          review_status: s.review_status || 'approved',
          // Read by content.js: false means the person asked not to be warned
          // when this snippet's text looks unfinished.
          check_unfinished: s.check_unfinished !== false,
          // The worker does not fetch usage, but the popup hydrates its list
          // from this same cache and reads s.stats.uses unguarded. Writing the
          // zeroed shape keeps that contract; DB.loadAll overwrites it with the
          // real counts a moment later.
          expansions: 0,
          stats: { uses: 0, fills: 0, lastUsed: null }
        };
      })
    }, function() {
      if (chrome.runtime.lastError) {
        console.warn('[Fibonax] expansion cache write:', chrome.runtime.lastError.message);
      }
    });
  } catch (e) {
    console.warn('[Fibonax] expansion cache:', e);
  }
}

// ── OFTEN SENT NEXT ────────────────────────────────────────────────
// The snippets usually sent right after each one, for "Add Firma after it" in
// the fill window and on the card after a snippet without a form. Read from
// the person's own uses on every device (snippet_events is select-own) over
// the window SBUsageAnalytics.nextAfter reads, the same rule the phone runs.
// Kept in chrome.storage.local.sb_next as { uid, at, v, map }, where content.js
// and the popup read it, and read again at most every NEXT_REFRESH_MS: the
// habit moves over days, not minutes, and the 5-minute sync must not pull 90
// days of uses each time. An answer kept in an older shape (`v`) is read again
// at once. A failed read keeps the last answer.
var NEXT_REFRESH_MS = 6 * 60 * 60 * 1000;
function sbRefreshNext(rows) {
  if (typeof SBUsageAnalytics === 'undefined' || !Array.isArray(rows)) return;
  sbCurrentUserId(function(uid) {
    if (!uid) return;
    chrome.storage.local.get('sb_next', function(d) {
      var have = d && d.sb_next;
      if (have && have.uid === uid && have.v === SBUsageAnalytics.NEXT_VERSION && Date.now() - have.at < NEXT_REFRESH_MS) return;
      var now = Date.now();
      var from = new Date(now - SBUsageAnalytics.SUGGEST_DAYS * 86400000).toISOString();
      supaFetchAll('snippet_events', 'select=snippet_id,created_at&created_at=gte.' + encodeURIComponent(from) + '&order=id.asc')
        .then(function(events) {
          var map = SBUsageAnalytics.nextAfter({ events: events, ids: rows.map(function(s) { return s.id; }), now: now });
          chrome.storage.local.set({ sb_next: { uid: uid, at: now, v: SBUsageAnalytics.NEXT_VERSION, map: map } }, function() {
            if (chrome.runtime.lastError) console.error('[Fibonax] could not keep what usually comes next:', chrome.runtime.lastError.message);
          });
        })
        .catch(function(err) { console.error('[Fibonax] could not read the use history for what usually comes next:', err && err.message); });
    });
  });
}

// ── TOOLBAR ACTION ICON — brand mark by default, company logo when set ──
// MV3 service workers have no DOM, so a remote company logo is fetched and drawn
// onto an OffscreenCanvas (white rounded square — matching the committed brand
// icons and the dashboard's white logo card) and pushed via chrome.action.setIcon
// as ImageData. The committed assets/icons/icon*.png (the Fibonax mark) are
// the signed-out / no-logo default. The last-applied URL is cached so repeated
// menu refreshes don't refetch or redraw.
function sbRoundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
function sbComposeActionIcon(bmp, size) {
  var c = new OffscreenCanvas(size, size);
  var ctx = c.getContext('2d');
  ctx.clearRect(0, 0, size, size);
  ctx.fillStyle = '#ffffff';
  sbRoundRect(ctx, 0, 0, size, size, size * 0.22);
  ctx.fill();
  var pad = size * 0.12, inner = size - 2 * pad;
  var scale = inner / Math.max(bmp.width, bmp.height);
  var dw = bmp.width * scale, dh = bmp.height * scale;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bmp, (size - dw) / 2, (size - dh) / 2, dw, dh);
  return ctx.getImageData(0, 0, size, size);
}
function sbSetBrandActionIcon() {
  try {
    chrome.action.setIcon({ path: {
      '16': 'assets/icons/icon16.png',
      '48': 'assets/icons/icon48.png',
      '128': 'assets/icons/icon128.png'
    } });
  } catch (e) {}
}
function sbRenderRemoteActionIcon(url, cb) {
  fetch(url)
    .then(function(r) { return r.ok ? r.blob() : Promise.reject(new Error('http_' + r.status)); })
    .then(function(blob) { return createImageBitmap(blob); })
    .then(function(bmp) {
      if (!bmp || !bmp.width || !bmp.height) throw new Error('no_bitmap'); // e.g. an SVG logo in a SW
      var imageData = {
        16: sbComposeActionIcon(bmp, 16),
        48: sbComposeActionIcon(bmp, 48),
        128: sbComposeActionIcon(bmp, 128)
      };
      chrome.action.setIcon({ imageData: imageData }, function() { if (cb) cb(!chrome.runtime.lastError); });
    })
    .catch(function() { if (cb) cb(false); });
}
// Apply the toolbar icon from user_metadata; pass null (signed out) to revert to
// the brand mark. Skips work when the target already matches what's applied.
function sbUpdateActionIcon(meta) {
  var url = (meta && typeof meta.company_logo_url === 'string' &&
             meta.company_logo_url.indexOf('https://') === 0) ? meta.company_logo_url : null;
  chrome.storage.local.get('sb_action_icon_url', function(d) {
    var cur = (d && d.sb_action_icon_url) ? d.sb_action_icon_url : null;
    if (cur === url) return;
    if (!url) {
      sbSetBrandActionIcon();
      chrome.storage.local.set({ sb_action_icon_url: null });
      return;
    }
    sbRenderRemoteActionIcon(url, function(ok) {
      if (ok) chrome.storage.local.set({ sb_action_icon_url: url });
    });
  });
}
// Pull the latest user_metadata and refresh the toolbar icon (reverts on error).
function sbRefreshActionIcon() {
  if (typeof sbPullTriggerMetadata !== 'function') return;
  sbPullTriggerMetadata(function(err, meta) { sbUpdateActionIcon(err ? null : meta); });
}

// Rebuild menus the moment the popup saves a session (or signs out).
chrome.runtime.onMessage.addListener(function(msg) {
  if (msg && msg.type === 'auth_changed') { initMenus(); sbRefreshActionIcon(); }
});

// ── SIGNED-OUT BADGE: a "!" on the toolbar icon until someone signs in ──
// The toolbar icon is the one part of the extension always in view, so a
// signed-out install says so there: a "!" on the popup's danger red
// (--sb-danger, white text) and a tooltip that names the next step. It follows
// sb_session through storage.onChanged, which fires here whoever writes the
// key: the popup's sign-in and Sign out, a refresh the server turns down, a
// sign-out from the dashboard. The call at load covers install, update and a
// browser restart, which resets the badge.
var SB_SIGNED_OUT_TITLE = "Fibonax: you're signed out. Click to sign in.";
function sbUpdateSignInBadge() {
  chrome.storage.local.get('sb_session', function(d) {
    var signedIn = !!(d && d.sb_session && d.sb_session.user_id);
    chrome.action.setBadgeText({ text: signedIn ? '' : '!' });
    chrome.action.setTitle({ title: signedIn ? 'Fibonax' : SB_SIGNED_OUT_TITLE });
    if (signedIn) return;
    chrome.action.setBadgeBackgroundColor({ color: '#DC2626' });
    if (chrome.action.setBadgeTextColor) chrome.action.setBadgeTextColor({ color: '#FFFFFF' });
  });
}
sbUpdateSignInBadge();
chrome.storage.onChanged.addListener(function(changes, area) {
  if (area === 'local' && changes.sb_session) {
    sbUpdateSignInBadge();
    // Another account has a count of its own. A renewed token does not.
    if (sbSessionUser(changes.sb_session.oldValue) !== sbSessionUser(changes.sb_session.newValue)) sbTokenSync();
  }
});

// ── MEMORY-002 I1: the keyboard shortcut ──────────────────────────
//
// The command fires here, in the service worker, so it has to be relayed to the
// tab the user is actually looking at. Fire and forget: a tab with no content
// script (a chrome:// page, the web store) simply has no listener, and the
// lastError read is what stops that becoming an unchecked-error warning.
if (chrome.commands && chrome.commands.onCommand) {
  chrome.commands.onCommand.addListener(function(command) {
    if (command !== 'open_memory_panel') return;
    chrome.tabs.query({ active: true, currentWindow: true }, function(tabs) {
      var tab = tabs && tabs[0];
      if (!tab || typeof tab.id !== 'number') return;
      chrome.tabs.sendMessage(tab.id, { type: 'SB_OPEN_MEMORY_PANEL' }, function() {
        void chrome.runtime.lastError;
      });
    });
  });
}

// ── LEGACY SEED / ROAMING-KEY PURGE ──────────────────────────────
// Three things had to leave the browser on update:
//   1. chrome.storage.sync copies of 'snippets' and 'notionCfg'. sync roams to
//      every Chrome signed into the same Google account, so snippet content and
//      a Notion API key travelled between profiles. Credentials never belong in
//      sync; the local copy is authoritative and the migration reads already ran.
//   2. The snippet cache of an install with no session. Builds up to v2.156.0
//      seeded a real snippet library into chrome.storage.local for signed-out
//      installs, and a sign-out left the previous session's cache in place, so
//      the picker served a library to someone with no account. Signed-in installs
//      are untouched: their cache is their own data.
//   3. Everything the pull from Notion kept locally, including the Notion API
//      key, signed in or not. The pull was retired in v3.86.0.
var NOTION_PULL_KEYS = ['sb_notion_cfg', 'sb_notion_last_sync_ts', 'sb_notion_sync_error',
  'sb_notion_sync_lock', 'sb_notion_snippet_cache', 'sb_alarm_sync_result'];

function sbPurgeLegacyLocalData() {
  try {
    chrome.storage.sync.remove(['snippets', 'notionCfg'], function() {
      if (chrome.runtime.lastError) { /* key may not exist */ }
    });
    chrome.storage.local.remove(NOTION_PULL_KEYS, function() {
      if (chrome.runtime.lastError) { /* key may not exist */ }
    });
    chrome.storage.local.get('sb_session', function(d) {
      var signedIn = !!(d && d.sb_session && d.sb_session.user_id);
      if (signedIn) return;
      chrome.storage.local.remove(['snippets', 'sb_prompts', 'sb_next', SB_OCCASIONS_STORAGE_KEY, SBMyDetails.STORAGE_KEY], function() {
        if (chrome.runtime.lastError) { /* key may not exist */ }
      });
    });
  } catch (e) {
    console.error('[Fibonax BG] Legacy purge failed:', e.message);
  }
}

// ── ROAMING PREFERENCE MIGRATION ─────────────────────────────────
// 'trigger', 'triggerCfg' and 'sb_default_lang' used to live in
// chrome.storage.sync so they roamed to every Chrome signed into the same
// Google account. They are preferences rather than credentials, so nothing
// leaked — but the privacy policy states the extension uses
// chrome.storage.local exclusively, and sync bought nothing anyway: Supabase
// user_metadata is already the cross-device source of truth for triggers and
// auth.js pulls it on every session refresh.
//
// A key moves only when local has no value yet, so a newer local setting is
// never overwritten by a stale roaming one. The sync copies go either way, so
// the keys stop roaming even for a profile that already has local values.
function sbMigrateRoamingPrefs() {
  var KEYS = ['trigger', 'triggerCfg', 'sb_default_lang'];
  try {
    chrome.storage.sync.get(KEYS, function(sd) {
      if (chrome.runtime.lastError || !sd) return;
      chrome.storage.local.get(KEYS, function(ld) {
        var move = {}, moved = 0;
        KEYS.forEach(function(k) {
          if (sd[k] !== undefined && (!ld || ld[k] === undefined)) { move[k] = sd[k]; moved++; }
        });
        function dropRoamingCopies() {
          chrome.storage.sync.remove(KEYS, function() {
            if (chrome.runtime.lastError) { /* key may not exist */ }
          });
        }
        if (moved) chrome.storage.local.set(move, dropRoamingCopies);
        else dropRoamingCopies();
      });
    });
  } catch (e) {
    console.error('[Fibonax BG] Roaming pref migration failed:', e.message);
  }
}

// True when dotted version `a` is lower than `b`, part by part, so 3.9.0 sits
// below 3.10.0.
function sbVersionBelow(a, b) {
  var x = String(a || '').split('.');
  var y = String(b || '').split('.');
  for (var i = 0; i < Math.max(x.length, y.length); i++) {
    var p = parseInt(x[i], 10) || 0;
    var q = parseInt(y[i], 10) || 0;
    if (p !== q) return p < q;
  }
  return false;
}

// Build on install + create sync alarm
chrome.runtime.onInstalled.addListener(function(details) {
  chrome.alarms.create('sb_sync_alarm', {
    delayInMinutes: 1,
    periodInMinutes: 5
  });
  sbPurgeLegacyLocalData();
  sbMigrateRoamingPrefs();
  initMenus();
  sbRefreshActionIcon();
  // Someone updating from before 3.69.0 knew the extension as SprintBrain and
  // without Brains in the popup: the popup says so once (popup.js,
  // showWelcome). A new install has nothing to be told.
  if (details && details.reason === 'update' && sbVersionBelow(details.previousVersion, '3.69.0')) {
    chrome.storage.local.set({ sb_welcome_fibonax: 'show' });
  }
  // An update clears the alarms: put the Pomodoro timer's back on its phase.
  sbFocusApply({ type: 'tick' });
});

// Rebuild when popup saves changes (snippets updated)
chrome.storage.onChanged.addListener(function(changes) {
  if (changes.sb_menu_refresh) initMenus();
});

// Rebuild on browser start + recreate alarm if missing
chrome.runtime.onStartup.addListener(function() {
  chrome.alarms.get('sb_sync_alarm', function(alarm) {
    if (!alarm) {
      chrome.alarms.create('sb_sync_alarm', {
        delayInMinutes: 1,
        periodInMinutes: 5
      });
    }
  });
  // Also on browser start, not only on update: a profile that receives the
  // roaming keys from another Chrome after updating would otherwise keep them.
  sbMigrateRoamingPrefs();
  initMenus();
  sbRefreshActionIcon();
  // Chrome may drop alarms on restart, and a phase may have ended while it was
  // closed. With "Start automatically" on, a timer that is not running starts.
  sbFocusApply({ type: 'auto' });
});

// ── ALARM LISTENER: fires every 5 minutes ───────────────────────
// Chrome stays open all day and night on many machines, and each library
// refresh is several reads of the whole library: run around the clock, it was
// most of the database's work. So the library is refreshed only while someone
// is at the computer, and caught up when they come back (onStateChanged below).
var SYNC_AWAY_SEC = 5 * 60;
// A refresh from a tab switch or a typed trigger in the last few minutes
// already did this tick's work. A little under the alarm's period, so the
// alarm's own refresh five minutes ago never holds it back.
var ALARM_REFRESH_MIN_MS = 4 * 60 * 1000;
chrome.alarms.onAlarm.addListener(function(alarm) {
  if (alarm.name !== 'sb_sync_alarm') return;
  // Liveness on every tick, even with nobody at the computer: a session
  // revoked from the dashboard (Settings, Security, "Sign out from all
  // devices") clears local auth within one tick, before anyone else can use
  // the library left in this browser. It is one small lookup, not a library
  // read. sbClearSession fires auth_changed, which rebuilds the menus signed-out.
  if (typeof sbCheckSessionAlive === 'function') sbCheckSessionAlive(function() {});
  // Safari has no idle detection, so there every tick refreshes.
  if (!chrome.idle) {
    maybeRefreshMenus(ALARM_REFRESH_MIN_MS);
    return;
  }
  chrome.idle.queryState(SYNC_AWAY_SEC, function(state) {
    // Refresh the context menu from Supabase so snippets/folders created on the
    // dashboard show up without needing to open the popup.
    if (state === 'active') maybeRefreshMenus(ALARM_REFRESH_MIN_MS);
  });
});
// Back at the computer after a pause: catch up at once if ticks were skipped,
// so the first shortcut typed after lunch already has the edits made on the
// phone or by a teammate meanwhile. A short pause changes nothing, because
// the copy is still younger than the alarm's period.
if (chrome.idle) {
  chrome.idle.onStateChanged.addListener(function(state) {
    if (state === 'active') maybeRefreshMenus(ALARM_REFRESH_MIN_MS);
  });
}

// ── MENU FRESHNESS: keep the right-click menu in sync with the dashboard ──
// The dashboard writes snippets and folders straight to Supabase; the service
// worker gets no push for those edits. Rebuild the menu when the user changes
// tab or refocuses a window (e.g. putting the phone down after an edit and
// clicking back into Gmail), unless the copy is less than a minute old. It
// used to refresh after 10 seconds of switching, which made a busy day
// thousands of full library reads. Leaving the dashboard is the exception: it
// is where the library is changed, so the next tab or window gets a fresh
// copy at once (TRIGGER_REFRESH_MIN_MS, below).
var MENU_REFRESH_MIN_MS = 60 * 1000;
// A trigger typed on a page asks for a refresh too (content.js,
// _askLibraryRefresh): that is the moment a stale copy shows, as a snippet or
// a prompt saved a minute ago that is missing from the menu. A shorter wait
// than a tab switch, because here someone is looking at the list.
var TRIGGER_REFRESH_MIN_MS = 3000;
// The same stamp in memory, set the moment a refresh starts. Two events in
// the same instant (a tab switch and a window focus) both read the stored
// stamp before either writes it; this one stops the second refresh.
var sbRefreshStartedAt = 0;
function forceRefreshMenus() {
  sbRefreshStartedAt = Date.now();
  chrome.storage.local.set({ sb_menu_last_refresh: sbRefreshStartedAt });
  initMenus();
  // Same "pull latest dashboard state" hook (sbPullTriggerMetadata) refreshes the
  // trigger settings (user_metadata → chrome.storage.local cache) AND the toolbar
  // action icon (company logo → chrome.action.setIcon), so a change made on the
  // dashboard reflects without the user opening the popup. Fires on the 5-min
  // alarm while someone is at the computer, on coming back to it, on a typed
  // trigger and on tab-switch / window-focus (throttled). See call sites.
  sbRefreshActionIcon();
  sbTokenSync();
}
function maybeRefreshMenus(minMs) {
  var wait = typeof minMs === 'number' ? minMs : MENU_REFRESH_MIN_MS;
  chrome.storage.local.get('sb_menu_last_refresh', function(d) {
    var stored = (d && d.sb_menu_last_refresh) ? d.sb_menu_last_refresh : 0;
    var age = Date.now() - Math.max(stored, sbRefreshStartedAt);
    // A stamp in the future (the computer's clock was moved back) counts as
    // old: it would otherwise hold every refresh back until that date.
    if (age >= 0 && age < wait) return;
    forceRefreshMenus();
  });
}
// Which tab each window shows, and which browser window had focus last, so a
// switch can tell whether it is leaving the dashboard. Kept in session storage
// because the worker sleeps between events and would forget them.
function sbIsDashboardTab(tab) {
  var url = tab && tab.url ? tab.url : '';
  return SB_DASHBOARD_ORIGINS.some(function(o) { return url.indexOf(o) === 0; });
}
function sbRefreshAfterLeaving(tab) {
  void chrome.runtime.lastError; // the tab left behind may be closed already
  maybeRefreshMenus(sbIsDashboardTab(tab) ? TRIGGER_REFRESH_MIN_MS : MENU_REFRESH_MIN_MS);
}
chrome.tabs.onActivated.addListener(function(info) {
  chrome.storage.session.get('sb_active_tabs', function(d) {
    var active = (d && d.sb_active_tabs) || {};
    var left = active[info.windowId];
    active[info.windowId] = info.tabId;
    chrome.storage.session.set({ sb_active_tabs: active });
    if (left == null || left === info.tabId) { maybeRefreshMenus(); return; }
    chrome.tabs.get(left, sbRefreshAfterLeaving);
  });
});
chrome.windows.onFocusChanged.addListener(function(winId) {
  if (winId === chrome.windows.WINDOW_ID_NONE) return; // focus left the browser
  chrome.storage.session.get('sb_focused_window', function(d) {
    var left = d && d.sb_focused_window;
    chrome.storage.session.set({ sb_focused_window: winId });
    if (left == null || left === winId) { maybeRefreshMenus(); return; }
    chrome.tabs.query({ active: true, windowId: left }, function(tabs) {
      sbRefreshAfterLeaving(tabs && tabs[0]);
    });
  });
});
// Message handler from popup
chrome.runtime.onMessage.addListener(function(msg, sender, sendResponse) {
  if (msg && msg.type === 'REFRESH_MENUS') {
    initMenus();
    sendResponse({ ok: true });
  }
  // A trigger was typed on a page: bring the copy up to date now, unless it
  // was refreshed a moment ago.
  if (msg && msg.type === 'SB_LIBRARY_REFRESH') {
    maybeRefreshMenus(TRIGGER_REFRESH_MIN_MS);
    sendResponse({ ok: true });
  }
  // No `return true`: the response above is synchronous. Returning true kept the
  // channel open for EVERY message (incl. log_event / auth_changed handled by
  // other listeners), producing "message channel closed" noise and leaks.
});


// ── POMODORO TIMER ──────────────────────────────────────────────
// "focus" is its name inside the code. The background is the timer's only writer. The popup and the break screen
// send {type:'sb_focus', action}, and every change goes through SBFocus.reduce
// (shared/focus-timer.js) one at a time, so two tabs asking in the same second
// cannot move the timer on twice. The alarm sits on the end of the current
// phase; the popup and the break screen also ask for a 'tick' when their own
// clock reaches zero, because an alarm can fire a few seconds late.
var sbFocusQueue = Promise.resolve();

function sbFocusApply(action) {
  var job = sbFocusQueue.then(function() {
    return new Promise(function(resolve) {
      chrome.storage.local.get(SBFocus.STORAGE_KEY, function(d) {
        var res;
        try {
          res = SBFocus.reduce(d && d[SBFocus.STORAGE_KEY], action, Date.now());
        } catch (e) {
          // Never leave the queue waiting: the next change must still go through.
          console.error('[Fibonax] Could not update the Pomodoro timer:', e);
          resolve(null);
          return;
        }
        if (!res.changed) {
          sbFocusSchedule(res.state);
          resolve(res.state);
          return;
        }
        var patch = {};
        patch[SBFocus.STORAGE_KEY] = res.state;
        chrome.storage.local.set(patch, function() {
          if (chrome.runtime.lastError) {
            console.error('[Fibonax] Could not save the Pomodoro timer:', chrome.runtime.lastError.message);
            resolve(null);
            return;
          }
          sbFocusSchedule(res.state);
          if (res.chime && res.state.settings.chime) sbFocusChime();
          sbFocusAutoIfHere(res.state, action);
          resolve(res.state);
        });
      });
    });
  });
  sbFocusQueue = job;
  return job;
}

function sbFocusSchedule(state) {
  var run = state && state.run;
  if (run && !run.paused && run.endsAt) {
    chrome.alarms.create(SBFocus.ALARM_NAME, { when: run.endsAt });
  } else {
    chrome.alarms.clear(SBFocus.ALARM_NAME);
  }
}

// The chime. A service worker has no audio, so an offscreen page plays it
// (offscreen/chime.html plays on load). A page left from the last chime is
// closed first, so every chime is a fresh page; Chrome closes it by itself
// after 30 silent seconds. Safari has no offscreen pages, so there the tab in
// front plays it (content/focus-break.js answers 'sb_focus_chime').
var SB_CHIME_PAGE = 'offscreen/chime.html';
function sbFocusChime() {
  if (!chrome.offscreen) {
    sbFocusChimeInTab();
    return;
  }
  var url = chrome.runtime.getURL(SB_CHIME_PAGE);
  chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [url] })
    .then(function(contexts) {
      return contexts.length ? chrome.offscreen.closeDocument() : null;
    })
    .then(function() {
      return chrome.offscreen.createDocument({
        url: SB_CHIME_PAGE,
        reasons: ['AUDIO_PLAYBACK'],
        justification: 'Plays the Pomodoro timer chime when a work session or a break ends.'
      });
    })
    .catch(function(e) {
      console.error('[Fibonax] Could not play the Pomodoro timer chime:', e);
    });
}
function sbFocusChimeInTab() {
  chrome.tabs.query({ active: true, lastFocusedWindow: true }, function(tabs) {
    var tab = !chrome.runtime.lastError && tabs && tabs[0];
    if (!tab || tab.id == null) {
      console.error('[Fibonax] Could not play the Pomodoro timer chime: no open tab.');
      return;
    }
    chrome.tabs.sendMessage(tab.id, { type: 'sb_focus_chime' }, function() {
      if (chrome.runtime.lastError) {
        console.error('[Fibonax] Could not play the Pomodoro timer chime in this tab:', chrome.runtime.lastError.message);
      }
    });
  });
}

chrome.alarms.onAlarm.addListener(function(alarm) {
  if (alarm.name === SBFocus.ALARM_NAME) sbFocusApply({ type: 'tick' });
});

// "Start automatically" (settings.autoStart). Coming back to the computer
// after a minute or more without a key or the mouse starts a timer that is
// not running. SBFocus.reduce decides whether it may: never on the detox day,
// not within half an hour of Stop.
// Safari has no idle detection, so there the timer is only started by hand.
if (chrome.idle) {
  chrome.idle.setDetectionInterval(SBFocus.AWAY_SEC);
  chrome.idle.onStateChanged.addListener(function(state) {
    if (state === 'active') sbFocusApply({ type: 'auto' });
  });
}

// When the timer has just stopped by itself (the block ended, or it found the
// person had been away), or the switch was just turned on, it starts if
// someone is at the computer. Stop and other settings are left alone.
function sbFocusAutoIfHere(state, action) {
  if (!chrome.idle || !state || state.run || !state.settings.autoStart || !action) return;
  var turnedOn = action.type === 'settings' && action.settings && action.settings.autoStart === true;
  if (action.type !== 'tick' && !turnedOn) return;
  chrome.idle.queryState(SBFocus.AWAY_SEC, function(idle) {
    if (idle === 'active') sbFocusApply({ type: 'auto' });
  });
}

chrome.runtime.onMessage.addListener(function(msg, sender, sendResponse) {
  if (!msg || msg.type !== 'sb_focus') return;
  sbFocusApply(msg.action).then(function(state) {
    sendResponse({ ok: !!state, state: state });
  });
  return true; // answered once the change is saved
});
