// FIBONAX POPUP v2.87.0 — read-only launcher + shared data core (management lives in the dashboard)

// SUPA_URL comes from auth.js (SB_SUPA_URL); legacy var kept for any downstream reference.
var SUPA_URL = SB_SUPA_URL;

// Authed REST wrapper. Refreshes once on 401, returns the original Response either way
// so existing callers reading `.json()` / `.ok` keep working.
function supaFetch(table, method, body, qs) {
  return new Promise(function(resolve, reject) {
    sbAuthHeaders(function(err, headers) {
      if (err || !headers) { reject(new Error('not_authed')); return; }
      _supaFire(table, method, body, qs, headers, false, resolve, reject);
    });
  });
}

// Every row a read can return, a page at a time. `qs` must order the rows to
// the end (a unique column last), or a page boundary could repeat or skip one.
// Rejects when any page fails: half a list would pass for the whole of it.
var SUPA_PAGE_ROWS = 1000;
function supaFetchAll(table, qs) {
  var rows = [];
  function page(offset) {
    return supaFetch(table, 'GET', null, qs + '&limit=' + SUPA_PAGE_ROWS + '&offset=' + offset)
      .then(function(r) {
        if (!r.ok) throw new Error(table + ' answered HTTP ' + r.status);
        return r.json();
      })
      .then(function(data) {
        if (!Array.isArray(data)) throw new Error(table + ' did not answer with a list');
        rows = rows.concat(data);
        return data.length === SUPA_PAGE_ROWS ? page(offset + SUPA_PAGE_ROWS) : rows;
      });
  }
  return page(0);
}

function _supaFire(table, method, body, qs, headers, retried, resolve, reject) {
  var url  = SUPA_URL + '/rest/v1/' + table + (qs ? '?' + qs : '');
  var opts = {
    method: method || 'GET',
    headers: {
      'apikey': headers.apikey,
      'Authorization': headers.Authorization,
      'Content-Type': 'application/json',
      'Prefer': (method === 'POST' ? 'resolution=merge-duplicates,' : '') + 'return=minimal'
    }
  };
  if (body) opts.body = JSON.stringify(body);
  fetch(url, opts).then(function(r) {
    if (r.status === 401 && !retried) {
      sbRefreshToken(function(rerr, fresh) {
        if (rerr || !fresh) { resolve(r); return; }
        _supaFire(table, method, body, qs,
          { apikey: SB_SUPA_ANON_KEY, Authorization: 'Bearer ' + fresh.access_token },
          true, resolve, reject);
      });
      return;
    }
    if (!r.ok) {
      r.clone().text().then(function(t) {
        console.error('[Fibonax] supaFetch ' + method + ' ' + table + ' HTTP ' + r.status + ':', t);
        resolve(r);
      });
      return;
    }
    resolve(r);
  }).catch(reject);
}

// Returns the current authed user's id (set on every write payload).
var SB_CURRENT_USER_ID = null;

var DB = {
  loadAll: function() {
    // Show the current user's own snippets plus any shared by teammates.
    // SNIPPET-DISABLE-001: is_active=eq.true filters out soft-disabled
    // snippets so they don't appear in the popup picker and don't make it
    // into chrome.storage.local — which means content.js trigger matching
    // skips them automatically. The dashboard remains the only surface that
    // shows disabled snippets (so they can be re-enabled).
    // Phase B: snippet visibility is folder-level (View/Edit/Owner), not the
    // legacy global is_shared flag. accessible_snippets() (SECURITY DEFINER,
    // STABLE) returns personal + folder-readable rows in one call; PostgREST
    // lets us project/filter/order the function result like a table. This keeps
    // the popup picker, the right-click menu, and ;;-expansion on the SAME
    // source (background.js already reads this RPC).
    // review_status=neq.archived: archived snippets never expand, like
    // disabled ones (AI-KNOWLEDGE P2).
    var snipQs = 'select=*&order=sort_order&is_active=eq.true&review_status=neq.archived';
    return Promise.all([
      supaFetch('folders',                 'GET', null, 'select=*&order=sort_order').then(function(r){ return r.json(); }),
      supaFetch('rpc/accessible_snippets', 'GET', null, snipQs).then(function(r){ return r.json(); }),
      supaFetch('snippet_stats',           'GET', null, 'select=*').then(function(r){ return r.json(); }),
      // Real expansion counts (snippet_events), which is what the status badge
      // ranks on. snippet_stats below is a DIFFERENT metric — it only counts
      // copy-shortcut from this popup — and must never drive "top".
      supaFetch('rpc/snippet_usage_counts','GET', null, 'select=*').then(function(r){ return r.json(); }),
      // Last expansion date per snippet (INACTIVE-001). A sibling of the counts
      // above over the same event log: same join, same ACL branch. Fails soft to
      // [] because the unused-asset notice is advisory: a missing aggregate
      // must not take the library down with it.
      supaFetch('rpc/snippet_last_used',   'GET', null, 'select=*')
        .then(function(r){ return r.ok ? r.json() : []; })
        .catch(function(){ return []; })
    ]).then(function(res) {
      var folders  = Array.isArray(res[0]) ? res[0] : [];
      var snippets = Array.isArray(res[1]) ? res[1] : [];
      var stats    = Array.isArray(res[2]) ? res[2] : [];
      var usage    = Array.isArray(res[3]) ? res[3] : [];
      var lastUsed = Array.isArray(res[4]) ? res[4] : [];
      var um = {};
      usage.forEach(function(u) { um[u.snippet_id] = u.uses || 0; });
      lastUsed.forEach(function(u) {
        if (u && u.snippet_id) lastUsedMap[u.snippet_id] = u.last_used_at || null;
      });
      var sm = {};
      stats.forEach(function(s) { sm[s.snippet_id] = s; });
      return {
        folders: folders,
        snippets: snippets.map(function(s) {
          var st = sm[s.id] || { uses: 0, fills: 0, last_used: null };
          return {
            id: s.id, title: s.title, shortcut: s.shortcut || '',
            // Owner of the row — accessible_snippets() returns your own rows
            // plus teammates' rows from shared folders, and this is the only
            // field that tells them apart (library stats, snippet-stats.js).
            user_id: s.user_id || null,
            // In a team folder: the detail says who used it last.
            team: !!(s.organization_id && s.folder_id),
            body: s.body || '', lang: s.lang || 'EN',
            bodies: (s.bodies && typeof s.bodies === 'object') ? s.bodies : {},
            // The formatted layout (Bold, lists), active language and per language.
            bodyHtml: s.body_html || '',
            bodiesHtml: (s.bodies_html && typeof s.bodies_html === 'object') ? s.bodies_html : {},
            folder: s.folder_id || '', fieldCfg: s.field_cfg || {}, lang_group_id: s.lang_group_id || s.id,
            sort_order: s.sort_order || 0,
            notion_page_id: s.notion_page_id || null,
            manually_edited: s.manually_edited || false,
            ai_generated: s.ai_generated || false,
            pinned: s.pinned || false,
            // Deprecated snippets expand with a warning (content.js reviewWarning).
            review_status: s.review_status || 'approved',
            // Search keywords: the search box reads them, as the menu on a page does.
            alternative_queries: Array.isArray(s.alternative_queries) ? s.alternative_queries : [],
            // One short note on when to use it, or null: shown on the row and in
            // the detail, and searched with the rest.
            usage_description: s.usage_description || null,
            // false = the person asked not to be warned when this snippet's
            // text looks unfinished (fill-form.js checksUnfinished).
            check_unfinished: s.check_unfinished !== false,
            expansions: um[s.id] || 0,
            // The fallback anchor for the unused-asset notice: a snippet with no
            // expansion on record is measured from the day it was added, which
            // is the only reading under which a never-used snippet can ever be
            // flagged at all.
            created_at: s.created_at || null,
            // When it last changed: the search window's Date edited chip.
            updated_at: s.updated_at || null,
            stats: { uses: st.uses || 0, fills: st.fills || 0, lastUsed: st.last_used || null }
          };
        })
      };
    }).catch(function(e) { console.error('[Fibonax] loadAll:', e); return null; });
  },
  upsertFolder: function(f) {
    supaFetch('folders', 'POST', {
      id: f.id, user_id: SB_CURRENT_USER_ID, name: f.name, ico: f.ico || 'folder', sort_order: f.sort_order || 0,
      parent_id: f.parent_id || null,
      description: (f.description || '').trim() || null
    }).catch(function(e) { console.error('upsertFolder:', e); });
  },
  updateStats: function(snippetId, uses, fills, lastUsed) {
    supaFetch('snippet_stats', 'POST', {
      snippet_id: snippetId, user_id: SB_CURRENT_USER_ID, uses: uses, fills: fills, last_used: lastUsed
    }).catch(function(e) { console.error('updateStats:', e); });
  },
  // Who last used each snippet and prompt in a team folder you can open, for
  // the "Last used by" line. Null when either read fails, so the line hides
  // rather than saying "Never used" about something that may have been used.
  loadTeamLastUse: function() {
    function read(fn, key) {
      return supaFetch('rpc/' + fn, 'GET', null, 'select=*').then(function(r) {
        if (!r.ok) throw new Error(fn + ' answered ' + r.status);
        return r.json();
      }).then(function(rows) {
        var map = {};
        (Array.isArray(rows) ? rows : []).forEach(function(u) {
          if (u && u[key]) map[u[key]] = { used_at: u.used_at, used_by_name: u.used_by_name || '' };
        });
        return map;
      });
    }
    return Promise.all([read('shared_snippet_last_use', 'snippet_id'), read('shared_prompt_last_use', 'prompt_id')])
      .then(function(res) { return { snippets: res[0], prompts: res[1] }; })
      .catch(function(e) { console.error('[Fibonax] Could not load who last used your team items:', e); return null; });
  },
  loadPrompts: function() {
    // No user_id filter — RLS handles both personal and org-shared prompts.
    // created_at joins the projection for INACTIVE-001: it is the anchor for a
    // prompt that has never been used, the same way snippets fall back to theirs.
    return supaFetch('prompts', 'GET', null,
      'select=id,user_id,name,content,shortcut,strategy_type,intent_category,last_used_at,created_at,updated_at,pinned,review_status,folder_id,organization_id,usage_description' +
      // Archived prompts are kept to be restored, not offered (AI-KNOWLEDGE P2).
      '&review_status=neq.archived&order=updated_at.desc'
    ).then(function(r) { return r.ok ? r.json() : []; })
      .catch(function() { return []; });
  },
  // The Brains tab reads what the phone's Brains page reads, through the same
  // RLS (app/public/mobile/index.html, loadMemory). Trashed Brains and items
  // stay out, and so do archived items: they are kept to be restored on the
  // dashboard, not to be pasted into a chat.
  loadBrainSpaces: function() {
    return supaFetchAll('memory_spaces',
      'select=id,name,description,is_default,user_id,updated_at&deleted_at=is.null&order=is_default.desc,name.asc,id.asc');
  },
  loadBrainItems: function() {
    return supaFetchAll('memory_shards',
      'select=id,space_id,name,summary,body,kind,token_estimate,pinned,review_status,user_id,updated_at' +
      '&deleted_at=is.null&review_status=neq.archived&order=pinned.desc,updated_at.desc,id.asc');
  },
  // What the search window's chips offer beyond the library itself: the
  // teammates (Created by) and the labels (Labels). Read once, the first time
  // the window opens. Each part fails soft to nothing, and the chip it feeds
  // is then simply not offered.
  loadSearchMeta: function() {
    function rows(table, qs) {
      return supaFetch(table, 'GET', null, qs)
        .then(function(r) { return r.ok ? r.json() : []; })
        .then(function(data) { return Array.isArray(data) ? data : []; })
        .catch(function(e) { console.error('[Fibonax] Search filters: could not read ' + table + ':', e); return []; });
    }
    // The team directory is a function that takes the team, so it is asked
    // for directly: supaFetch tells the server to answer a POST with no body.
    function directory(orgId) {
      return new Promise(function(resolve) {
        sbAuthHeaders(function(err, headers) {
          if (err || !headers) { resolve([]); return; }
          fetch(SUPA_URL + '/rest/v1/rpc/org_member_directory', {
            method: 'POST',
            headers: { apikey: headers.apikey, Authorization: headers.Authorization, 'Content-Type': 'application/json' },
            body: JSON.stringify({ p_org: orgId })
          }).then(function(r) { return r.ok ? r.json() : []; })
            .then(function(data) { resolve(Array.isArray(data) ? data : []); })
            .catch(function(e) { console.error('[Fibonax] Search filters: could not read the team:', e); resolve([]); });
        });
      });
    }
    function people() {
      if (!SB_CURRENT_USER_ID) return Promise.resolve([]);
      return rows('organization_members',
        'select=organization_id&user_id=eq.' + encodeURIComponent(SB_CURRENT_USER_ID) + '&order=created_at.asc&limit=1')
        .then(function(mine) { return mine.length && mine[0].organization_id ? directory(mine[0].organization_id) : []; });
    }
    return Promise.all([
      rows('labels', 'select=id,name'),
      rows('snippet_labels', 'select=snippet_id,label_id'),
      rows('prompt_labels', 'select=prompt_id,label_id'),
      people()
    ]).then(function(res) {
      var labelName = {}, meta = { names: {}, snippetLabels: {}, promptLabels: {} };
      res[0].forEach(function(l) { if (l && l.id) labelName[l.id] = l.name || ''; });
      function assign(map, id, labelId) {
        var name = labelName[labelId];
        if (id && name) (map[id] = map[id] || []).push(name);
      }
      res[1].forEach(function(row) { assign(meta.snippetLabels, row.snippet_id, row.label_id); });
      res[2].forEach(function(row) { assign(meta.promptLabels, row.prompt_id, row.label_id); });
      res[3].forEach(function(m) { if (m && m.user_id) meta.names[m.user_id] = m.display_name || m.email || ''; });
      return meta;
    });
  }
};

// ── USER PREFERENCES ──────────────────────────────────────────────
var userPrefs = { defaultLang: 'EN', aiProvider: 'anthropic', aiModel: 'claude-sonnet-4-20250514', aiApiKey: '' };

function loadUserPrefs(cb) {
  chrome.storage.local.get('sb_user_prefs', function(d) {
    if (d && d.sb_user_prefs) {
      var p = d.sb_user_prefs;
      if (p.defaultLang) userPrefs.defaultLang = p.defaultLang;
      if (p.aiProvider) userPrefs.aiProvider = p.aiProvider;
      if (p.aiModel) userPrefs.aiModel = p.aiModel;
      if (p.aiApiKey) userPrefs.aiApiKey = p.aiApiKey;
    }
    // Mirror the default language into the cache content.js reads.
    try { chrome.storage.local.set({ sb_default_lang: userPrefs.defaultLang }); } catch(e) {}
    if (cb) cb();
  });
}

function saveUserPrefs() {
  chrome.storage.local.set({ sb_user_prefs: userPrefs });
  try { chrome.storage.local.set({ sb_default_lang: userPrefs.defaultLang }); } catch(e) {}
}

// DEFAULT DATA
var DEFAULT_FOLDERS = [
  { id: 'f1', name: 'Presupuestos', ico: 'dollar', sort_order: 1 },
  { id: 'f2', name: 'AI Prompts',   ico: 'cpu', sort_order: 2 }
];

// STATE — start empty; defaults are never shown (prevents race condition where user
// edits a DEFAULT_SNIPPET before Supabase loads and the save silently fails).
var snips        = [];
var folders      = [];
var prompts      = [];
var trig         = '::';
var selFolder    = 'ALL';
var activeMode   = 'snippets';

// v2 launcher UI state (popup-only, and null-guarded throughout).
var expandedId      = null;   // snippet id whose inline detail is open
var detailLang      = null;   // active language inside the open detail
var detailFieldVals = {};     // user-entered field values for the open detail's fill form
var detailFieldFmts = {};     // formats picked in the Adjust panel, keyed the same way
var detailLinked    = {};     // fields holding a pasted page's answer, untouched since (Fill from link), keyed the same way
var detailSeasonOff = false;  // the open detail's seasonal line was left out this once (Leave out)
var detailLink      = newDetailLink(); // the open detail's Link box: what it holds and says, what the last read found
var detailLinkSeq   = 0;      // bumped by every read and every reset, so a late reply is dropped
var selIdx          = -1;     // keyboard selection index in the snippet list
var pSelIdx         = -1;     // keyboard selection index in the prompt list
var loaded          = false;  // true once the authoritative Supabase load resolves
var bSelIdx         = -1;     // keyboard selection index in the Brain list
var listAnimated    = false;  // entrance animation runs once, on first data render

// ── UNUSED-ASSET NOTICE (INACTIVE-001) ────────────────────────────
// lastUsedMap is the server's answer (snippet_last_used(), plus prompts'
// own last_used_at column); inaState is the local mirror and snooze list from
// chrome.storage.local. Both feed the shared decider in shared/inactivity.js,
// which is what keeps this surface and the dashboard agreeing on which assets
// are stale and how the sentence reads.
var lastUsedMap = {};
// DB.loadTeamLastUse(): { snippets: {id: use}, prompts: {id: use} }, or null
// until it has loaded (and when it failed).
var teamLastUse = null;
// The name a use from here shows under until the server's own answer arrives.
var myLastUseName = '';
var inaState    = null;   // null until storage resolves; the notice stays hidden
var inaIndex    = 0;      // which stale asset the strip is showing

// TRIGGER CONFIGURATION — cached in chrome.storage.local, owned by user_metadata
// autoInsert / autoInsertSeconds are owned by the dashboard (AUTO-INSERT-001); the
// popup carries them only so saveTriggerCfg, which writes this whole object, never
// drops them from the cache content.js reads.
var triggerCfg = { snippetTrigger: '::', promptTrigger: '"""', snippetActivationKey: 'Tab', promptActivationKey: 'Tab', autoCapitalize: true, autoInsert: false, autoInsertSeconds: 2 };

function loadTriggerCfg(cb) {
  try {
    chrome.storage.local.get('triggerCfg', function(d) {
      if (d && d.triggerCfg) {
        if (d.triggerCfg.snippetTrigger) triggerCfg.snippetTrigger = d.triggerCfg.snippetTrigger;
        if (d.triggerCfg.promptTrigger) triggerCfg.promptTrigger = d.triggerCfg.promptTrigger;
        if (d.triggerCfg.snippetActivationKey) triggerCfg.snippetActivationKey = d.triggerCfg.snippetActivationKey;
        if (d.triggerCfg.promptActivationKey) triggerCfg.promptActivationKey = d.triggerCfg.promptActivationKey;
        if (typeof d.triggerCfg.autoCapitalize === 'boolean') triggerCfg.autoCapitalize = d.triggerCfg.autoCapitalize;
        if (typeof d.triggerCfg.autoInsert === 'boolean') triggerCfg.autoInsert = d.triggerCfg.autoInsert;
        if (typeof d.triggerCfg.autoInsertSeconds === 'number') triggerCfg.autoInsertSeconds = d.triggerCfg.autoInsertSeconds;
      }
      if (cb) cb();
    });
  } catch(e) { if (cb) cb(); }
}
// Reflect the current triggerCfg on the read-only settings pane and the local
// prefs. Idempotent — called on first load and again after a user_metadata pull.
// Also derives the display prefix `trig` from the snippet trigger: the popup no
// longer writes triggers, it mirrors the dashboard-owned setting.
function applyTriggerCfgToInputs() {
  trig = triggerCfg.snippetTrigger || trig;
  var ti = gi('itrig');   if (ti) ti.textContent = triggerCfg.snippetTrigger;
  var pi = gi('iprompt'); if (pi) pi.textContent = triggerCfg.promptTrigger;
  var ie = gi('iex');     if (ie) ie.textContent = triggerCfg.snippetTrigger + 'quoteEN';
  var ac = gi('tcfg-autocap');     if (ac) ac.checked = triggerCfg.autoCapitalize !== false;
  // Segmented-control glyphs mirror the live triggers (never hardcoded).
  var mgs = gi('mglyph-snip');  if (mgs) mgs.textContent = triggerCfg.snippetTrigger;
  var mgp = gi('mglyph-prmpt'); if (mgp) mgp.textContent = triggerCfg.promptTrigger;
}
function saveTriggerCfg() {
  try { chrome.storage.local.set({triggerCfg: triggerCfg}); } catch(e) {}
}
function validateTriggerSeq(seq) {
  if (!seq || typeof seq !== 'string') return false;
  seq = seq.trim();
  return seq.length >= 1 && seq.length <= 5 && !/\s/.test(seq) && !/^[a-zA-Z0-9]$/.test(seq);
}
function triggerWouldCollide(key, val) {
  var otherKey = key === 'snippetTrigger' ? 'promptTrigger' : 'snippetTrigger';
  var otherVal = triggerCfg[otherKey];
  return val === otherVal || otherVal.indexOf(val) === 0 || val.indexOf(otherVal) === 0;
}

// HELPERS
function esc(s){ return String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
function uid(){  return 's'+Date.now()+Math.random().toString(36).slice(2,5); }
function fuid(){ return 'f'+Date.now()+Math.random().toString(36).slice(2,5); }
function gi(id){ return document.getElementById(id); }

function show(id){
  ['pane-list','pane-cfg','pane-focus'].forEach(function(p){
    var el=gi(p); if(el) el.className='pane'+(p===id?' on':'');
  });
}

function loadTrigger(cb){
  try{ chrome.storage.local.get('trigger',function(d){ if(d&&d.trigger) trig=d.trigger; if(cb) cb(); }); }
  catch(e){ if(cb) cb(); }
}
function saveTrigger(){ try{ chrome.storage.local.set({trigger:trig}); }catch(e){} }
// Snippets are stored in chrome.storage.local (5MB) because the array exceeds
// chrome.storage.sync's 8KB per-item limit, causing silent write failures.
// Cross-device sync is handled by Supabase, not chrome.storage.sync.
function syncSnippets(){
  try{
    chrome.storage.local.set({snippets:snips}, function(){
      if(chrome.runtime.lastError) console.error('syncSnippets local:', chrome.runtime.lastError.message);
    });
    // Also clear any stale snippets in sync (from pre-v2.13.1 versions) so
    // content.js doesn't accidentally fall back to an out-of-date list.
    chrome.storage.sync.remove('snippets', function(){
      if(chrome.runtime.lastError) { /* ignore: key may not exist */ }
    });
  }catch(e){ console.error('syncSnippets:',e); }
}

// Push the dashboard Prompt List to chrome.storage.local so the content
// script's """ picker can merge it with its built-in Base Prompts. Mirrors
// syncSnippets(). The row shape is decided in shared/prompt-cache.js, which the
// service worker writes through too, on its own refreshes.
function syncPrompts(){
  try{
    var patch = {};
    patch[SBPromptCache.KEY] = SBPromptCache.toRows(prompts);
    chrome.storage.local.set(patch, function(){
      if(chrome.runtime.lastError) console.error('syncPrompts local:', chrome.runtime.lastError.message);
    });
  }catch(e){ console.error('syncPrompts:',e); }
}


// ── FAVICON — brand mark by default, company logo when the user sets one ──
// The brand path lives on the <link data-brand>, so this stays path-agnostic.
// On the extension the *visible* toolbar icon is driven separately by the
// service worker (background.js → chrome.action.setIcon); the popup <link> is
// invisible but kept in parity with the dashboard tab here.
function sbSetFavicon(href) {
  var link = document.getElementById('sb-favicon');
  if (!link) return;
  var target = (typeof href === 'string' && href) ? href : (link.getAttribute('data-brand') || '');
  if (target && link.getAttribute('href') !== target) link.setAttribute('href', target);
}

// Extract a validated company-logo URL from user_metadata and apply it as the
// favicon, falling back to the brand mark when unset. `meta` is the
// auth.users.user_metadata object (company_logo_url is written by the dashboard).
function sbApplyCompanyFavicon(meta) {
  var url = (meta && typeof meta.company_logo_url === 'string' &&
             meta.company_logo_url.indexOf('https://') === 0) ? meta.company_logo_url : null;
  sbSetFavicon(url);
}

// ── CHANGELOG ─────────────────────────────────────────────────────
var CHANGELOG = [
  { version:'v3.184.0', date:'2026-12-28', label:'Save a whole page to a Brain',
    changes:[
      {type:'new', text:'Right-click any web page and choose Save page to Fibonax, or open the Brains tab here and click Save. Fibonax keeps the main text, without menus and adverts, and suggests the Brain it belongs in.'}
    ]},
  { version:'v3.122.0', date:'2026-11-11', label:'Pomodoro timer starts by itself',
    changes:[
      {type:'new', text:'Tick Start automatically in the Pomodoro timer and you never have to press Start again. The timer starts when Chrome opens, when you come back to your computer, and with a new block after the long break. It never starts by itself on your detox day, and after Stop it waits 30 minutes.'}
    ]},
  { version:'v3.111.0', date:'2026-11-01', label:'Pomodoro timer',
    changes:[
      {type:'new', text:'A Pomodoro timer in the popup, after the technique Francesco Cirillo created in the 1980s. Click the clock at the top right, then Start: work sessions with a short break after each one, and a long break at the end of the block. Pick the lengths and turn the chime on or off in the same place.'},
      {type:'new', text:'During a break, your web pages are covered by a break screen with the time left and an idea for the break. It lifts by itself when the break ends. Skip this break is always there, and skipped breaks are counted.'},
      {type:'new', text:'I need a break now gives you 1, 2 or 5 minutes in the middle of a session, then picks up where you left off. The popup counts your sessions, extra breaks and skipped breaks for today and the last 7 days.'},
      {type:'new', text:'Pick your detox day, your day off from screens, and add up to 5 pictures of what you love. Press Start on that day and your pictures ask you to take the day off; your breaks show them too, as a gallery when there is more than one. They stay on this computer.'}
    ]},
  { version:'v3.69.0', date:'2026-10-16', label:'SprintBrain is now Fibonax',
    changes:[
      {type:'new', text:'SprintBrain has a new name: Fibonax. Your account, snippets and prompts stay exactly as they were.'},
      {type:'new', text:'Your Brains are in the popup. Open the Brains tab to see each Brain and what is in it, copy one item, or copy a whole Brain to paste into an AI chat.'},
      {type:'fix', text:'On WhatsApp Web, the card that appears after a snippet no longer freezes the page. The cursor stays after the text and the card closes on its own.'},
      {type:'fix', text:'On Gmail, a snippet that asks you to fill in fields removes its shortcut completely, and Undo puts back the text around an emoji.'}
    ]},
  { version:'v2.135.0', date:'2026-07-31', label:'fix: snippets expand the text you just saved',
    changes:[
      {type:'fix', text:'Edit a snippet on the dashboard and typing its shortcut expands the new text straight away. Before, the extension could keep using the version it last saw when you opened the popup — so a dropdown you had just added did not appear.'},
      {type:'new', text:'Dropdown menus copied from Text Blaze now keep all their choices. Menus no longer need a name, and you can drag the choices into the order you want.'}
    ]},
  { version:'v2.133.0', date:'2026-07-30', label:'feat: build an action button without typing the code',
    changes:[
      {type:'new', text:'The snippet editor has a {button} chip beside {formmenu}. Give the button a label, add the lines it should set — PRICE = PRICE * 0.9 — pick how it handles spacing, and it writes the token for you.'}
    ]},
  { version:'v2.132.0', date:'2026-07-30', label:'feat: action buttons in snippets',
    changes:[
      {type:'new', text:'A snippet can now carry a button that changes its numbers for you — "10% off", "add city tax". Write {button label="10% off"}PRICE = PRICE * 0.9{/button} in the body; the button shows up when you fill the snippet, and never appears in the message itself.'}
    ]},
  { version:'v2.131.0', date:'2026-07-30', label:'feat: dropdown menu fields',
    changes:[
      {type:'new', text:'Snippets can now ask you to pick from a menu. In the snippet editor, hit {formmenu} to build one: type the choices, tick a default, allow several picks if you want. When the snippet expands, the menu is there to choose from.'}
    ]},
  { version:'v2.118.0', date:'2026-07-23', label:'fix: brand icon on the dashboard + marketing site',
    changes:[
      {type:'fix', text:'The Fibonax mark now shows as the browser-tab icon on the dashboard and the marketing site, matching the extension. They were still showing the old placeholder.'}
    ]},
  { version:'v2.117.0', date:'2026-07-23', label:'feat: your company logo as the app icon',
    changes:[
      {type:'new', text:'Set a company logo in Branding and it becomes the Fibonax icon — the browser-tab favicon on the dashboard, and the toolbar button for the extension. With no logo set, the Fibonax mark shows.'}
    ]},
  { version:'v2.110.0', date:'2026-07-18', label:'feat: wider popup',
    changes:[
      {type:'new', text:'The popup is a little wider (540px), so snippet titles and shortcuts have more room before they get cut off.'}
    ]},
  { version:'v2.109.0', date:'2026-07-18', label:'feat: click a snippet row to open it',
    changes:[
      {type:'new', text:'Clicking anywhere on a snippet row now opens its inline detail — languages, fill fields and the live preview. The row no longer copies the shortcut: Copy filled, Copy raw and Copy shortcut live inside the detail.'},
      {type:'new', text:'The web dashboard behaves the same — rows expand in place with the exact same detail. In the popup, Enter opens the selected snippet; Enter again copies the result.'}
    ]},
  { version:'v2.99.0', date:'2026-07-11', label:'fix: folder chips scroll with the mouse',
    changes:[
      {type:'fix', text:'When you have more folders than fit across the top, arrow buttons now appear at the edges and the mouse wheel scrolls the folder chips left and right. Before, folders past the right edge were cut off with no way to reach them using a mouse.'}
    ]},
  { version:'v2.98.0', date:'2026-07-11', label:'feat: fill snippet fields and copy the result from the popup',
    changes:[
      {type:'new', text:'Open a snippet in the popup and, if it has fields like {customer_name}, fill them right there and hit Copy filled — you get the finished text ready to paste into WhatsApp Web or anywhere the in-field trigger is awkward.'},
      {type:'new', text:'Dates, formulas and conditional blocks resolve too, using the same engine as the in-page trigger, so the copied text matches exactly. Copy raw still gives you the untouched template.'}
    ]},
  { version:'v2.97.0', date:'2026-07-11', label:'feat: popup redesign — a faster, search-first launcher',
    changes:[
      {type:'new', text:'The popup opens with the search box focused — just type to filter, press Enter to copy the top result. Arrow keys move through the list; no mouse needed.'},
      {type:'new', text:'Folders are now scrollable chips across the top instead of a narrow sidebar, so long folder names read in full and snippet rows use the whole width.'},
      {type:'new', text:'Open a snippet to see its languages side by side and copy the body text in any one of them — the extension could only copy the shortcut before.'},
      {type:'new', text:'Bigger, touch-friendly rows; a single "Open Dashboard" button; and the Notion status now lives as a small chip in the header that only appears once Notion is connected.'},
      {type:'fix', text:'The list no longer flashes "No snippets found" while it loads — it shows your cached snippets instantly, then refreshes.'}
    ]},
  { version:'v2.95.0', date:'2026-07-09', label:'feat: right-click menu icons match the app',
    changes:[
      {type:'new', text:'Folder and snippet icons in the right-click menu now come from the same icon set as the dashboard and the mobile app. A snippet shows its folder icon, so the same item looks the same on every surface.'},
      {type:'fix', text:'A folder whose icon you set in the dashboard now shows that icon in the menu, instead of a generic folder glyph.'}
    ]},
  { version:'v2.94.0', date:'2026-07-09', label:'feat: compact right-click menu, grouped by language',
    changes:[
      {type:'new', text:'Language variants of a snippet collapse into one entry with a language submenu. A folder that listed 30 rows now reads as about a dozen: pick the snippet, then the language.'},
      {type:'new', text:'Tighter rows showing icon, title and language only. The trigger shortcut moved off the menu; it is still shown on every snippet in the popup and dashboard.'},
      {type:'new', text:'Clear sections with headers and separators for Recent, your folders and Unfiled, plus sharper icons for airport, price, time and withdraw.'}
    ]},
  { version:'v2.93.0', date:'2026-07-09', label:'fix: the extension stays signed in',
    changes:[
      {type:'fix', text:'"Sign in via dashboard" now gives the extension a session of its own instead of borrowing the dashboard’s — the two no longer sign each other out'},
      {type:'fix', text:'A network blip or server hiccup during token refresh no longer signs you out — the extension keeps your session and retries'},
      {type:'new', text:'"Keep me signed in" now renews while you use Fibonax, so an active account stays signed in until you sign out'}
    ]},
  { version:'v2.87.0', date:'2026-07-03', label:'refactor: read-only popup — manage everything in the dashboard',
    changes:[
      {type:'refactor', text:'The popup is now a fast launcher: browse, search and copy snippets and prompts. Creating and editing snippets, folders, triggers, Notion credentials and Team Sync live only in the dashboard — one source of truth, no drift between surfaces'},
      {type:'new', text:'"Open Dashboard" button in the footer and a "Manage in dashboard" shortcut in Settings — both reuse an already-open dashboard tab instead of stacking duplicates'},
      {type:'refactor', text:'Settings pane slimmed to extension-local preferences (default language, selection suggestions) plus a read-only view of the active triggers, which sync from your dashboard settings'}
    ]},
  { version:'v2.73.0', date:'2026-06-24', label:'fix: team-shared snippets & prompts now sync to the mobile companion',
    changes:[
      {type:'fix', text:'Mobile companion (/mobile/) now shows team-shared snippets, prompts and folders. It was reading personal-only because every query filtered by user_id — so snippets like "Time" shared by a teammate were missing. Snippets now load via the accessible_snippets() RPC (the same source as this popup); folders and prompts rely on RLS, so org-shared rows surface for every member'},
      {type:'new', text:'Mobile new-folder form gains an icon picker and renders the shared SVG glyph set, matching the popup and dashboard'}
    ]},
  { version:'v2.64.0', date:'2026-06-21', label:'fix: Team Sync restored — shared snippets & prompts now visible to all team members',
    changes:[
      {type:'fix', text:'Team Sync button restored in Settings — moves personal snippets and prompts into the team-shared folder via the Phase B folder ACL, so all org members can see them through accessible_snippets()'},
      {type:'fix', text:'DB.loadPrompts() no longer filters by user_id — RLS now returns both personal and org-shared prompts in a single query'},
      {type:'fix', text:'Supabase migration adds the workspace owner to their org as admin, which was omitted from B1 and blocked visible-to-team resolution via can_read_folder()'}
    ]},
  { version:'v2.57.0', date:'2026-06-03', label:'feat: roomier popup + one-click Dashboard link + dashboard prompts in the """ picker',
    changes:[
      {type:'new', text:'Popup window is now larger — wider columns and a taller list so snippet titles, folder names and language badges have more breathing room and more rows show at a glance'},
      {type:'new', text:'New "Dashboard" button in the popup header opens app.fibonax.com in a browser tab, and focuses the existing tab if the dashboard is already open'},
      {type:'new', text:'The """ prompt picker now lists your saved dashboard prompts ("Prompt List") alongside the built-in Base Prompts — add a prompt in the dashboard and it shows up in any text field; the picker also works now even before you have any snippets'}
    ]},
  { version:'v2.40.0', date:'2026-05-19', label:'fix: snippet expansion — trigger no longer survives celebration on contenteditable fields',
    changes:[
      {type:'fix', text:'For CE fields (Gmail, Slack, Notion, etc.), the trigger text (e.g. ::time) now deletes atomically before the celebration modal appears, so focus changes during the 5-second window no longer leave ::shortcut in the field'},
      {type:'fix', text:'Same fix applied to the quick-picker (selectTriggerItem) code path'},
      {type:'fix', text:'restoreFieldState Undo path correctly skips re-deletion when the trigger was already pre-deleted'}
    ]},
  { version:'v2.38.0', date:'2026-05-18', label:'feat: design system v1.1 — harmonized across mobile, dashboard, extension',
    changes:[
      {type:'feat', text:'Single Azure primary (#1B4FD8) across every surface; Iris purple #6C5CE7 removed entirely from popup, overlay, and dashboard'},
      {type:'feat', text:'Mobile companion (/mobile/) redesigned: gradient hero, floating quick-action grid, Uber-style chips, Apple/Revolut tab bar'},
      {type:'feat', text:'Dashboard topbar hoisted to full width with brand square; sidebar active state gets 3px left bar + filled count pill'},
      {type:'feat', text:'Language palette aligned across surfaces: IT switched from red to green; MULTI violet added; FR aliased to MULTI'},
      {type:'feat', text:'Canonical mockup at design_handoff_design_system/mockups/harmonized-final.html is now the visual source of truth (codified in CLAUDE.md §Design System v1.1)'}
    ]},
  { version:'v2.37.0', date:'2026-05-16', label:'feat: Notion credentials shared between dashboard and extension via Supabase',
    changes:[
      {type:'feat', text:'Dashboard NotionSyncPanel now has editable API key and database ID fields; credentials are stored in Supabase user_metadata'},
      {type:'feat', text:'Extension pulls credentials from Supabase on boot if chrome.storage.local is empty, so dashboard-entered credentials are picked up automatically'},
      {type:'feat', text:'Extension pushes credentials to Supabase on every change, so the dashboard stays in sync with popup edits'},
      {type:'feat', text:'Single source of truth: both surfaces read and write notion_api_key / notion_db_id from auth.users.user_metadata'}
    ]},
  { version:'v2.36.0', date:'2026-05-14', label:'Fix: Notion sync dedup — one row per snippet group, multi-lang Body properties',
    changes:[
      {type:'fix', text:'NotionPush now groups all language variants by lang_group_id and upserts a single Notion page per snippet — no more N rows for N languages'},
      {type:'fix', text:'Per-language Body properties (Body EN, Body IT, Body ES, Body MULTI) replace the single Body field; Notion pull recreates all variants from these properties'},
      {type:'fix', text:'onComplete match logic now prioritises exact snippet id before falling back to notion_page_id+lang — prevents variant cross-contamination on re-sync'},
      {type:'fix', text:'Sync is idempotent: triggering sync multiple times on the same snippets produces no new Notion rows'}
    ]},
  { version:'v2.35.0', date:'2026-05-14', label:'Fix: stop DEFAULT_SNIPPETS flash + old-snippet save race condition',
    changes:[
      {type:'fix', text:'snips and folders now initialise as empty arrays instead of DEFAULT_SNIPPETS/DEFAULT_FOLDERS — no hardcoded snippets are ever shown before Supabase data loads'},
      {type:'fix', text:'Eliminated race condition: opening Edit on a DEFAULT_SNIPPET before DB loaded set editId to a string key (e.g. "quoteEN") that no longer existed in snips after load, causing doSave() to return silently without saving'},
      {type:'fix', text:'doSave() now shows a visible error toast when findSnip(editId) returns null, so failures are never silent'},
      {type:'fix', text:'Empty-DB branch now sets folders=DEFAULT_FOLDERS in memory (not just seeds to Supabase) so folder sidebar renders correctly on first-ever launch'}
    ]},
  { version:'v2.32.0', date:'2026-05-10', label:'Fix: snippet edits persist — Notion sync respects manually_edited flag',
    changes:[
      {type:'fix', text:'Removing "!!" (or any trigger prefix) from a snippet shortcut or body now persists across popup restarts — Notion sync no longer overwrites manually-edited snippets'},
      {type:'fix', text:'_runNotionSync onComplete skips overwriting any snippet where manually_edited=true, so Notion can no longer restore stale shortcuts'},
      {type:'fix', text:'The always-upsert pass (line 856) now checks manually_edited before pushing Notion data back to Supabase'},
      {type:'fix', text:'doSave(), applyTrig(), and trigger-change handler all set manually_edited=true so the guard is active from the first save'}
    ]},
  { version:'v2.31.0', date:'2026-05-09', label:'Changelog modal: missing entry + key fix + footer',
    changes:[
      {type:'fix', text:'v2.30.0 entry was missing from CHANGELOG — modal appeared empty when opened on the latest build'},
      {type:'fix', text:'Renderer now reads rel.changes || rel.items so entries written with either key display correctly (v2.27–v2.29 were silently blank)'},
      {type:'new', text:'Changelog modal footer shows "Ver. [latest] Last Update: [date]" for at-a-glance version info'}
    ]},
  { version:'v2.30.0', date:'2026-05-09', label:'Push-to-Sync team snippet sharing',
    changes:[
      {type:'new', text:'Team Sync section in Settings — "Sincronizza Snippet con il Team" button promotes private snippets to team-visible status on demand'},
      {type:'new', text:'DB: is_shared column added to snippets; RLS policy extended to expose shared snippets to all authenticated team members'},
      {type:'new', text:'Extension loadData() now fetches both private (user_id match) and shared snippets in a single OR-filtered query'},
      {type:'new', text:'Last sync timestamp persisted to chrome.storage.local and displayed in the Team Sync panel'}
    ]},
  { version:'v2.29.0', date:'2026-05-09', label:'Fix: lang-modal expansion now replaces trigger text',
    items:[
      {type:'fix', text:'Picking a language no longer leaves the literal ::shortcut in the field. Root cause: trigger chars were pre-deleted before opening the modal, but the contenteditable path of deleteChars only SETS a non-collapsed selection — opening the modal stole focus and wiped that selection, so the eventual insertText fell back to inserting at the cursor and the trigger survived. Fix: pass the trigger length through the modal and let handleMatch perform the delete + insert atomically after the user picks a language.'}
    ]},
  { version:'v2.28.0', date:'2026-05-09', label:'Fix: case-insensitive shortcut match + empty-body CE expansion',
    items:[
      {type:'fix', text:'::Time (or any mixed-case variant) now directly expands ::time without requiring the picker — shortcut comparison is now case-insensitive'},
      {type:'fix', text:'Typing a shortcut whose snippet has an empty body no longer leaves the trigger text selected in the field (contenteditable fix: execCommand is now always fired on the first line so the non-collapsed selection is atomically cleared)'}
    ]},
  { version:'v2.27.0', date:'2026-05-08', label:'Fix: clean lang modal insertion + deduplicated picker',
    items:[
      {type:'fix', text:'Trigger chars (e.g. ::goodnight) are now deleted before the language modal appears, so the chosen translation inserts cleanly without leftover text'},
      {type:'fix', text:'Trigger picker now shows one entry per language group instead of listing every variant (EN/ES/IT/FR) separately — selecting it opens the language modal'}
    ]},
  { version:'v2.26.0', date:'2026-05-08', label:'Fix: lang modal now fires from trigger picker',
    changes:[
      {type:'fix', text:'The language picker modal was only wired into checkBuf() (direct full-trigger match) but NOT into selectTriggerItem() (the inline trigger picker that appears when typing ::goo…). Since most users select snippets from the picker, the modal never appeared. Now both paths share _findLangVariants() and show the modal when siblings exist.'},
      {type:'refactor', text:'Extracted _findLangVariants(item) as a shared helper — dual-pass detection (lang_group_id first, shortcut-base heuristic second) used by both checkBuf() and selectTriggerItem().'}
    ]},
  { version:'v2.26.0', date:'2026-05-15', label:'Fix: OTP email delivery failure — diagnostic logging for auth errors',
    changes:[
      {type:'fix', text:'Added HTTP status code logging to sbRequestOtp so SMTP failures (e.g. 535 Authentication credentials invalid) appear in the browser console. Rate-limit responses (HTTP 429) now surface a clear user message instead of the raw Supabase error string.'},
      {type:'fix', text:'Added console.error logging to LoginPage.tsx signInWithOtp error path for the same diagnostic purpose.'}
    ]},
  { version:'v2.25.0', date:'2026-05-08', label:'Fix: multi-language modal now fires for all snippets',
    changes:[
      {type:'fix', text:'Modal was never triggered because all snippets have lang_group_id=null in Supabase. Added a shortcut-base heuristic as fallback: strips the trailing language suffix (EN/ES/IT/FR/MULTI) from the shortcut and groups snippets that share the same base (e.g. /quoteEN + /quoteES + /quoteIT → modal with 3 buttons). Explicit lang_group_id is still tried first for forward compatibility.'}
    ]},
  { version:'v2.24.0', date:'2026-05-08', label:'Language picker modal for multi-language snippets',
    changes:[
      {type:'feat', text:'When typing a trigger that matches a snippet with multiple language variants, a modal now appears letting the user pick the target language (EN/IT/ES/FR) before inserting. Each button shows the country flag and language name. Escape or backdrop click cancels without insertion.'}
    ]},
  { version:'v2.23.2', date:'2026-05-08', label:'Submenu flips left near popup edge',
    changes:[
      {type:'fix', text:'"Move to folder" submenu no longer hides past the popup right edge — when the parent menu is anchored near the right side, the submenu flips to the left (reported by Alessandro after the v2.23.1 patch)'}
    ]},
  { version:'v2.23.1', date:'2026-05-08', label:'Popup context-menu polish',
    changes:[
      {type:'fix', text:'"More actions" dropdown no longer clips behind the popup edge — menu measures itself off-screen, then clamps inside the viewport with a 4px safe margin (reported by Alessandro)'},
      {type:'fix', text:'Empty-area context menu now uses the same boundary-aware clamping logic'},
      {type:'fix', text:'Removed "Share snippet" entry from the snippet context menu — handler and menu item both gone'}
    ]},
  { version:'v2.23.0', date:'2026-05-08', label:'Strict colon-prefix trigger',
    changes:[
      {type:'fix', text:'Removed implicit bare-keyword matching — snippets now fire ONLY when the user types the configured "::" prefix (reported by Valentina, false positives in normal prose)'},
      {type:'fix', text:'Typing a shortcut as part of a sentence ("the price is...") no longer expands. The "::" trigger is mandatory for every snippet, regardless of how it was stored'}
    ]},
  { version:'v2.22.1', date:'2026-05-07', label:'Gmail false-positive fix',
    changes:[
      {type:'fix', text:'Implicit word-boundary trigger no longer fires on the lone keyword at buffer start (typing "time" in fresh Gmail compose was firing /time)'},
      {type:'fix', text:'Buffer sanitized for zero-width / NBSP / soft-hyphen artifacts injected by rich-text contenteditable (Gmail, Slack)'},
      {type:'fix', text:'Implicit keyword minimum raised from 2 → 3 chars; preceding-char check switched to explicit delimiter allowlist'}
    ]},
  { version:'v2.22.0', date:'2026-05-07', label:'Design System Redesign',
    changes:[
      {type:'new', text:'Popup redesigned to match Fibonax design system — iris accent, new typography tokens, refined spacing'},
      {type:'new', text:'shared/tokens/colors_and_type.css imported into the popup bundle (--sb-* design tokens)'},
      {type:'new', text:'Sync bar uses CheckCircle icon in --sb-ok green; header count rendered as muted pill chip'},
      {type:'new', text:'Edit and New Snippet buttons restyled with --sb-line border and --sb-r-xl radius'},
      {type:'new', text:'Version bar uses .ver-bar / .dt classes with --sb-mono and --sb-ink-subtle tokens'}
    ]},
  { version:'v2.21.0', date:'2026-05-07', label:'Paste Fix + Implicit Triggers + Sidebar Sync',
    changes:[
      {type:'fix', text:'Paste with "/" no longer triggers snippet execution — dedicated paste guard clears buffer before any trigger evaluation'},
      {type:'fix', text:'Ctrl+V / Cmd+V keydown no longer leaks characters into the trigger buffer'},
      {type:'new', text:'Implicit trigger system — typing a bare keyword (e.g. "price") now activates the matching snippet with word-boundary detection; ::price still works as before'},
      {type:'fix', text:'Sidebar and snippet list always refresh after Notion sync completes, even when no diff was detected'},
      {type:'fix', text:'Extension version display always reads from manifest — no stale cached value'}
    ]},
  { version:'v2.16.1', date:'2026-04-25', label:'WhatsApp Trigger Residue Fix',
    changes:[
      {type:'fix', text:'Trigger text (e.g. ::firma) no longer left as residue after snippet insertion in WhatsApp Web'},
      {type:'fix', text:'insertText: fixed inverted containment check that caused unnecessary el.focus() on inner Lexical span, resetting the deletion selection'},
      {type:'fix', text:'checkBuf: direct snippet match now cancels the debounce picker timer, preventing a spurious picker after a direct trigger fires'}
    ]},
  { version:'v2.9.1', date:'2026-03-29', label:'Deferred Trigger + Trigger Sync',
    changes:[
      {type:'fix', text:'Trigger no longer opens picker immediately — deferred with 600ms debounce for shortcut matching'},
      {type:'fix', text:'Typing ::firm now inserts snippet directly without popup interruption'},
      {type:'fix', text:'Trigger prefix and Inline Trigger Sequences now synchronized as single source of truth'},
      {type:'fix', text:'Changing trigger in settings auto-rewrites all snippet shortcuts'},
      {type:'fix', text:'Removed / as preset trigger option — conflicts with WhatsApp, Claude, Notion'},
      {type:'fix', text:'Migrated all /-prefixed default snippets to ;; prefix'}
    ]},
  { version:'v2.8', date:'2026-03-28', label:'Version Alignment + Trigger Picker Fix',
    changes:[
      {type:'fix', text:'Trigger picker scroll — no longer closes when scrolling inside the list'},
      {type:'fix', text:'Trigger picker click — mousedown handler prevents premature close'},
      {type:'fix', text:'Removed 8-snippet cap — all snippets now show in picker'},
      {type:'new', text:'Taller picker (320px) with overscroll-behavior:contain'},
      {type:'fix', text:'Version alignment — all files now report v2.8'}
    ]},
  { version:'v2.7', date:'2026-03-22', label:'Configurable Dual Triggers + Paste Fix',
    changes:[
      {type:'new', text:'Configurable dual trigger system — :: for snippets, """ for prompts'},
      {type:'new', text:'Inline trigger picker — type :: to browse snippets, """ for prompt templates'},
      {type:'new', text:'Trigger settings UI in popup — change trigger sequences and activation keys'},
      {type:'new', text:'Notion integration — auto-log trigger config changes to a Notion database'},
      {type:'fix', text:'Paste event handlers — clipboard input now triggers all UI updates reliably'},
      {type:'fix', text:'Overlay fill fields respond to paste events for preview updates'}
    ]
  },
  { version:'v2.6', date:'2026-03-21', label:'Urgency Timer & Scarcity',
    changes:[
      {type:'new', text:'Optional countdown timer for quote snippets (Combo Deals style)'},
      {type:'new', text:'Inventory scarcity label: "Only N unit(s) left" with pulsing indicator'},
      {type:'new', text:'Timer persists across page refreshes — no reset on reload'},
      {type:'new', text:'Timer expiration blocks quote insertion in content script'},
      {type:'new', text:'Toggle enable_urgency_timer + duration/units in snippet editor'}
    ]
  },
  { version:'v2.3', date:'2026-03-18', label:'Cloud Sync + Context Menu',
    changes:[
      {type:'new', text:'Supabase cloud sync — snippets shared across all team devices in real time'},
      {type:'new', text:'Right-click any text field on any website to insert a snippet (TextBlaze style)'},
      {type:'new', text:'Context menu groups snippets by folder with submenus'},
      {type:'new', text:'Fibonax rebrand — clean logo, version footer'},
      {type:'fix', text:'Full popup.js clean rewrite — no more patching bugs'}
    ]
  },
  { version:'v2.2', date:'2026-03-17', label:'Folders + Stats',
    changes:[
      {type:'new', text:'Folder sidebar — organize snippets by category'},
      {type:'new', text:'Right-click inside popup — duplicate, move, rename, delete'},
      {type:'new', text:'Usage statistics — use count, fill rate, last used'},
      {type:'new', text:'Celebration card shows usage milestones'}
    ]
  },
  { version:'v2.1', date:'2026-03-16', label:'Chrome Extension',
    changes:[
      {type:'new', text:'Chrome Extension — type ;;shortcut anywhere to auto-expand'},
      {type:'new', text:'Configurable trigger character (;;, ::, !!)'},
      {type:'fix', text:'MV3 CSP — moved all JS to external popup.js'}
    ]
  },
  { version:'v2.0', date:'2026-03-15', label:'Web App Launch',
    changes:[
      {type:'new', text:'Full snippet manager with formula engine'},
      {type:'new', text:'Conditional logic {if:A>0}...{endif}'},
      {type:'new', text:'Confetti + Human vs Machine celebration'}
    ]
  }
];

function openChangelog() {
  var body = gi('cl-scroll');
  var h = '';
  CHANGELOG.forEach(function(rel) {
    h += '<div class="cl-rel">'
      + '<div class="cl-rh">'
      + '<span class="cl-rv">'+esc(rel.version)+'</span>'
      + '<span class="cl-rl">'+esc(rel.label)+'</span>'
      + '<span class="cl-rd">'+rel.date+'</span>'
      + '</div><div class="cl-cs">';
    (rel.changes || rel.items || []).forEach(function(c) {
      h += '<div class="cl-c"><span class="cl-b '+c.type+'">'+c.type+'</span><span>'+esc(c.text)+'</span></div>';
    });
    h += '</div></div>';
  });
  body.innerHTML = h;
  var latest = CHANGELOG[0];
  var ft = gi('cl-footer');
  if (ft) ft.innerHTML = '<span>Ver. <strong>'+esc(latest.version)+'</strong></span><span>Last Update: <strong>'+esc(latest.date)+'</strong></span>';
  gi('cl-bg').className = 'cl-bg on';
}

function closeChangelog() { gi('cl-bg').className = 'cl-bg'; }

function applyPopupGreeting(session) {
  var greetEl = document.getElementById('pop-greet');
  var nameEl  = document.getElementById('pop-name');
  if (!greetEl || !nameEl) return;

  var h = new Date().getHours();
  greetEl.textContent = h >= 5 && h < 12 ? 'Good morning,'
                      : h >= 12 && h < 18 ? 'Good afternoon,'
                      : 'Good evening,';

  function setName(n) { if (n) { nameEl.textContent = n; myLastUseName = n; } }

  // Instant: cached name from a previous session
  chrome.storage.local.get('sb_display_name', function(d) {
    if (d && d.sb_display_name) {
      setName(d.sb_display_name);
    } else if (session && session.email) {
      var p = session.email.split('@')[0];
      setName(p.charAt(0).toUpperCase() + p.slice(1));
    }
  });

  // Async: fetch accurate full_name from Supabase and cache it
  sbAuthHeaders(function(err, headers) {
    if (err || !headers) return;
    fetch(SB_SUPA_URL + '/auth/v1/user', { headers: headers })
      .then(function(r) { return r.json(); })
      .then(function(j) {
        var meta = j && j.user_metadata ? j.user_metadata : {};
        sbApplyCompanyFavicon(meta);
        var full = (meta.full_name || meta.name || '').trim();
        var first = full.split(/\s+/)[0];
        if (first) {
          setName(first);
          chrome.storage.local.set({ sb_display_name: first });
        }
      })
      .catch(function() {});
  });
}

// BOOT — called once on popup open
function boot() {
    refreshUI();

    // Instant hydrate from the local cache (same shape as `snips`, written by
    // syncSnippets) so the list shows immediately instead of flashing empty
    // while Supabase loads. The authoritative DB.loadAll below reconciles.
    try {
      chrome.storage.local.get('snippets', function (d) {
        if (!snips.length && d && Array.isArray(d.snippets) && d.snippets.length) {
          snips = d.snippets;
          refreshUI();
        }
      });
    } catch (e) {}

    // The person's occasions, for the seasonal line ({seasonal}): the copy
    // auth.js keeps on this device, and again when a pull from the account
    // changes it. shared/season.js answers from this list.
    try {
      chrome.storage.local.get([SBSeason.STORAGE_KEY, SBMyDetails.STORAGE_KEY], function (d) {
        SBSeason.set(d && d[SBSeason.STORAGE_KEY]);
        // Your details ({my: …}), kept by the worker, read the same way.
        SBMyDetails.set(d && d[SBMyDetails.STORAGE_KEY]);
      });
      chrome.storage.onChanged.addListener(function (changes) {
        if (changes[SBSeason.STORAGE_KEY]) SBSeason.set(changes[SBSeason.STORAGE_KEY].newValue);
        if (changes[SBMyDetails.STORAGE_KEY]) SBMyDetails.set(changes[SBMyDetails.STORAGE_KEY].newValue);
      });
    } catch (e) {}

    loadTriggerCfg(function () {
          applyTriggerCfgToInputs();
          refreshUI();
          var ac = gi('tcfg-autocap');
          if (ac) {
            ac.addEventListener('change', function () {
              triggerCfg.autoCapitalize = ac.checked;
              saveTriggerCfg();
            });
          }
          // Refresh from the single source of truth (user_metadata) so the popup
          // reflects a trigger changed on the dashboard, then repaint the lists.
          if (typeof sbPullTriggerMetadata === 'function') {
            sbPullTriggerMetadata(function (err, meta) {
              // The same pull carries the unused-asset threshold, which the
              // dashboard owns for the same reason it owns the triggers: the
              // popup does not write settings (v2.87.0), and one number that
              // differs per surface would put the two libraries out of step.
              inaApplyThresholdMeta(meta);
              loadTriggerCfg(function () { applyTriggerCfgToInputs(); refreshUI(); });
            });
          }
    });

    loadUserPrefs(function() {
      var dl = gi('cfg-default-lang');
      if (dl) dl.value = userPrefs.defaultLang;
    });

    SBSaintOfDay.loadEnabled(function(on) {
      saintOn = on;
      var sw = gi('tcfg-saint');
      if (sw) sw.checked = on;
      showSaint();
    });

    focusInit();

    // The snooze list and the offline last-used mirror. Repaints on arrival
    // because the library load below does not wait for it, and the notice stays
    // hidden until both have landed.
    inaLoadState(function() { refreshUI(); });

    Promise.all([DB.loadAll(), DB.loadPrompts()]).then(function(results) {
      loaded = true;
      var data    = results[0];
      var prmData = Array.isArray(results[1]) ? results[1] : [];
      prompts = prmData;
      if (data && data.snippets && data.snippets.length > 0) {
        snips   = data.snippets;
        folders = (data.folders && data.folders.length > 0) ? data.folders : DEFAULT_FOLDERS;
      } else {
        folders = DEFAULT_FOLDERS.slice();
        DEFAULT_FOLDERS.forEach(function (f) { DB.upsertFolder(f); });
      }
      syncSnippets();
      syncPrompts();
      inaPrune();
      refreshUI();
    });
    loadTeamLastUse();

    // The Brains alone, for the count on their tab. What is in them loads when
    // the tab opens (loadBrains), so a popup opened for a snippet never reads
    // every Brain's text.
    DB.loadBrainSpaces().then(function(rows) {
      if (brainsLoaded) return;
      brains = rows;
      refreshUI();
    }, function(e) {
      console.error('[Fibonax] Could not count your Brains:', e);
    });

    showWelcome();
    showReviewPrompt();
}

// UI REFRESH
// Every count comes from the shared core. A snippet with four translations is
// one snippet here and in the folder badges. See
// extension/shared/snippet-stats.js for the grouping rule.
function groupCount(arr){ return SBSnippetStats.count(arr); }
function libraryStats(){ return SBSnippetStats.stats(snips, SB_CURRENT_USER_ID); }
// A prompt has no translations, so a row is a prompt. rowStats keeps the
// breakdown agreeing with the count on the tab.
function promptStats(){ return SBSnippetStats.rowStats(prompts, SB_CURRENT_USER_ID); }
// The breakdown under the tabs describes whichever library is on screen.
function renderLibStats(){
  var ls=gi('lib-stats'); if(!ls) return;
  if(activeMode==='brains'){ ls.textContent=brainStatsLine(brains.length, brainsLoaded ? brainItems.length : null); return; }
  ls.textContent=SBSnippetStats.statsLine(activeMode==='prompts' ? promptStats() : libraryStats());
}
// ── UNUSED-ASSET NOTICE (INACTIVE-001) ────────────────────────────
//
// One strip, two buttons. The popup is read-only (v2.87.0), so it gets Review,
// which opens the dashboard on the asset, and Keep, which silences it locally.
// This file cannot delete or edit anything on its own.
//
// Everything about WHICH assets appear and HOW the sentence reads comes from
// shared/inactivity.js, so the dashboard's React banner says the same words.

function inaLoadState(cb) {
  var SBI = window.SBInactivity;
  if (!SBI) { if (cb) cb(); return; }
  try {
    chrome.storage.local.get(SBI.STORAGE_KEY, function(d) {
      inaState = SBI.normalizeState(d && d[SBI.STORAGE_KEY]);
      if (cb) cb();
    });
  } catch(e) { inaState = SBI.normalizeState(null); if (cb) cb(); }
}

// The threshold arrives with the rest of user_metadata, under the same
// inactivity_months key the dashboard settings page writes. An absent or
// out-of-range value leaves the current one alone; the shared module clamps.
function inaApplyThresholdMeta(meta) {
  var SBI = window.SBInactivity;
  if (!SBI || !meta || typeof meta !== 'object') return;
  if (meta.inactivity_months === null || meta.inactivity_months === undefined) return;
  var months = SBI.clampMonths(meta.inactivity_months);
  var next = SBI.normalizeState(inaState);
  if (next.thresholdMonths === months) return;
  next.thresholdMonths = months;
  inaSaveState(next);
  renderInactive();
}

function inaSaveState(state) {
  var SBI = window.SBInactivity;
  if (!SBI) return;
  inaState = SBI.normalizeState(state);
  try {
    var patch = {};
    patch[SBI.STORAGE_KEY] = inaState;
    chrome.storage.local.set(patch);
  } catch(e) { /* storage unavailable, the notice reappears next open */ }
}

// Language variants are one asset to the user and one row in the list, so they
// are one notice. The group's date is the most recent use of ANY variant and
// the earliest creation of any of them: expanding the Spanish body is using the
// snippet, and four separate warnings for one entry would be noise.
function inaSnippetItems() {
  var groups = SBSnippetStats.index(snips).groups;
  var items = [], merged = {};
  groups.forEach(function(g) {
    var master = g.master;
    if (!master || !master.id) return;
    var id = String(master.id);
    var bestUse = null, firstMade = null;
    (g.rows && g.rows.length ? g.rows : [master]).forEach(function(r) {
      var raw = lastUsedMap[r.id];
      if (raw) {
        var t = new Date(raw).getTime();
        if (isFinite(t) && (bestUse === null || t > bestUse)) bestUse = t;
      }
      var c = r.created_at ? new Date(r.created_at).getTime() : NaN;
      if (isFinite(c) && (firstMade === null || c < firstMade)) firstMade = c;
    });
    if (bestUse !== null) merged[id] = bestUse;
    items.push({
      id: id,
      name: String(master.title || '').replace(/\s*(EN|ES|IT|FR)$/, ''),
      trigger: master.shortcut ? trig + shortWord(master.shortcut) : '',
      createdAt: firstMade
    });
  });
  return { items: items, serverMap: merged };
}

// Prompts carry their own last_used_at column, written by increment_prompt_usage,
// so they need no event-log lookup. Same shape out, same decider.
function inaPromptItems() {
  var items = [], merged = {};
  (prompts || []).forEach(function(p) {
    if (!p || !p.id) return;
    var id = String(p.id);
    if (p.last_used_at) merged[id] = p.last_used_at;
    items.push({
      id: id,
      name: p.name || 'Untitled',
      trigger: p.shortcut || '',
      createdAt: p.created_at || null
    });
  });
  return { items: items, serverMap: merged };
}

function inaCurrent() {
  return activeMode === 'prompts' ? inaPromptItems() : inaSnippetItems();
}

// Drop mirror entries and snoozes for assets that no longer exist. Without this
// a deleted snippet keeps its row for ever, and a reused id would inherit a
// stranger's snooze. Runs once per authoritative load, over
// snippets AND prompts together so neither section prunes the other's keys.
function inaPrune() {
  var SBI = window.SBInactivity;
  if (!SBI || !inaState) return;
  var ids = [];
  (snips || []).forEach(function(s) {
    if (!s || !s.id) return;
    ids.push(String(s.id));
    if (s.lang_group_id) ids.push(String(s.lang_group_id));
  });
  (prompts || []).forEach(function(p) { if (p && p.id) ids.push(String(p.id)); });
  if (!ids.length) return;
  inaSaveState(SBI.pruneState(inaState, ids));
}

function inaStale() {
  var SBI = window.SBInactivity;
  if (!SBI || !inaState) return [];
  var src = inaCurrent();
  return SBI.findInactive(src.items, src.serverMap, inaState, Date.now());
}

function inaOpenInDashboard(id) {
  var url = activeMode === 'prompts'
    ? SB_DASHBOARD_HOME_URL + 'prompts?prompt=' + encodeURIComponent(id)
    : SB_DASHBOARD_HOME_URL + '?snippet=' + encodeURIComponent(id);
  try { chrome.tabs.create({ url: url }); }
  catch(e) { try { window.open(url, '_blank'); } catch(e2) {} }
}

function renderInactive() {
  var el = gi('ina-card');
  if (!el) return;
  var SBI = window.SBInactivity;
  // Hidden until the library AND the local state have both resolved: a notice
  // built on half the data would accuse a snippet that simply had not loaded.
  // Brains keep no record of use, so the notice has nothing to say about them.
  if (!SBI || !inaState || !loaded || activeMode === 'brains') { el.style.display = 'none'; el.innerHTML = ''; return; }

  var stale = inaStale();
  if (!stale.length) { el.style.display = 'none'; el.innerHTML = ''; return; }

  if (inaIndex >= stale.length) inaIndex = stale.length - 1;
  if (inaIndex < 0) inaIndex = 0;
  var entry = stale[inaIndex];
  var noun = activeMode === 'prompts' ? 'prompt' : 'snippet';

  var nav = stale.length > 1
    ? '<div class="ina-nav">'
      + '<button class="ina-arrow" id="ina-prev" type="button" title="Previous" aria-label="Previous unused ' + noun + '"'
      + (inaIndex === 0 ? ' disabled' : '') + '><svg viewBox="0 0 24 24"><polyline points="15 18 9 12 15 6"/></svg></button>'
      + '<span class="ina-step">' + (inaIndex + 1) + ' of ' + stale.length + '</span>'
      + '<button class="ina-arrow" id="ina-next" type="button" title="Next" aria-label="Next unused ' + noun + '"'
      + (inaIndex === stale.length - 1 ? ' disabled' : '') + '><svg viewBox="0 0 24 24"><polyline points="9 18 15 12 9 6"/></svg></button>'
      + '</div>'
    : '';

  var buttons = '<button class="ina-btn" id="ina-review" type="button">Review</button>'
    + '<button class="ina-btn primary" id="ina-keep" type="button">Keep</button>';

  el.innerHTML =
    '<div class="ina-head">'
      + '<span class="ina-title">Unused ' + noun + '</span>'
      + '<span class="ina-count">' + stale.length + ' not used in ' + inaState.thresholdMonths + ' months</span>'
    + '</div>'
    + '<div class="ina-msg">' + esc(SBI.message(entry)) + '</div>'
    + '<div class="ina-row">' + buttons + nav + '</div>';
  el.style.display = '';

  var prev = gi('ina-prev');
  if (prev) prev.addEventListener('click', function() { inaIndex--; renderInactive(); });
  var next = gi('ina-next');
  if (next) next.addEventListener('click', function() { inaIndex++; renderInactive(); });

  var keep = gi('ina-keep');
  if (keep) keep.addEventListener('click', function() {
    // Keep does NOT write a usage event. The event log is what Analytics and
    // the top-snippet badge read, and inventing an expansion there would make
    // both of them lie. A local snooze answers the same question honestly.
    inaSaveState(SBI.recordKeep(inaState, entry.id, Date.now()));
    inaIndex = 0;
    renderInactive();
    try { showToast('Kept. Hidden for ' + SBI.KEEP_DAYS + ' days'); } catch(e) {}
  });

  var review = gi('ina-review');
  if (review) review.addEventListener('click', function() { inaOpenInDashboard(entry.id); });
}

function refreshUI(){
  var tp=gi('tp'); if(tp && activeMode!=='prompts') tp.innerHTML='<span class="isc-pfx">'+esc(trig)+'</span>quoteEN';
  var st=libraryStats();
  var mcs=gi('mct-snip'); if(mcs) mcs.textContent=st.total;
  var mcp=gi('mct-prmpt'); if(mcp) mcp.textContent=prompts.length;
  var mcb=gi('mct-brain'); if(mcb) mcb.textContent=brains.length;
  renderLibStats();
  renderFolders();
  renderInactive();
  if(activeMode==='prompts') renderPrompts();
  else if(activeMode==='brains') renderBrains();
  else renderList();
  // The search window lists the same library: fresh rows go in with the
  // highlight left where it was.
  searchItemsCache=null;
  if(searchWindow) searchWindow.refresh();
}

// FOLDERS
function folderCount(fid){ return groupCount(snips.filter(function(s){ return (s.folder||'')===fid; })); }

function findFolder(id){ for(var i=0;i<folders.length;i++){ if(folders[i].id===id) return folders[i]; } return null; }
function findPrompt(id){ for(var i=0;i<prompts.length;i++){ if(prompts[i].id===id) return prompts[i]; } return null; }

// ── FOLDER HIERARCHY ────────────────────────────────────────────────────────
// Folders nest (Property > Category > Sub) via parent_id. These mirror
// app/src/lib/folderTree.ts so the popup and the dashboard agree on ordering,
// depth and rolled-up counts. Every walk is depth-capped so a bad parent_id
// chain can never hang the UI.
var MAX_FOLDER_DEPTH = 3;

function folderParent(f){ return (f && f.parent_id) || ''; }

function folderChildren(pid){
  var out=[];
  for(var i=0;i<folders.length;i++){
    var f=folders[i];
    if(f.id!==pid && folderParent(f)===pid) out.push(f);
  }
  return out.sort(function(a,b){
    var d=(a.sort_order||0)-(b.sort_order||0);
    return d!==0 ? d : String(a.name||'').localeCompare(String(b.name||''));
  });
}

// Depth-first order: each folder immediately followed by its children.
// A folder whose parent is not in the list renders as a root — RLS can hand
// over a shared child without its parent, and it must still be reachable.
function folderTreeOrder(){
  var byId={}; for(var i=0;i<folders.length;i++) byId[folders[i].id]=1;
  var out=[], seen={};
  function byOrder(a,b){
    var d=(a.sort_order||0)-(b.sort_order||0);
    return d!==0 ? d : String(a.name||'').localeCompare(String(b.name||''));
  }
  function walk(list, depth){
    for(var j=0;j<list.length;j++){
      var f=list[j];
      if(seen[f.id] || depth>MAX_FOLDER_DEPTH) continue;
      seen[f.id]=1;
      out.push({ f:f, depth:depth });
      walk(folderChildren(f.id), depth+1);
    }
  }
  var roots=[];
  for(var k=0;k<folders.length;k++){
    var f=folders[k], p=folderParent(f);
    if(!p || p===f.id || !byId[p]) roots.push(f);
  }
  roots.sort(byOrder);
  walk(roots, 1);
  // Every member of a parent_id cycle has a parent that IS in the list, so none
  // of them lands in roots and the whole loop would vanish from the rail —
  // taking its snippets out of reach with nothing on screen to explain why.
  // Surface anything walk() never reached as a root of its own. Looped rather
  // than one extra walk: the depth cap can stop a long cycle part-way, leaving
  // more behind. Mirrors buildFolderTree() in app/src/lib/folderTree.ts.
  var rest=folders.slice().sort(byOrder);
  for(var m=0;m<rest.length;m++){ if(!seen[rest[m].id]) walk([rest[m]], 1); }
  return out;
}

function folderDescendants(fid){
  var out=[], queue=folderChildren(fid).slice(), seen={};
  while(queue.length){
    var f=queue.pop();
    if(!f || seen[f.id] || f.id===fid) continue;
    seen[f.id]=1; out.push(f.id);
    queue=queue.concat(folderChildren(f.id));
  }
  return out;
}

// The ids a folder filter should match: the folder plus everything under it.
function folderSubtree(fid){ return [fid].concat(folderDescendants(fid)); }

function inFolderSubtree(sfid, fid){
  if(fid==='ALL') return true;
  if((sfid||'')===fid) return true;
  var kids=folderDescendants(fid);
  for(var i=0;i<kids.length;i++) if(kids[i]===(sfid||'')) return true;
  return false;
}

// Rolled-up count: own snippets plus every descendant's, so the badge agrees
// with what selecting that folder lists.
function folderCountDeep(fid){
  var ids=folderSubtree(fid), inSet={};
  for(var i=0;i<ids.length;i++) inSet[ids[i]]=1;
  return groupCount(snips.filter(function(s){ return !!inSet[s.folder||'']; }));
}

function folderDepth(fid){
  var d=1, cur=findFolder(fid), guard=0, seen={};
  while(cur && folderParent(cur) && guard++<MAX_FOLDER_DEPTH+2){
    if(seen[cur.id]) break;
    seen[cur.id]=1;
    var p=findFolder(folderParent(cur));
    if(!p) break;
    d++; cur=p;
  }
  return d;
}

function folderSubtreeHeight(fid){
  var kids=folderChildren(fid), tallest=1;
  for(var i=0;i<kids.length;i++) tallest=Math.max(tallest, 1+folderSubtreeHeight(kids[i].id));
  return tallest;
}

// Can `fid` be reparented under `pid`? Mirrors the DB trigger so the UI can
// refuse an impossible move instead of waiting for a failed write.
function canNestFolder(fid, pid){
  if(!pid) return true;
  if(pid===fid) return false;
  var kids=folderDescendants(fid);
  for(var i=0;i<kids.length;i++) if(kids[i]===pid) return false;
  return folderDepth(pid)+folderSubtreeHeight(fid) <= MAX_FOLDER_DEPTH;
}

// Is there room for a brand-new (childless) folder under `pid`?
function canNestUnderFolder(pid){
  if(!pid) return true;
  return folderDepth(pid)+1 <= MAX_FOLDER_DEPTH;
}

// Hover text for a folder row/chip: full path, plus the description on a second
// line when it has one. Without this a description stays invisible until the
// folder is selected, so you cannot tell which folders carry one.
function folderTooltip(fid){
  var path = folderPathLabel(fid);
  var f = findFolder(fid);
  var d = f && f.description ? String(f.description).trim() : '';
  return d ? path + '\n' + d : path;
}

// "Villa Serena / Preventivi" — used wherever a nested folder has to read as
// one line (move menus).
function folderPathLabel(fid){
  var parts=[], cur=findFolder(fid), guard=0, seen={};
  while(cur && guard++<MAX_FOLDER_DEPTH+2){
    if(seen[cur.id]) break;
    seen[cur.id]=1;
    parts.unshift(cur.name||'');
    cur = folderParent(cur) ? findFolder(folderParent(cur)) : null;
  }
  return parts.join(' / ');
}

/* SVG icon map for folder icons — keyed by data-ico values */
var _FOLDER_SVGS = {
  folder: '<svg viewBox="0 0 24 24"><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/></svg>',
  clipboard: '<svg viewBox="0 0 24 24"><rect width="8" height="4" x="8" y="2" rx="1" ry="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/></svg>',
  home: '<svg viewBox="0 0 24 24"><path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"/><path d="M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>',
  message: '<svg viewBox="0 0 24 24"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>',
  cpu: '<svg viewBox="0 0 24 24"><rect width="16" height="16" x="4" y="4" rx="2"/><rect width="6" height="6" x="9" y="9" rx="1"/><path d="M15 2v2"/><path d="M15 20v2"/><path d="M2 15h2"/><path d="M2 9h2"/><path d="M20 15h2"/><path d="M20 9h2"/><path d="M9 2v2"/><path d="M9 20v2"/></svg>',
  star: '<svg viewBox="0 0 24 24"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>',
  key: '<svg viewBox="0 0 24 24"><path d="m15.5 7.5 2.3 2.3a1 1 0 0 0 1.4 0l2.1-2.1a1 1 0 0 0 0-1.4L19 4"/><path d="m21 2-9.6 9.6"/><circle cx="7.5" cy="15.5" r="5.5"/></svg>',
  dollar: '<svg viewBox="0 0 24 24"><line x1="12" x2="12" y1="2" y2="22"/><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/></svg>',
  'file-text': '<svg viewBox="0 0 24 24"><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/></svg>',
  globe: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/></svg>'
};
function _folderSvg(ico){ return _FOLDER_SVGS[ico] || _FOLDER_SVGS.folder; }

/* Corner glyph marking a nested folder chip */
var _NEST_SVG = '<svg viewBox="0 0 24 24"><path d="M4 4v10a4 4 0 0 0 4 4h12"/><polyline points="16 14 20 18 16 22"/></svg>';

function renderFolders(){
  var el=gi('folder-list'); if(!el) return;
  var allIco='<svg viewBox="0 0 24 24"><path d="M20 17a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3.9a2 2 0 0 1-1.69-.9l-.81-1.2a2 2 0 0 0-1.67-.9H8a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2Z"/><path d="M2 8v11a2 2 0 0 0 2 2h14"/></svg>';
  var h='<button class="chip'+(selFolder==='ALL'?' on':'')+'" data-fid="ALL" type="button">'
      +'<span class="chip-ic">'+allIco+'</span>All<span class="chip-c">'+groupCount(snips)+'</span></button>';
  // Depth-first so a subfolder always sits directly after its parent. The chip
  // row is horizontal, so nesting reads as a leading corner glyph rather than
  // an indent, and the full path lands in the tooltip.
  var ordered=folderTreeOrder();
  for(var i=0;i<ordered.length;i++){
    var f=ordered[i].f, depth=ordered[i].depth;
    h+='<button class="chip'+(selFolder===f.id?' on':'')+(depth>1?' sub':'')+'" data-fid="'+esc(f.id)+'"'
      +' title="'+esc(folderTooltip(f.id))+'" type="button">'
      +(depth>1?'<span class="chip-nest" aria-hidden="true">'+_NEST_SVG+'</span>':'')
      +'<span class="chip-ic">'+_folderSvg(f.ico||'folder')+'</span>'
      +esc(f.name)
      +'<span class="chip-c">'+folderCountDeep(f.id)+'</span>'
      +'</button>';
  }
  el.innerHTML=h;
  el.querySelectorAll('.chip').forEach(function(c){
    c.addEventListener('click',function(){
      selFolder=c.dataset.fid; expandedId=null; selIdx=-1;
      renderFolders();
      renderList();
      try{ c.scrollIntoView({inline:'center',block:'nearest'}); }catch(e){}
    });
  });
  updateChipNav();
}

// Show/hide the folder-chip scroll arrows based on how far the row is scrolled.
function updateChipNav(){
  var list=gi('folder-list'), L=gi('chip-nav-left'), R=gi('chip-nav-right');
  if(!list||!L||!R) return;
  var max=list.scrollWidth-list.clientWidth-1;
  L.classList.toggle('show', list.scrollLeft>2);
  R.classList.toggle('show', max>2 && list.scrollLeft<max);
}
// Wire the arrows once + let the mouse wheel scroll the chips horizontally
// (a plain wheel only scrolls vertically otherwise, leaving hidden chips
// unreachable with a mouse). Popup-only — guarded by #folder-list's presence.
(function initChipNav(){
  var list=gi('folder-list'); if(!list) return;
  var L=gi('chip-nav-left'), R=gi('chip-nav-right');
  if(L) L.addEventListener('click', function(){ list.scrollBy({left:-150, behavior:'smooth'}); });
  if(R) R.addEventListener('click', function(){ list.scrollBy({left:150, behavior:'smooth'}); });
  list.addEventListener('scroll', updateChipNav);
  list.addEventListener('wheel', function(e){
    if(Math.abs(e.deltaY) > Math.abs(e.deltaX)){ list.scrollLeft += e.deltaY; e.preventDefault(); }
  }, { passive:false });
})();

// SNIPPET LIST
function findSnip(id){ for(var i=0;i<snips.length;i++){ if(snips[i].id===id) return snips[i]; } return null; }

function shortWord(sc){ return String(sc||'').replace(/^[^a-zA-Z0-9]+/,''); }
// Escape a body for display, then wrap {field}/{=formula}/{if:\u2026} tokens so the
// template's dynamic parts read at a glance in the detail preview.
function highlightVars(body){
  return esc(body).replace(/\{[^{}]*\}/g, function(m){ return '<span class="var">'+m+'</span>'; });
}

// Ordered languages available for a snippet group (sibling rows + single-row
// bodies map), EN/ES/IT/FR first, then anything else findVariants surfaces.
function detailLangOrder(vars){
  var order=[]; LANGS.forEach(function(l){ if(vars[l]) order.push(l); });
  Object.keys(vars).forEach(function(l){ if(order.indexOf(l)<0) order.push(l); });
  return order;
}

function renderSkeleton(el){
  var h='';
  for(var i=0;i<6;i++){
    h+='<div class="sk-row"><div class="sk-main"><span class="sk" style="width:'+(46+i*4)+'%;height:13px"></span>'
      +'<span class="sk" style="width:'+(26+i*2)+'%;height:10px"></span></div>'
      +'<span class="sk" style="width:78px;height:22px;border-radius:9999px"></span></div>';
  }
  el.innerHTML=h;
}

// Resolve a language's body with the single-row bodies map taking priority over
// the raw row (whose `.body` is empty when content lives in `bodies`), then any
// sibling-row variant, then the primary row's own body. Mirrors the dashboard
// editor, which reads bodies[lang] first.
// The formatted layout (Bold, lists) of the body detailBody gives, or ''.
function detailLayout(s, lang, vars){
  var lm=(s.bodiesHtml && typeof s.bodiesHtml==='object') ? s.bodiesHtml[lang] : null;
  if(typeof lm==='string' && lm) return lm;
  if(vars[lang] && vars[lang].bodyHtml) return vars[lang].bodyHtml;
  return (lang===(s.lang||'EN')) ? (s.bodyHtml||'') : '';
}
function detailBody(s, lang, vars){
  var bm = (s.bodies && typeof s.bodies==='object') ? s.bodies[lang] : null;
  if(typeof bm==='string' && bm.trim()) return bm;
  if(vars[lang] && typeof vars[lang].body==='string' && vars[lang].body.trim()) return vars[lang].body;
  return (lang===(s.lang||'EN')) ? (s.body||'') : '';
}

// \u2500\u2500 FILL-AND-COPY (read-only resolve; never mutates the snippet) \u2500\u2500\u2500\u2500\u2500
// Field detection mirrors the dashboard Composer: {formtext/date/menu:}
// configs, then {{placeholders}}, then bare {fields}.
// The detail no longer decides what a field is. extension/shared/fill-form.js
// answers that for all four fill surfaces: which fields, what kind each is, the
// prose around it, its effective value, and the resolved preview. This surface
// gained time, datetime and number fields and today-defaulted dates by moving
// onto it, and stopped ignoring a stored field_cfg.
//
// Degrades to an empty form when the module is missing rather than throwing
// inside a popup that would then render nothing at all.
// What is typed in each ticked Other box of the open form.
function detailOthers(){
  var other = {};
  var current=document.querySelector('.d-fields[data-fid="'+expandedId+'"]');
  (current?current.querySelectorAll('[data-other]:checked'):[]).forEach(function(ctrl) {
    var box = ctrl.closest('.d-fields').querySelector('.d-othertxt[data-otherkey="' + ctrl.getAttribute('data-fkey') + '"]');
    other[ctrl.getAttribute('data-fkey')] = box ? box.value : '';
  });
  return other;
}
function detailForm(body, lang){
  var M=window.SBFillForm;
  if(!M||!body) return { fields:[], buttons:[], preview:body||'', errors:[], sections:[], layout:'flat', steps:[] };
  var other=detailOthers();
  var open=findSnip(expandedId);
  var layout=open ? detailLayout(open, lang, findVariants(open)) : '';
  // A snippet inside it ({import: ::sig}) is put in place first, from this
  // library, so its fields join the form (shared/fill-form.js inlineSnippet).
  if(M.inlineSnippet){
    var inl=M.inlineSnippet(body, layout||null, snips, { lang: lang||'', self: open && open.shortcut ? [open.shortcut] : [] });
    body=inl.body; layout=inl.html||'';
  }
  try{ return M.fillForm(body, detailFieldVals, { lang: lang||'', fieldFmt: detailFieldFmts, linked: detailLinked, other: other, formatted: layout||null, seasonOff: detailSeasonOff }); }
  catch(e){ return { fields:[], buttons:[], preview:body, errors:[], sections:[], layout:'flat', steps:[] }; }
}
// Effective values for a body: what the operator entered, else each field's
// default. Read off the view model so this surface can never disagree with the
// preview it is showing.
function detailVals(vm){
  var vals={};
  for(var i=0;i<vm.fields.length;i++) vals[vm.fields[i].key]=vm.fields[i].value;
  return vals;
}
// Resolve a body through the SAME path as the in-page ::trigger expansion.
function resolveFilled(body, lang){
  return detailForm(body, lang).preview;
}
// Language of the body currently shown in the detail — the active pill when the
// snippet has variants, otherwise the snippet's own.
function detailActiveLang(s){
  var vars=findVariants(s);
  return (detailLang && vars[detailLang]) ? detailLang : (s.lang||'EN');
}
function detailActiveBody(s){
  return detailBody(s, detailActiveLang(s), findVariants(s));
}
// The form of the open row: a snippet's, in the language on show, or the blanks
// of a prompt (shared/fill-form.js, promptForm). Null when the row is gone.
function openDetailForm(id){
  var s=findSnip(id);
  if(s) return detailForm(detailActiveBody(s), detailActiveLang(s));
  var p=findPrompt(id);
  return p ? window.SBFillForm.promptForm(p.content, detailFieldVals, { fieldFmt:detailFieldFmts, other:detailOthers() }) : null;
}
// Live-update the open detail's preview from the current field inputs.
function updateDetailPreview(id){
  var vm=openDetailForm(id); if(!vm) return;
  // A prompt's Brain is read when it is copied, so here it shows by name.
  if(!findSnip(id)) vm.preview=SBMemoryPack.labelBrainTokens(vm.preview);
  var wrap=document.querySelector('.detail[data-detail="'+id+'"]');
  var pv=wrap?wrap.querySelector('.d-body'):null;
  if(wrap) window.SBFillFormUI.refresh(wrap.querySelector('.d-fields'), vm);
  if(pv){
    window.SBFillFormUI.showPreview(pv, vm);
    window.SBFillFormUI.nextPreview(pv, detailNext&&detailNext.id===id?detailNext.offer.picked():[]);
    if(vm.preview.trim()||vm.formatted) pv.classList.remove('plain'); else pv.classList.add('plain');
  }
  if(wrap) window.SBFillFormUI.pictureNote(wrap.querySelector('.ff-picnote'), vm, 'copy');
  // "Christmas wishes included" and Leave out, for a snippet with the
  // seasonal line while an occasion is in season.
  if(wrap) window.SBFillFormUI.seasonNote(wrap.querySelector('.d-season'), vm, function(off){
    detailSeasonOff=off;
    updateDetailPreview(id);
  });
}
// ── OFTEN SENT NEXT ────────────────────────────────────────────────
// "Add Firma after it" listed under the open snippet's preview, which shows
// what each ticked one adds: the snippets usually sent right after it, the
// offer the page's fill window shows. What
// comes next is background.js's sb_next, read from the use history; which ones
// to offer, and their words, come from fill-form-ui.js. Copy puts the ticked
// ones after the text in the order they were ticked, a blank line before
// each, and counts a use of each.
var nextMap={}, nextHidden={}, detailNext=null;
try{
  chrome.storage.local.get(['sb_next','sb_next_hidden'], function(d){
    nextMap=d&&d.sb_next&&d.sb_next.map?d.sb_next.map:{};
    nextHidden=(d&&d.sb_next_hidden)||{};
  });
  chrome.storage.onChanged.addListener(function(changes, area){
    if(area!=='local') return;
    if(changes.sb_next) nextMap=changes.sb_next.newValue&&changes.sb_next.newValue.map?changes.sb_next.newValue.map:{};
    if(changes.sb_next_hidden) nextHidden=changes.sb_next_hidden.newValue||{};
  });
}catch(e){ console.error('[Fibonax] could not read what usually comes next:', e); }

function mountDetailNext(wrap){
  detailNext=null;
  var ui=window.SBFillFormUI;
  var s=findSnip(wrap.getAttribute('data-detail'));
  var acts=wrap.querySelector('.d-acts');
  if(!s||!ui||!acts) return;
  var list=ui.nextsFor(nextMap, s.id, snips, nextHidden);
  var hidden=ui.hiddenNextsFor(nextMap, s.id, snips, nextHidden);
  if(!list.length&&!hidden.length) return;
  // The cross asks first; a pair hidden with Stop stays as "Firma hidden"
  // with Bring back, which takes it out of sb_next_hidden again.
  function keep(h){
    nextHidden=h;
    try{ chrome.storage.local.set({ sb_next_hidden: nextHidden }); }
    catch(e){ console.error('[Fibonax] could not remember the hidden suggestion:', e); }
  }
  var offer=ui.nextOffer(document, list, function(next){
    keep(ui.hideNext(nextHidden, s.id, next.id));
  }, function(picked){
    ui.nextPreview(wrap.querySelector('.d-body'), picked);
  }, { list:true, hidden:hidden, onShow:function(next){ keep(ui.showNext(nextHidden, s.id, next.id)); } });
  // Right under the preview and its picture line, above the note and buttons.
  wrap.insertBefore(offer.el, wrap.querySelector('.d-note')||acts);
  detailNext={ id:s.id, offer:offer };
}

// ── FREE USES AND FIBOTOKENS ───────────────────────────────────────
// A copy out of the popup is a use. Asked before the copy from the count the
// worker keeps (background.js, sbTokens); counted by the worker once the copy
// is made. shared/token-use.js holds the rules and the words.
var tokenState = null;
chrome.storage.local.get(SBTokenUse.STORAGE_KEY, function(d){
  tokenState = SBTokenUse.read(d && d[SBTokenUse.STORAGE_KEY]);
});
chrome.storage.onChanged.addListener(function(changes, area){
  if(area==='local' && changes[SBTokenUse.STORAGE_KEY]) tokenState=SBTokenUse.read(changes[SBTokenUse.STORAGE_KEY].newValue);
});
function refreshTokenState(){
  return new Promise(function(resolve, reject){
    chrome.runtime.sendMessage({ type:'token_refresh' }, function(res){
      if(chrome.runtime.lastError || !res || !res.ok){ reject(new Error('unavailable')); return; }
      if(res.state) tokenState=SBTokenUse.read(res.state);
      resolve(res.state ? tokenState : null);
    });
  });
}
// One entry in `kinds` per use; go() makes the copy.
function ifUsesAllowed(kinds, go){
  if(!tokenState){ go(); return; }
  SBTokenUse.guard({
    kinds: kinds,
    state: function(){ return tokenState; },
    refresh: refreshTokenState,
    online: function(){ return navigator.onLine!==false; },
    go: go,
    stop: function(notice){
      function openBilling(){ chrome.tabs.create({ url: SBTokenUse.BILLING_URL }); }
      window.SBFillFormUI.usesDialog({ notice: notice, onBuy: openBilling, onPro: openBilling });
    }
  });
}
function snippetUses(next){ return ['snippet'].concat(next.map(function(){ return 'snippet'; })); }

// The text (and its formatted copy) with the ticked snippets after it, in the
// order they were ticked. `next` lists them; empty when none is ticked.
function withDetailNext(s, text, html){
  var list=detailNext&&detailNext.id===s.id?detailNext.offer.picked():[];
  if(!list.length) return { text:text, html:html||null, next:[] };
  var add=window.SBFillFormUI.nextAddition(list, !!html);
  return { text:text+add.text, html:html?html+add.html:null, next:list };
}

function copyFilled(id){
  var s=findSnip(id); if(!s) return;
  var body=detailActiveBody(s);
  var vm=detailForm(body, detailActiveLang(s));
  var form=document.querySelector('.d-fields[data-fid="'+id+'"]');
  if(!window.SBFillFormUI.validate(form,vm)) return;
  var out=vm.preview;
  checkThenCopy(s, out, vm, form, function(){
    var all=withDetailNext(s, out, vm.formatted);
    ifUsesAllowed(snippetUses(all.next), function(){
      copyWithPictures(all.text, all.html);
      logSnippetCopy(s, vm.fields.length);
      all.next.forEach(function(n){ logSnippetCopy(n, 0); });
      showToast(all.next.length?'Copied with '+window.SBFillFormUI.nextNames(all.next):'Copied filled text');
    });
  });
}
// The text, and with a text that has pictures its formatted copy too: an email
// takes the pictures, a chat or a plain box the text alone.
function copyWithPictures(text, html){
  if(!html||typeof ClipboardItem!=='function'||!navigator.clipboard.write){
    try{ navigator.clipboard.writeText(text||''); }catch(e){}
    return;
  }
  navigator.clipboard.write([new ClipboardItem({
    'text/plain': new Blob([text||''], { type:'text/plain' }),
    'text/html': new Blob([html], { type:'text/html' })
  })]).catch(function(e){
    console.error('copyWithPictures: the formatted copy was refused, copying the text', e);
    navigator.clipboard.writeText(text||'').catch(function(e2){ console.error('copyWithPictures:', e2); });
  });
}
// Enter inside an open detail copies the primary action (filled when the body
// is dynamic, otherwise the raw body).
function copyDetailPrimary(id){
  var s=findSnip(id); if(!s) return;
  var body=detailActiveBody(s);
  if(resolveFilled(body, detailActiveLang(s))!==body) copyFilled(id); else copyFinishedBody(id);
}

// ── BEFORE IT GOES OUT ──────────────────────────────────────────────
// The same check, and the same window, as the page: SBFillForm.unfinished()
// decides, SBFillFormUI.unfinishedDialog() shows it. "Copy raw" copies the
// template on purpose, braces and all, so it is the one copy not checked.
function checkThenCopy(s, text, vm, form, copy){
  var M=window.SBFillForm, UI=window.SBFillFormUI;
  var fields=vm?vm.fields:[];
  var items=(M&&M.unfinished&&M.checksUnfinished(s))?M.unfinished(text, fields):[];
  if(!items.length||!UI||!UI.unfinishedDialog){ copy(); return; }
  var canFix=!!form&&items.some(function(it){ return !!it.key; });
  UI.unfinishedDialog({
    items: items,
    fields: fields,
    primary: canFix?'fix':'edit',
    anyway: 'copy-anyway',
    mute: !!s.id,
    onPrimary: function(){
      if(canFix) UI.flag(form, vm, items);
      else inaOpenInDashboard(s.id);
    },
    // The copy goes first, while the click still counts as the person's:
    // a clipboard write that waits for the network can be refused. The
    // switch is saved after, and its toast follows.
    onAnyway: function(muted, done){
      if(!muted){ copy(); return; }
      done();
      copy();
      muteUnfinished(s, showToast);
    },
    onClose: function(){}
  });
}

// "Don't warn me about this snippet again": saved by the worker, which also
// writes the expansion cache, so the page stops warning at once too.
function muteUnfinished(s, done){
  var M=window.SBFillForm;
  try{
    chrome.runtime.sendMessage({ type:'snippet_check_unfinished', id:s.id, on:false }, function(res){
      var ok=!chrome.runtime.lastError && !!(res&&res.ok);
      if(chrome.runtime.lastError) console.error('muteUnfinished:', chrome.runtime.lastError.message);
      if(ok) s.check_unfinished=false;
      done(M.unfinishedText(ok?'muted':'mute-failed'));
    });
  }catch(e){
    console.error('muteUnfinished:', e);
    done(M.unfinishedText('mute-failed'));
  }
}

// ── ADJUST PANEL ────────────────────────────────────────────────────
// The Date/Time builder's three decisions — which format, which day, what time
// on it — offered again while the form is open. What each control MEANS is
// decided in extension/shared/fill-form.js; this only draws it, in the same
// words and the same order as the builder in the dashboard rail.
//
// Collapsed behind one link: nearly every fill wants the day the field already
// opens on. The popup styles .d-adjbox in popup.html.
function detailAdjustHtml(f){
  var a=f.adjust;
  if(!a) return '';
  var k=esc(f.key), rows='';

  function optList(items, sel){
    return items.map(function(o){
      var v=(o.value===undefined)?o:o.value;
      var text=(o.label===undefined)?o:o.label;
      if(o.sample!==undefined) text+=' · '+o.sample;
      return '<option value="'+esc(v)+'"'+(v===sel?' selected':'')+'>'+esc(text)+'</option>';
    }).join('');
  }

  if(a.formats.length){
    rows+='<div class="d-adjrow"><span class="d-adjlbl">Format</span>'
      +'<select class="d-fmt" data-adjkey="'+k+'">'+optList(a.formats,f.format)+'</select></div>';
  }
  if(a.modes.length){
    rows+='<div class="d-adjrow"><span class="d-adjlbl">Day</span>'
      +'<select class="d-daymode" data-adjkey="'+k+'">'+optList(a.modes,'none')+'</select>'
      +'<span class="d-dayfixed" hidden>'
        +'<input type="number" class="d-dayn" data-adjkey="'+k+'" min="1" step="1" value="1">'
        +'<select class="d-dayu" data-adjkey="'+k+'">'+optList(a.units,'D')+'</select>'
        +'<label class="d-adjchk"><input type="checkbox" class="d-dayback" data-adjkey="'+k+'">backwards</label>'
      +'</span>'
      +'<select class="d-daynamed" data-adjkey="'+k+'" hidden>'+optList(a.days,'')+'</select></div>';
  }
  if(a.hours.length){
    rows+='<div class="d-adjrow"><span class="d-adjlbl">Clock</span>'
      +'<select class="d-hh" data-adjkey="'+k+'">'+optList(a.hours,a.hour)+'</select>'
      +'<span class="d-adjsep">:</span>'
      +'<select class="d-mm" data-adjkey="'+k+'">'+optList(a.minutes,a.minute)+'</select></div>';
  }
  if(!rows) return '';
  return '<button class="d-adj" type="button" data-adj="'+k+'" aria-expanded="false">Options ▾</button>'
    +'<div class="d-adjbox" data-adjbox="'+k+'" hidden>'+rows+'</div>';
}

// Binds one rendered detail's Adjust panels. Called from the popup's own
// binding pass, the same way runDetailButton is.
//
// A day or a clock choice writes a value into the picker that the operator
// could have set by hand, so it lands in detailFieldVals and everything
// downstream reads it as an ordinary answer. Only the format is held apart,
// because it changes how the value prints rather than what the value is.
function bindDetailAdjust(el){
  var M=window.SBFillForm;
  el.querySelectorAll('.d-fields .d-adj').forEach(function(btn){
    btn.addEventListener('click',function(e){
      e.stopPropagation();
      var box=btn.parentNode.querySelector('.d-adjbox[data-adjbox="'+btn.dataset.adj+'"]');
      if(!box) return;
      box.hidden=!box.hidden;
      btn.setAttribute('aria-expanded', box.hidden?'false':'true');
    });
  });

  el.querySelectorAll('.d-fields .d-adjbox').forEach(function(box){
    var frow=box.closest('.d-frow');
    var fields=box.closest('.d-fields');
    var did=fields?fields.getAttribute('data-fid'):null;
    var key=box.getAttribute('data-adjbox');
    var inp=frow?frow.querySelector('[data-fkey="'+key+'"]'):null;
    var type=inp?({date:'date',time:'time','datetime-local':'datetime'}[inp.type]||'text'):'text';

    function write(val){
      if(!inp||!val) return;
      inp.value=val;
      detailFieldVals[key]=val;
      if(did) updateDetailPreview(did);
    }
    function applyDay(){
      var mode=box.querySelector('.d-daymode');
      var fixed=box.querySelector('.d-dayfixed');
      var named=box.querySelector('.d-daynamed');
      if(!mode||!M||!M.dayValue) return;
      // Only one of the two shapes is ever an answer, so the other is off screen.
      if(fixed) fixed.hidden=mode.value!=='fixed';
      if(named) named.hidden=mode.value!=='named';
      write(M.dayValue(type,{
        mode:mode.value,
        amount:fixed?box.querySelector('.d-dayn').value:'',
        unit:fixed?box.querySelector('.d-dayu').value:'D',
        back:fixed?box.querySelector('.d-dayback').checked:false,
        named:named?named.value:''
      }, inp?inp.value:''));
    }
    function applyClock(){
      var hh=box.querySelector('.d-hh'), mm=box.querySelector('.d-mm');
      if(!hh||!mm||!M||!M.clockValue) return;
      write(M.clockValue(type,hh.value,mm.value,inp?inp.value:''));
    }

    box.querySelectorAll('select,input').forEach(function(ctrl){
      var cls=ctrl.className;
      var run=cls==='d-fmt'
        ? function(){ detailFieldFmts[key]=ctrl.value; if(did) updateDetailPreview(did); }
        : ((cls==='d-hh'||cls==='d-mm') ? applyClock : applyDay);
      ctrl.addEventListener('change',run);
      // The offset amount is typed, so it answers while it is being typed.
      if(cls==='d-dayn') ctrl.addEventListener('input',run);
    });
  });
}

// The note on when to use a snippet: this row's, else the first language
// variant that has one. '' when there is none.
function usageNote(s, variants){
  if(s && s.usage_description) return s.usage_description;
  var keys=Object.keys(variants||{});
  for(var i=0;i<keys.length;i++){ var v=variants[keys[i]]; if(v && v.usage_description) return v.usage_description; }
  return '';
}

// The boxes of a fill form, for a snippet or a prompt: what each one is comes from
// shared/fill-form.js, and this draws it.
function detailFieldsHtml(vm, id){
  var form='<div class="d-fields" data-fid="'+esc(id)+'">';
  vm.fields.forEach(function(f){
    var k=f.key, label=k.replace(/_/g,' '), hint=f.hint||label, val=(f.value!=null?f.value:''), inp;
    if(f.type==='dd'){
      var wide=f.cols?' style="width:'+f.cols+'ch;max-width:100%"':'';
      // Every option is on screen, for both kinds of menu. A <select> hid
      // the choices behind a control most people did not read as a menu.
      // Checkboxes for a multiple menu, radios for a single one; both are
      // block-level, so the prose around the token goes above and below.
      var oType=f.multiple?'checkbox':'radio';
      // Radios need a group name or two menus in one form share a group.
      var oName=f.multiple?'':' name="d-'+esc(k)+'"';
      inp='<div class="d-multi"'+wide+'>'+f.options.map(function(o){
        return '<label class="d-opt"><input type="'+oType+'"'+oName+' data-fkey="'+esc(k)+'" value="'+esc(o)+'"'+(f.picks.indexOf(o)>=0?' checked':'')+'><span>'+esc(o)+'</span></label>';
      }).join('')+detailOtherHtml(f, oType, oName)+'</div>';
    } else if(f.long){
      // A long text: several lines. Enter starts a new line in it.
      inp='<textarea rows="3" data-fkey="'+esc(k)+'" placeholder="'+esc(hint)+'">'+esc(val)+'</textarea>';
    } else {
      // A number is a text box with the number keypad. type="number" lets
      // the browser drop a comma or a second dot as it is typed ("1,5"
      // became 15), so the engine never saw what was written.
      var itype=(f.type==='date'||f.type==='time')?f.type
               :(f.type==='datetime'?'datetime-local':'text');
      var keypad=f.type==='number'?' inputmode="decimal"':'';
      var ordAttr='';
      /* A closing date may not open before its opening one. The value comes
         from the shared fill-form module; only the markup is local. */
      if(f.notBefore) ordAttr+=' data-after="'+esc(f.notBefore)+'"';
      if(f.min) ordAttr+=' min="'+esc(f.min)+'"';
      inp='<input type="'+itype+'"'+keypad+' data-fkey="'+esc(k)+'"'+ordAttr+' placeholder="'+esc(hint)+'" value="'+esc(val)+'">';
    }
    // Reads like the snippet — "Rate Plan: [ Refundable ] per night". The
    // key label survives only for a field with no prose around it, which
    // is otherwise noise: an unnamed menu's key is a hash.
    var pre=f.before?'<span class="d-ctx">'+esc(f.before)+'</span>':'';
    var post=f.after?'<span class="d-ctx">'+esc(f.after)+'</span>':'';
    // A caption the author gave the box wins; otherwise only a box with no
    // prose around it falls back to its key.
    var lbl=f.label?'<label>'+esc(f.label)+'</label>':((pre||post)?'':'<label>'+esc(label)+'</label>');
    // What the last link read found for this field; absent from every
    // field the author never pointed at a page.
    var mark=f.link?detailLinkMarkHtml(k, f.fromLink):'';
    form+='<div class="d-frow">'+lbl+(f.block
      ? (pre?'<div class="d-ctxline">'+pre+'</div>':'')+inp+
        (post?'<div class="d-ctxline">'+post+'</div>':'')
      : '<div class="d-row">'+pre+inp+post+'</div>')+mark+detailAdjustHtml(f)+'</div>';
  });
  // {button} controls — they set field values, they never print.
  var dBtns=vm.buttons;
  if(dBtns.length){
    form+='<div class="d-btnrow">'+dBtns.map(function(b){
      return '<button class="d-actbtn" type="button" data-btn="'+esc(b.id)+'">'+esc(b.label)+'</button>';
    }).join('')+'</div><div class="d-btnerr" hidden></div>';
  }
  form+='</div>';
  return form;
}

function renderDetailHtml(s){
  var vars=findVariants(s);
  var order=detailLangOrder(vars);
  if(!order.length) order=[s.lang||'EN'];
  var active=(detailLang && vars[detailLang]) ? detailLang : (vars[s.lang] ? s.lang : order[0]);
  detailLang=active;
  var body=detailBody(s, active, vars);
  var pills=order.map(function(l){
    return '<button class="d-lp '+esc(l)+(l===active?' on':'')+'" type="button" data-dlang="'+esc(l)+'" data-did="'+esc(s.id)+'">'+esc(l)+'</button>';
  }).join('');

  var editBtn='<button class="d-edit" type="button" data-editdash="1">Edit in dashboard<svg viewBox="0 0 24 24"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg></button>';
  var scBtn='<button class="d-btn ghost" type="button" data-copysc="'+esc(s.id)+'">Copy shortcut</button>';
  var copyIco='<svg viewBox="0 0 24 24"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';

  var vm=detailForm(body, active);
  var hasFields=vm.fields.length>0;
  var resolved=vm.preview;
  // A formatted text is shown and copied as it looks, even with nothing to fill.
  var isDynamic=hasFields || (resolved!==body) || !!vm.formatted;

  var note=usageNote(s, vars);
  var h='<div class="detail" data-detail="'+esc(s.id)+'">'
    +(s.review_status==='deprecated'?'<div class="d-warn" role="alert">'+esc(REVIEW_DEPRECATED_NOTE)+'</div>':'')
    +(note?'<div class="d-usage"><b>When to use it:</b> '+esc(note)+'</div>':'')
    +(order.length>1?'<div class="d-langs">'+pills+'</div>':'');

  if(isDynamic){
    if(hasFields){
      var form=detailFieldsHtml(vm, s.id);
      // The Link box sits above the fields it fills, outside their scroll, so
      // it stays in view however long the form is.
      h+=(vm.linkable?detailLinkHtml(s.id):'')+form;
    }
    var pvCls='d-body'+(resolved.trim()?'':' plain');
    var note=hasFields
      ? 'Fill the fields, then <b>Copy filled</b> \u2014 same result as expanding <b>'+esc(trig)+esc(shortWord(s.shortcut))+'</b> in a page.'
      : '<b>Copy filled</b> resolves dates &amp; formulas \u2014 same result as expanding <b>'+esc(trig)+esc(shortWord(s.shortcut))+'</b> in a page.';
    h+='<div class="'+pvCls+'">'+esc(resolved)+'</div>'
      // Where the pictures go when the copy is pasted; only with pictures.
      +(vm.formatted?'<p class="ff-picnote" role="status" hidden></p>':'')
      // The seasonal line's row, drawn once the detail is on screen.
      +(vm.season?'<div class="d-season" hidden></div>':'')
      +'<div class="d-note">'+note+'</div>'
      +'<div class="d-acts">'
        +'<button class="d-btn pri" type="button" data-copyfilled="'+esc(s.id)+'">'+copyIco+'Copy filled</button>'
        +'<button class="d-btn ghost" type="button" data-copybody="'+esc(s.id)+'">Copy raw</button>'
        +scBtn+editBtn
      +'</div>';
  } else {
    var bodyHtml = body.trim() ? highlightVars(body) : 'This language has no body yet.';
    var bodyCls  = body.trim() ? 'd-body' : 'd-body plain';
    h+='<div class="'+bodyCls+'">'+bodyHtml+'</div>'
      +'<div class="d-acts">'
        +'<button class="d-btn pri" type="button" data-copyfinished="'+esc(s.id)+'">'+copyIco+'Copy body</button>'
        +scBtn+editBtn
      +'</div>';
  }
  if(s.team){
    var lu=teamLastUseLineFor(s);
    h+='<div class="d-lastuse" data-lu="'+esc(s.id)+'"'+(lu?'':' hidden')+'>'+esc(lu)+'</div>';
  }
  return h+'</div>';
}

// ── STATUS BADGES (STATUS-ICONS-001) ────────────────────────────────
// Mirrors app/src/lib/statusSignals.ts — same thresholds, same verdicts, so a
// snippet reads identically in the popup and the dashboard. Change both.
var TOP_MIN_USES=5, TOP_USAGE_SHARE=0.25;

// Lucide Trophy / Wrench — the same two glyphs the dashboard renders.
var STAT_SVG={
  top:'<svg viewBox="0 0 24 24"><path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/></svg>',
  broken:'<svg viewBox="0 0 24 24"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>'
};

// Expansions per snippet group, keyed by the shared core's group key.
//
// Summed over DISTINCT rows: a translated snippet is several rows and each is
// expanded under its own id, so counting one row splits the total (`time` is
// four variants). Always built from an index over the FULL library, never the
// filtered view, so searching or switching folders can't change which snippets
// earn a trophy — and so a variant hidden by the current folder filter still
// counts toward its group.
function groupExpansions(idx){
  var totals={};
  idx.groups.forEach(function(g){
    var sum=0;
    g.rows.forEach(function(s){ sum+=(s.expansions||0); });
    totals[g.key]=sum;
  });
  return totals;
}

function maxGroupExpansions(totals){
  var max=0, k;
  for(k in totals){ if(totals[k]>max) max=totals[k]; }
  return max;
}

function isTopByUsage(uses,max){
  return uses>=TOP_MIN_USES && uses>=max*TOP_USAGE_SHARE;
}

// First malformed body across every language a snippet carries. The engine is
// read at call time, so a load-order change cannot leave it captured undefined.
function snipIssue(s,variants){
  var eng=(typeof SBFormulaEngine!=='undefined')?SBFormulaEngine:null;
  if(!eng||!eng.validateTemplate) return null;
  var bodies=[], k;
  if(s.body) bodies.push(s.body);
  for(k in variants){ if(variants[k]&&variants[k].body) bodies.push(variants[k].body); }
  for(var i=0;i<bodies.length;i++){
    var r=eng.validateTemplate(bodies[i]);
    if(!r.ok) return r;
  }
  return null;
}

// Review status (AI-KNOWLEDGE P2). Same words as the dashboard and the phone;
// scripts/check-review-status.js keeps the list in step. Approved draws nothing,
// and archived rows never reach the popup.
var REVIEW_STATUSES=[
  {value:'draft',label:'Draft'},
  {value:'ai_generated',label:'AI generated'},
  {value:'under_review',label:'Under review'},
  {value:'approved',label:'Approved'},
  {value:'deprecated',label:'Deprecated'},
  {value:'archived',label:'Archived'}
];
var REVIEW_DEPRECATED_NOTE='This snippet is deprecated. Check it is still right before you send it.';
function reviewChipHtml(status){
  if(!status||status==='approved') return '';
  var label=status;
  for(var i=0;i<REVIEW_STATUSES.length;i++){ if(REVIEW_STATUSES[i].value===status) label=REVIEW_STATUSES[i].label; }
  return '<span class="sb-rev '+esc(status)+'">'+esc(label)+'</span>';
}

function statBadgeHtml(kind,title){
  return '<span class="sb-stat '+kind+'" role="img" title="'+esc(title)+'" aria-label="'+esc(title)+'">'+STAT_SVG[kind]+'</span>';
}

// ── ROW: WHAT IT SAYS, WHAT KIND IT IS, ONE CLICK TO USE IT ────────
// Snippets, prompts and Brains share the row's labelled button; only what
// each one copies differs.
var ROW_ICON={
  copy:'<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
  ready:'<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="m8.5 12.5 2.5 2.5 4.5-5"/></svg>',
  fill:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>',
  info:'<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>'
};
// The usage description beside a name, on snippet and prompt rows alike: its
// first words only, then an "i" whose tooltip holds the whole note. A note short
// enough to show whole has no "i".
var NOTE_WORDS=4, NOTE_CHARS=28;
function noteExcerpt(note){
  var text=String(note||'').trim().replace(/\s+/g,' ');
  var cut=text.split(' ').slice(0,NOTE_WORDS).join(' ');
  if(cut.length>NOTE_CHARS){
    var chars=Array.from(cut.slice(0,NOTE_CHARS+1));
    cut=chars.slice(0,-1).join('');
    // Back to the last whole word, unless the first word alone is too long.
    var space=cut.lastIndexOf(' ');
    if(space>0 && chars[chars.length-1]!==' ') cut=cut.slice(0,space);
  }
  return cut===text ? text : cut.replace(/[\s.,;:!?\-\u2013\u2014]+$/,'')+'\u2026';
}
function noteHtml(note){
  var full=String(note||'').trim();
  if(!full) return '';
  var short=noteExcerpt(full);
  // A long name can still squeeze a short note, so that one keeps a tooltip.
  if(short===full) return '<span class="r-note"><span class="r-note-txt" title="'+esc(full)+'">'+esc(full)+'</span></span>';
  return '<span class="r-note"><span class="r-note-txt">'+esc(short)+'</span>'
    +'<button class="r-info" type="button" title="'+esc(full)+'" aria-label="When to use it: '+esc(full)+'">'+ROW_ICON.info+'</button></span>';
}
// The "i" only shows its tooltip: a click on it never opens or copies the row.
function wireNotes(el){
  el.querySelectorAll('.r-info').forEach(function(btn){
    btn.addEventListener('click',function(e){ e.stopPropagation(); });
  });
}
// The snippet's own language, read through the shared fill form with nothing
// typed yet: whether it has text, and how many boxes it asks for. Kept per
// body, so a list redrawn on every click does not read every snippet again.
var rowSummaryCache={};
function rowSummary(s){
  var lang=s.lang||'EN';
  var body=detailBody(s, lang, findVariants(s));
  var key=lang+'\u0000'+body;
  var hit=rowSummaryCache[s.id];
  if(hit && hit.key===key) return hit;
  var M=window.SBFillForm, vm=null;
  try{ vm=(M&&body.trim())?M.fillForm(body, {}, { lang:lang }):null; }
  catch(e){ console.error('[Fibonax] rowSummary: could not read the snippet', s.id, e); }
  hit={ key:key, fields:vm?vm.fields.length:0, empty:!body.trim() };
  rowSummaryCache[s.id]=hit;
  return hit;
}

// The row's button. A snippet with boxes opens its form, the first box ready
// to type in; one without is copied finished, the way Copy body copies it.
function useFromRow(id){
  var s=findSnip(id); if(!s) return;
  if(rowSummary(s).fields){
    if(expandedId!==id) toggleDetail(id);
    var first=document.querySelector('.d-fields[data-fid="'+id+'"] [data-fkey]');
    if(first) first.focus();
    return;
  }
  var vars=findVariants(s), lang=s.lang||'EN';
  var body=detailBody(s, lang, vars);
  var M=window.SBFillForm, vm=null;
  try{ vm=M?M.fillForm(body, {}, { lang:lang, formatted:detailLayout(s, lang, vars)||null }):null; }
  catch(e){ console.error('[Fibonax] useFromRow: could not read the snippet', id, e); }
  var text=vm?vm.preview:body;
  checkThenCopy(s, text, vm, null, function(){
    ifUsesAllowed(['snippet'], function(){
      copyWithPictures(text, vm?vm.formatted:null);
      logSnippetCopy(s, 0);
      flashChip(id);
      showToast(Object.keys(vars).length>1?'Copied ('+lang+')':'Copied');
    });
  });
}

function renderList(){
  var el=gi('list'); if(!el) return;
  selIdx=-1;
  // Cold start: show skeleton rows instead of a false "empty" until the
  // authoritative load resolves (or the local cache hydrates `snips`).
  if(!loaded && !snips.length){ el.setAttribute('aria-busy','true'); renderSkeleton(el); return; }
  el.setAttribute('aria-busy','false');

  // Selecting a parent folder lists its whole subtree, matching its badge.
  var filtered=snips.filter(function(s){ return inFolderSubtree(s.folder, selFolder); });

  if(!filtered.length){
    el.innerHTML='<div class="empty">No snippets yet.<br><small>Create snippets in the dashboard.</small>'+libraryLinkHtml('snippets')+'</div>';
    wireLibraryLink(el);
    return;
  }

  // Pinned snippets come first.
  filtered.sort(function(a,b){ return (b.pinned?1:0)-(a.pinned?1:0); });
  var groups=groupSnips(filtered);
  var libIdx=SBSnippetStats.index(snips);
  var libTotals=groupExpansions(libIdx);
  var libMax=maxGroupExpansions(libTotals);
  var h='';
  groups.forEach(function(g){
    var s=g.master;
    var variants=findVariants(s);
    var langs=detailLangOrder(variants);
    if(!langs.length) langs=[s.lang||'EN'];
    var langHtml=langs.map(function(l){ return '<span class="lb '+esc(l)+'">'+esc(l)+'</span>'; }).join('');
    var groupUses=libTotals[libIdx.keyOf[s.id]]||0;
    // Uses in a page and copies from here, in everyday words. Number-first so
    // the counts stay scannable down the list.
    var n=Number(groupUses)||0;
    var usesHtml=n===1 ? 'Used once'
      : (n ? 'Used <span class="i-usen">'+n.toLocaleString()+'</span> times' : 'Not used yet');
    var sum=rowSummary(s);
    var fillN=sum.fields;
    // Which kind it is, in words and with an icon, never colour alone.
    // A snippet with no text yet is neither, and has nothing to copy.
    var kindHtml=sum.empty ? ''
      : (fillN
        ? '<span class="i-kind fill">'+ROW_ICON.fill+(fillN===1?'1 thing to fill in':fillN+' things to fill in')+'</span>'
        : '<span class="i-kind ready">'+ROW_ICON.ready+'Ready to copy</span>');
    var actHtml=sum.empty ? ''
      : '<button class="i-act" type="button" data-rowact="'+esc(s.id)+'" aria-label="'+(fillN?'Fill in ':'Copy ')+esc(base)+'">'
        +(fillN?'Fill in':ROW_ICON.copy+'Copy')+'</button>';
    // A fault in any language breaks the snippet, including one this row is
    // not showing \u2014 exactly the case a user cannot spot on their own.
    var issue=snipIssue(s,variants);
    // The wrench sits by the name it warns about, the trophy by the count that
    // earned it. A fault outranks the trophy, so only one ever shows.
    var faultHtml=issue ? statBadgeHtml('broken','Broken template \u2014 '+issue.message) : '';
    var topHtml=!issue && isTopByUsage(groupUses,libMax)
      ? statBadgeHtml('top','Top snippet \u2014 expanded '+groupUses+' times') : '';
    var base=String(s.title||'').replace(/\s*(EN|ES|IT|FR)$/,'');
    var rowNote=usageNote(s, variants);
    var open=expandedId===s.id;
    h+='<div class="item'+(open?' open':'')+'" data-id="'+esc(s.id)+'" tabindex="-1" role="button" aria-expanded="'+(open?'true':'false')+'" aria-label="'+esc(base)+' \u2014 show details">'
      +'<div class="i-main">'
        +'<div class="i-r1"><span class="iname">'+esc(base)+'</span>'
          +noteHtml(rowNote)
          +reviewChipHtml(s.review_status)+faultHtml
          +'<span class="isc"><span class="isc-pfx">'+esc(trig)+'</span>'+esc(shortWord(s.shortcut))+'</span></div>'
        // usesHtml and kindHtml are built from coerced Numbers plus literals — safe unescaped.
        +'<div class="i-r2">'+kindHtml+langHtml+topHtml+'<span class="i-uses">'+usesHtml+'</span></div>'
      +'</div>'
      +actHtml
      +'<button class="chev" type="button" data-chev="'+esc(s.id)+'" title="Details" aria-label="Show languages and body" aria-expanded="'+(open?'true':'false')+'"><svg viewBox="0 0 24 24"><polyline points="9 18 15 12 9 6"/></svg></button>'
    +'</div>';
    if(open) h+=renderDetailHtml(s);
  });
  el.innerHTML=h;

  // Entrance stagger runs once, on the first data render.
  if(!listAnimated){ el.classList.add('anim'); listAnimated=true; setTimeout(function(){ el.classList.remove('anim'); },400); }
  else el.classList.remove('anim');

  wireListRows(el);
}

/* A closing date may not open before its opening one. Re-run after any value
   changes: the limit follows what the operator just picked, and a closing date
   the new opening one invalidated is cleared rather than left impossible. */
// `edited` is the control the operator is typing in, if any, and is never
// emptied: a date picker reports a whole date after every keystroke (the year
// 2027 passes through 0002). A closing date typed before its opening one
// stays, flagged by `min`; moving the opening date past it still clears it.
function reorderDetailDates(el, edited){
  if(!el||!window.SBFillForm||!window.SBFillForm.orderedMin)return;
  el.querySelectorAll('[data-after]').forEach(function(dst){
    var src=el.querySelector('[data-fkey="'+dst.getAttribute('data-after')+'"]');
    if(!src)return;
    var min=window.SBFillForm.orderedMin(dst.type==='datetime-local'?'datetime':'date',src.value);
    // Written only when it changes: Chrome resets a date box's typing when its
    // min is set again, even to the same value.
    if(min){ if(dst.getAttribute('min')!==min)dst.setAttribute('min',min); }
    else if(dst.hasAttribute('min'))dst.removeAttribute('min');
    // The stored value goes with the control, or the preview and Copy filled
    // would go on printing a date the form shows empty.
    if(min&&dst!==edited&&dst.value&&dst.value<min){ dst.value=''; detailFieldVals[dst.getAttribute('data-fkey')]=''; }
  });
}

function wireListRows(el){
  wireNotes(el);
  el.querySelectorAll('.item').forEach(function(row){
    row.addEventListener('click',function(){ toggleDetail(row.dataset.id); });
  });
  el.querySelectorAll('[data-rowact]').forEach(function(btn){
    btn.addEventListener('click',function(e){ e.stopPropagation(); useFromRow(btn.dataset.rowact); });
  });
  el.querySelectorAll('[data-dlang]').forEach(function(p){
    p.addEventListener('click',function(e){ e.stopPropagation(); detailLang=p.dataset.dlang; renderList(); reSel(p.dataset.did); });
  });
  el.querySelectorAll('[data-copybody]').forEach(function(btn){
    btn.addEventListener('click',function(e){ e.stopPropagation(); copyBody(btn.dataset.copybody); });
  });
  el.querySelectorAll('[data-copyfilled]').forEach(function(btn){
    btn.addEventListener('click',function(e){ e.stopPropagation(); copyFilled(btn.dataset.copyfilled); });
  });
  el.querySelectorAll('[data-copyfinished]').forEach(function(btn){
    btn.addEventListener('click',function(e){ e.stopPropagation(); copyFinishedBody(btn.dataset.copyfinished); });
  });
  el.querySelectorAll('[data-copysc]').forEach(function(btn){
    btn.addEventListener('click',function(e){ e.stopPropagation(); var s=findSnip(btn.dataset.copysc); if(s) doCopyShortcut(s); });
  });
  el.querySelectorAll('[data-editdash]').forEach(function(btn){
    btn.addEventListener('click',function(e){ e.stopPropagation(); openDashboard(); });
  });
  wireDetailForm(el);
  bindDetailLink(el);
  // The open snippet's pictures are drawn into its preview once it is on screen.
  el.querySelectorAll('.detail[data-detail]').forEach(function(wrap){
    if(wrap.querySelector('.ff-picnote,.d-season')) updateDetailPreview(wrap.getAttribute('data-detail'));
    mountDetailNext(wrap);
  });
}

// The boxes of the open form, a snippet's or a prompt's.
function wireDetailForm(el){
  // Fill-form inputs: live-resolve the preview in place (no re-render → focus kept).
  el.querySelectorAll('.d-fields [data-fkey]').forEach(function(inp){
    var box=inp.closest('.d-fields'); var did=box?box.getAttribute('data-fid'):null;
    var handler=function(){
      detailFieldVals[inp.getAttribute('data-fkey')]=detailControlValue(box, inp);
      syncDetailOther(box);
      reorderDetailDates(el, inp);
      if(did) updateDetailPreview(did);
    };
    inp.addEventListener('input',handler); inp.addEventListener('change',handler);
    // Ticking Other opens its box, and the answer is typed there next.
    if(inp.hasAttribute('data-other')) inp.addEventListener('change',function(){
      if(inp.checked){ var t=box.querySelector('.d-othertxt[data-otherkey="'+inp.getAttribute('data-fkey')+'"]'); if(t) t.focus(); }
    });
  });
  // The Other box: its text is the menu's answer, read through the Other control.
  el.querySelectorAll('.d-fields .d-othertxt').forEach(function(t){
    var box=t.closest('.d-fields'); var did=box?box.getAttribute('data-fid'):null;
    t.addEventListener('input',function(){
      var ctrl=box.querySelector('[data-fkey="'+t.getAttribute('data-otherkey')+'"][data-other]');
      if(ctrl) detailFieldVals[t.getAttribute('data-otherkey')]=detailControlValue(box, ctrl);
      if(did) updateDetailPreview(did);
    });
  });
  reorderDetailDates(el);
  // Action buttons: run the code block against the live values, write the
  // results back into the inputs, re-resolve the preview in place.
  el.querySelectorAll('.d-fields .d-actbtn').forEach(function(btn){
    btn.addEventListener('click',function(e){ e.stopPropagation(); runDetailButton(btn); });
  });
  el.querySelectorAll('.d-fields').forEach(function(form) {
    var vm=openDetailForm(form.getAttribute('data-fid')); if(!vm) return;
    window.SBFillFormUI.enhance(form, vm, {
      prefix: 'popup', row: '.d-frow', caption: '.d-frow>label,.d-ctx,.d-ctxline', menu: '.d-multi', control: '[data-fkey],.d-othertxt'
    });
  });
  bindDetailAdjust(el);
}

// What one field holds right now, read off its control. A menu is every
// ticked option in the order the menu lists them (a single-choice menu ticks
// one at most); anything else is the control's own value.
function detailControlValue(box, inp){
  if(box && (inp.type==='checkbox'||inp.type==='radio')){
    var key=inp.getAttribute('data-fkey'), picked=[], other=null;
    box.querySelectorAll('input[data-fkey="'+key+'"]').forEach(function(o){
      if(!o.checked) return;
      // The Other choice: what its box holds is the answer.
      if(o.hasAttribute('data-other')){
        var t=box.querySelector('.d-othertxt[data-otherkey="'+key+'"]');
        other=t?t.value:'';
      } else picked.push(o.value);
    });
    // How picks and a typed answer combine is decided once, in fill-form.js.
    var M=window.SBFillForm;
    return M ? M.menuValue(inp.type==='checkbox', picked, other) : picked.join(', ');
  }
  return inp.value;
}

// The Other choice on a menu: one more radio or checkbox, then the box its
// answer is typed in, shown only while Other is ticked. The box carries
// data-otherkey rather than data-fkey, so nothing reads it as a field.
function detailOtherHtml(f, oType, oName){
  if(!f.other) return '';
  var k=esc(f.key), M=window.SBFillForm;
  return '<label class="d-opt"><input type="'+oType+'"'+oName+' data-fkey="'+k+'" data-other="1" value=""'+(f.otherOn?' checked':'')+'><span>'+esc(f.other)+'</span></label>'
    +'<input type="text" class="d-othertxt" data-otherkey="'+k+'" aria-label="'+esc(f.other)+'" placeholder="'+esc(M?M.OTHER_PLACEHOLDER:'')+'" value="'+esc(f.otherText)+'"'+(f.otherOn?'':' hidden')+'>';
}

// Shows each Other box while its choice is ticked. Picking an option on a
// single-choice menu unticks Other with no event of its own, so this runs
// after every change.
function syncDetailOther(box){
  if(!box) return;
  box.querySelectorAll('input[data-other]').forEach(function(c){
    var t=box.querySelector('.d-othertxt[data-otherkey="'+c.getAttribute('data-fkey')+'"]');
    if(t) t.hidden=!c.checked;
  });
}

// ── FILL FROM LINK ──────────────────────────────────────────────────
// The operator pastes a link to a page (an order, a confirmation) and the form
// fills itself from what the page says. Which piece of the page answers which
// field, and every word the box shows, is decided in
// extension/shared/fill-form.js; the page is read by Fibonax's server,
// asked through the background worker, the same path the in-page overlay
// takes. Only the markup and the writing into the inputs are local.
//
// The Link box is not a field. It carries no data-fkey and sits outside
// .d-fields, so nothing that reads the form's values can pick it up, and Copy
// filled copies exactly what it copied before.
function newDetailLink(){
  // marks: per field the last read looked for, { result, value }, where value
  // is what the field held right after the read. A field holding anything else
  // since is no longer the page's answer, so its mark goes.
  return { url:'', msg:'', error:false, busy:false, marks:{} };
}

function detailLinkHtml(id){
  var t=window.SBFillForm.linkText, L=detailLink;
  return '<div class="d-link" data-lid="'+esc(id)+'" aria-busy="'+(L.busy?'true':'false')+'">'
    +'<label class="d-linklbl" for="d-linkinp">'+esc(t('box-label'))+'</label>'
    +'<div class="d-linkrow">'
      +'<input id="d-linkinp" class="d-linkinp" type="url" inputmode="url" autocomplete="off" spellcheck="false"'
        +' placeholder="'+esc(t('box-placeholder'))+'" value="'+esc(L.url)+'">'
      +'<button class="d-linkbtn" type="button"'+(L.busy?' disabled':'')+'>'+esc(t('box-button'))+'</button>'
    +'</div>'
    +'<div class="d-linkmsg'+(L.error?' err':'')+'" role="status" aria-live="polite">'+esc(L.msg)+'</div>'
  +'</div>';
}

// One field's mark: "From link" while it holds the page's answer, and the note
// the read left beside it. A note on a field the page filled is only ever
// "None on the page", which is an answer; the other two ask for the operator,
// so they carry the warning tone.
function detailLinkMarkHtml(key, fromLink){
  var M=window.SBFillForm, m=detailLink.marks[key];
  var note=m?M.linkNote(m.result):'';
  var html=(fromLink?'<span class="d-linkbadge">'+esc(M.linkText('from-link'))+'</span>':'')
    +(note?'<span class="d-linknote'+(m.result.status==='filled'?'':' warn')+'">'+esc(note)+'</span>':'');
  return '<div class="d-linkmark" data-linkmark="'+esc(key)+'"'+(html?'':' hidden')+'>'+html+'</div>';
}

function detailWrap(id){ return document.querySelector('.detail[data-detail="'+id+'"]'); }

// Every field's effective value in the open detail, the way the preview reads it.
function detailEffectiveVals(id){
  var s=findSnip(id);
  return s?detailVals(detailForm(detailActiveBody(s), detailActiveLang(s))):{};
}

function paintDetailLinkMarks(id){
  var wrap=detailWrap(id); if(!wrap) return;
  wrap.querySelectorAll('.d-linkmark[data-linkmark]').forEach(function(slot){
    var key=slot.getAttribute('data-linkmark');
    slot.outerHTML=detailLinkMarkHtml(key, detailLinked[key]===true);
  });
}

// The Link box's status line and busy state, kept in detailLink so a redraw of
// the list (a search keystroke, a language switch) draws the same box.
function setDetailLinkMsg(id, text, isError){
  detailLink.msg=text; detailLink.error=!!isError;
  var wrap=detailWrap(id), msg=wrap?wrap.querySelector('.d-linkmsg'):null;
  if(msg){ msg.textContent=text; msg.classList.toggle('err', !!isError); }
}
function setDetailLinkBusy(id, on){
  detailLink.busy=on;
  var wrap=detailWrap(id), box=wrap?wrap.querySelector('.d-link'):null;
  if(!box) return;
  box.setAttribute('aria-busy', on?'true':'false');
  box.querySelector('.d-linkbtn').disabled=on;
}

function sweepDetailLink(id){
  var keys=Object.keys(detailLink.marks);
  if(!keys.length) return;
  var now=detailEffectiveVals(id), changed=false;
  keys.forEach(function(k){
    if(now[k]===detailLink.marks[k].value) return;
    delete detailLink.marks[k]; delete detailLinked[k]; changed=true;
  });
  if(changed) paintDetailLinkMarks(id);
}

function fillDetailFromLink(id){
  var M=window.SBFillForm; if(!M) return;
  var link=M.linkUrl(detailLink.url);
  if(link.problem){ setDetailLinkMsg(id, M.linkText(link.problem), true); return; }
  var mine=++detailLinkSeq;
  var wrap=detailWrap(id);
  // Disabling the focused button would drop the focus to the page, where Enter
  // copies the open snippet.
  if(wrap && document.activeElement===wrap.querySelector('.d-linkbtn')) wrap.querySelector('.d-linkinp').focus();
  setDetailLinkBusy(id, true);
  setDetailLinkMsg(id, M.linkText('reading'), false);
  function fail(code){
    setDetailLinkBusy(id, false);
    setDetailLinkMsg(id, M.linkText(code), true);
  }
  try{
    chrome.runtime.sendMessage({ type:'read_link', url:link.url, lang:navigator.language||'' }, function(res){
      var lost=chrome.runtime.lastError;
      // Too late: the detail closed or opened on another snippet, or a newer
      // read started. Its answer belongs to a form that is no longer there.
      if(mine!==detailLinkSeq || expandedId!==id) return;
      if(lost||!res){
        console.error('[Fibonax] Fill from link got no answer from the background worker', lost?lost.message:'');
        fail('failed');
        return;
      }
      if(!res.ok){
        fail(res.error);
        // A session that could not be refreshed and is gone drops to the
        // sign-in gate, the way one revoked from the dashboard does.
        if(res.error==='unauthorized') sbGetSession(function(sess){ if(!(sess&&sess.access_token)&&window.sbSignOut) window.sbSignOut(); });
        return;
      }
      setDetailLinkBusy(id, false);
      applyDetailLink(id, res.pieces);
    });
  }catch(e){
    console.error('[Fibonax] Fill from link could not reach the background worker', e);
    fail('failed');
  }
}

// Writes each value the page gave the way the operator could have, into the
// control and into detailFieldVals: the picker gets its ISO value, a menu gets
// its options ticked (never .value on a radio, which would rewrite a choice).
function applyDetailLink(id, pieces){
  var M=window.SBFillForm, s=findSnip(id), wrap=detailWrap(id);
  var box=wrap?wrap.querySelector('.d-fields'):null;
  if(!s||!box) return;
  // Read against the form on screen now, whichever language it is showing.
  var read=M.readFromPage(detailForm(detailActiveBody(s), detailActiveLang(s)).fields, pieces);
  var written=[];
  Object.keys(read.values).forEach(function(key){
    var ctrls=box.querySelectorAll('[data-fkey="'+key+'"]');
    if(!ctrls.length) return;
    var first=ctrls[0], value=String(read.values[key]);
    if(first.type==='radio'||first.type==='checkbox'){
      var want=first.type==='checkbox'?value.split(', '):[value];
      ctrls.forEach(function(c){ c.checked=want.indexOf(c.value)>=0; });
    } else {
      first.value=value;
    }
    written.push(first);
  });
  // The same two steps a hand edit runs: the date ordering, then the preview.
  // The reader refuses a closing date before the opening one the form holds,
  // so the ordering clears only a closing date the page did not write, once
  // the page's opening date has moved past it; it empties the stored value
  // with the control.
  syncDetailOther(box);
  reorderDetailDates(wrap);
  written.forEach(function(inp){ detailFieldVals[inp.getAttribute('data-fkey')]=detailControlValue(box, inp); });
  updateDetailPreview(id);
  var held=detailEffectiveVals(id);
  detailLinked={};
  detailLink.marks={};
  read.results.forEach(function(r){
    detailLink.marks[r.key]={ result:r, value:held[r.key] };
    if(Object.prototype.hasOwnProperty.call(read.values, r.key) && held[r.key]!=='') detailLinked[r.key]=true;
  });
  paintDetailLinkMarks(id);
  setDetailLinkMsg(id, M.linkSummary(read), false);
}

// Binds the open detail's Link box, and the sweep that takes a mark away once
// its field holds something else.
function bindDetailLink(el){
  var box=el.querySelector('.d-link'); if(!box) return;
  var id=box.getAttribute('data-lid'), wrap=box.closest('.detail');
  var inp=box.querySelector('.d-linkinp');
  inp.addEventListener('input',function(){ detailLink.url=inp.value; });
  inp.addEventListener('keydown',function(e){
    if(e.key!=='Enter') return;
    // Reads the page; never copies a form the operator has not seen filled.
    // A held key repeats: only the press itself reads, so one Enter is one
    // read against the server's allowance.
    e.preventDefault(); e.stopPropagation();
    if(!e.repeat) fillDetailFromLink(id);
  });
  box.querySelector('.d-linkbtn').addEventListener('click',function(e){ e.stopPropagation(); fillDetailFromLink(id); });
  if(!wrap) return;
  // Bubbling, so each field's own listener has already stored the value read
  // here. Clicks are caught on the way down and swept once the click is over,
  // because the action buttons stop theirs from bubbling and write their
  // values while it runs.
  var sweep=function(){ sweepDetailLink(id); };
  wrap.addEventListener('input',sweep);
  wrap.addEventListener('change',sweep);
  wrap.addEventListener('click',function(){ setTimeout(sweep,0); },true);
}

// Runs one {button}'s code block against the live fill-form values, writes the
// results back into the inputs and re-resolves the preview. The popup binds it
// above.
function runDetailButton(btn){
  var FE=window.SBFormulaEngine; if(!FE||!FE.applyButtonCode) return;
  var box=btn.closest('.d-fields'); if(!box) return;
  var did=box.getAttribute('data-fid'), s=findSnip(did); if(!s) return;
  var body=detailActiveBody(s), vm=detailForm(body, detailActiveLang(s)), spec=null;
  for(var i=0;i<vm.buttons.length;i++){ if(vm.buttons[i].id===btn.getAttribute('data-btn')) spec=vm.buttons[i]; }
  if(!spec) return;
  var res=FE.applyButtonCode(spec.statements, detailVals(vm));
  var errs=spec.errors.concat(res.errors);
  for(var name in res.values){
    if(!Object.prototype.hasOwnProperty.call(res.values,name)) continue;
    var target=box.querySelector('[data-fkey="'+name+'"]');
    if(!target){ errs.push('No field called '+name); continue; }
    if(target.type==='checkbox'){ errs.push(name+' is a multi-choice menu'); continue; }
    // A single-choice menu is a radio group: tick the matching option rather
    // than writing over the first radio's value, which would rewrite a choice.
    if(target.type==='radio'){
      var want=String(res.values[name]), matched=false;
      box.querySelectorAll('input[type=radio][data-fkey="'+name+'"]:not([data-other])').forEach(function(r){
        if(r.value===want){ r.checked=true; matched=true; }
      });
      if(matched){ detailFieldVals[name]=want; syncDetailOther(box); }
      else errs.push(name+' has no option "'+want+'"');
      continue;
    }
    target.value=String(res.values[name]);
    detailFieldVals[name]=target.value;
  }
  var eb=box.querySelector('.d-btnerr');
  if(eb){ eb.textContent=errs.join(' · '); eb.hidden=errs.length===0; }
  updateDetailPreview(did);
}

function toggleDetail(id){
  // Opening a (different) snippet starts with a fresh fill form; language
  // switches keep the entered values (handled in the data-dlang wiring).
  // The Link box starts empty too, and a read still in flight for the form
  // being left is dropped when it answers.
  detailLinked={}; detailLink=newDetailLink(); detailLinkSeq++;
  detailSeasonOff=false;
  if(expandedId===id){ expandedId=null; detailFieldVals={}; detailFieldFmts={}; }
  else { expandedId=id; detailLang=null; detailFieldVals={}; detailFieldFmts={}; searchNote('snippet:'+id); }
  renderList();
  reSel(id);
}

// Shortcut copy \u2014 fired from the detail panel's "Copy shortcut" on both
// surfaces; copies the raw stored shortcut and bumps usage stats.
function doCopyShortcut(s){
  try{ navigator.clipboard.writeText(s.shortcut||''); }catch(e){}
  if(!s.stats) s.stats={uses:0,fills:0,lastUsed:null};
  s.stats.uses=(s.stats.uses||0)+1;
  s.stats.lastUsed=new Date().toISOString();
  DB.updateStats(s.id,s.stats.uses,s.stats.fills,s.stats.lastUsed);
  // Copying a shortcut is using the snippet, so it clears the unused notice the
  // same way an expansion does. Stamped on the group, matching how the notice
  // groups language variants into one entry.
  inaTouch(s);
  flashChip(s.id);
  showToast('Copied '+trig+shortWord(s.shortcut));
}

// Record a use in the local mirror. The popup's own copy path and (through
// content.js) every expansion both land here, so the notice never accuses an
// asset the user just reached for. Server-side, snippet_events remains the
// record; this is the copy that survives being offline.
function inaTouch(s){
  var SBI = window.SBInactivity;
  if (!SBI || !s || !s.id || !inaState) return;
  var now = Date.now();
  var next = SBI.recordUse(inaState, String(s.id), now);
  if (s.lang_group_id) next = SBI.recordUse(next, String(s.lang_group_id), now);
  var g = SBSnippetStats.groupFor(snips, s);
  if (g && g.master && g.master.id) next = SBI.recordUse(next, String(g.master.id), now);
  inaSaveState(next);
  renderInactive();
}

// Per-language body copy \u2014 copies the RAW template (placeholders intact). Does
// not bump stats (matches the dashboard's "Copy content").
function copyBody(id){
  var s=findSnip(id); if(!s) return;
  var vars=findVariants(s);
  var lang=(detailLang && vars[detailLang]) ? detailLang : (s.lang||'EN');
  var body=detailBody(s, lang, vars);
  ifUsesAllowed(['snippet'], function(){
    try{ navigator.clipboard.writeText(body||''); }catch(e){}
    logSnippetCopy(s, 0);
    showToast('Copied '+lang+' body');
  });
}

// ── TEAM LAST USE ───────────────────────────────────────────────────
// "Last used by NAME on DD/MM/YYYY at HH:MM" under a snippet or prompt in a
// team folder. The words come from shared/usage-analytics.js, the module the
// dashboard and the phone print the same line from.
function loadTeamLastUse(){
  DB.loadTeamLastUse().then(function(res){
    if(!res) return;
    teamLastUse=res;
    // Not under an open form: drawing the list again would take the caret out of it.
    if(activeMode==='prompts'){ if(!expandedId) renderPrompts(); }
    else paintTeamLastUse();
  });
}
// Writes the line into an open detail in place: a full re-render would drop
// what is being typed into its fields.
function paintTeamLastUse(){
  document.querySelectorAll('.d-lastuse[data-lu]').forEach(function(el){
    var line=teamLastUseLineFor(findSnip(el.dataset.lu));
    el.textContent=line;
    el.hidden=!line;
  });
}
// The latest use across a snippet's language rows, as the phone reads it.
function teamLastUseLineFor(s){
  if(!s || !s.team || !teamLastUse) return '';
  var g=SBSnippetStats.groupFor(snips, s), rows=g ? g.rows : [s], best=null;
  rows.forEach(function(r){
    var u=teamLastUse.snippets[r.id];
    if(u && (!best || Date.parse(u.used_at)>Date.parse(best.used_at))) best=u;
  });
  return SBUsageAnalytics.lastUseLine(best);
}
function promptLastUseLineFor(p){
  if(!p || !p.organization_id || !p.folder_id || !teamLastUse) return '';
  return SBUsageAnalytics.lastUseLine(teamLastUse.prompts[p.id]);
}
function markTeamUse(kind, id){
  if(!teamLastUse) return;
  teamLastUse[kind][id]={ used_at:new Date().toISOString(), used_by_name:myLastUseName };
}
// Copying a snippet's text out of the popup is a use, logged the way an
// expansion in a page is (background.js stamps who you are).
function logSnippetCopy(s, fieldsFilled){
  try{
    chrome.runtime.sendMessage({ type:'log_event', payload:{
      snippet_id:s.id, shortcut:s.shortcut||'', lang:s.lang||null,
      fields_filled:fieldsFilled||0, device:'computer'
    }});
  }catch(e){ console.error('[Fibonax] snippet use not recorded:', e); }
  inaTouch(s);
  if(s.team){ markTeamUse('snippets', s.id); paintTeamLastUse(); }
}
// A body with nothing to resolve is already the finished text, so its Copy is
// the message itself and is checked like Copy filled.
function copyFinishedBody(id){
  var s=findSnip(id); if(!s) return;
  var vars=findVariants(s);
  var lang=(detailLang && vars[detailLang]) ? detailLang : (s.lang||'EN');
  var body=detailBody(s, lang, vars);
  checkThenCopy(s, body, null, null, function(){
    var all=withDetailNext(s, body||'', null);
    ifUsesAllowed(snippetUses(all.next), function(){
      try{ navigator.clipboard.writeText(all.text); }catch(e){ console.error('[Fibonax] copy refused:', e); }
      logSnippetCopy(s, 0);
      all.next.forEach(function(n){ logSnippetCopy(n, 0); });
      showToast(all.next.length?'Copied with '+window.SBFillFormUI.nextNames(all.next):'Copied '+lang+' body');
    });
  });
}

function flashChip(id){
  var row=document.querySelector('.item[data-id="'+id+'"]');
  if(!row) return;
  var chip=row.querySelector('.isc'); if(!chip) return;
  var orig=chip.innerHTML;
  chip.classList.add('ok'); chip.textContent='\u2713 copied';
  setTimeout(function(){ if(chip){ chip.classList.remove('ok'); chip.innerHTML=orig; } },1500);
}

// ── PROMPT LIST RENDER ─────────────────────────────────────────────
function renderPrompts() {
  var el = gi('plist'); if (!el) return;
  var ct = gi('mct-prmpt');
  if (ct) ct.textContent = prompts.length;
  if (!prompts.length) {
    el.innerHTML = '<div class="p-empty">No prompts yet.<br>Create and edit prompts in the <strong>dashboard</strong>.'+libraryLinkHtml('prompts')+'</div>';
    wireLibraryLink(el);
    return;
  }
  // Pinned prompts float to the top (pin is set on the dashboard or mobile);
  // slice first so the shared `prompts` array is never reordered in place.
  var sorted = prompts.slice().sort(function(a, b) { return (b.pinned?1:0) - (a.pinned?1:0); });
  var pt = triggerCfg.promptTrigger || '"""';
  var h = '';
  sorted.forEach(function(p) {
    // Strategy is the one label a prompt carries (it covers one-shot and
    // few-shot); no strategy, no badge.
    var stratHtml = p.strategy_type
      ? '<span class="p-badge p-strat-'+esc(p.strategy_type)+'">'+esc(p.strategy_type)+'</span>'
      : '';
    var scHtml = p.shortcut
      ? '<span class="p-sc"><span class="isc-pfx">'+esc(pt)+'</span>'+esc(shortWord(p.shortcut))+'</span>'
      : '';
    // A prompt in a team folder says who used it last, under its badges.
    var luLine = promptLastUseLineFor(p);
    // A prompt with blanks opens its form, as a snippet's row does.
    var asks = promptAsks(p);
    var open = !!asks && expandedId === p.id;
    var kindHtml = asks ? '<span class="i-kind fill">'+ROW_ICON.fill+(asks===1?'1 thing to fill in':asks+' things to fill in')+'</span>' : '';
    h += '<div class="p-item'+(open?' open':'')+'" data-pid="'+esc(p.id)+'" tabindex="-1" role="button"'+(asks?' aria-expanded="'+open+'"':'')+' aria-label="'+esc(p.name||'Untitled')+(asks?' — fill in and copy':' — copy prompt')+'">'
      + '<div class="p-body">'
      + '<div class="p-head">'
        + '<div class="p-name" id="pname-'+esc(p.id)+'">'+esc(p.name||'Untitled')+reviewChipHtml(p.review_status)+'</div>'
        + noteHtml(p.usage_description)
      + '</div>'
      + '<div class="p-meta">'+kindHtml+stratHtml+scHtml+'</div>'
      + (luLine ? '<div class="p-lastuse">'+esc(luLine)+'</div>' : '')
      + '</div>'
      + '<button class="i-act" type="button" aria-label="'+(asks?'Fill in ':'Copy ')+esc(p.name||'prompt')+'">'+(asks?'Fill in':ROW_ICON.copy+'Copy')+'</button>'
      + '</div>';
    if (open) h += promptDetailHtml(p);
  });
  el.innerHTML = h;
  wireNotes(el);
  el.querySelectorAll('.p-item').forEach(function(row) {
    row.addEventListener('click', function() { usePromptRow(row.dataset.pid); });
  });
  el.querySelectorAll('[data-copyprompt]').forEach(function(btn) {
    btn.addEventListener('click', function() { copyFilledPrompt(btn.dataset.copyprompt); });
  });
  el.querySelectorAll('[data-editprompt]').forEach(function(btn) {
    btn.addEventListener('click', function() { searchOpenInDashboard({ kind: 'prompt', id: btn.dataset.editprompt }); });
  });
  wireDetailForm(el);
}

// ── A PROMPT'S BLANKS ──────────────────────────────────────────────
// A prompt that asks for something opens the form a snippet does, under its
// row, and is copied filled in. One without blanks is copied as before.
// How many things it asks for, 0 when none.
function promptAsks(p){
  var M = window.SBFillForm;
  return M && M.promptHasBlanks(p.content) ? SBMemoryPack.promptBlanks(p.content).length : 0;
}

function promptDetailHtml(p){
  var vm = openDetailForm(p.id);
  return '<div class="detail" data-detail="'+esc(p.id)+'">'
    + detailFieldsHtml(vm, p.id)
    + '<div class="d-body">'+esc(SBMemoryPack.labelBrainTokens(vm.preview))+'</div>'
    + '<div class="d-note">Fill in the blanks, then <b>Copy prompt</b>.</div>'
    + '<div class="d-acts">'
      + '<button class="d-btn pri" type="button" data-copyprompt="'+esc(p.id)+'">'+ROW_ICON.copy+'Copy prompt</button>'
      + '<button class="d-edit" type="button" data-editprompt="'+esc(p.id)+'">Edit in dashboard</button>'
    + '</div>'
  + '</div>';
}

// What a click on the row does: the form opens or closes, or the prompt is copied.
function usePromptRow(pid){
  var p = findPrompt(pid); if (!p) return;
  if (promptAsks(p) && expandedId === pid) { closePromptForm(); return; }
  copyPrompt(pid);
}

function openPromptForm(pid){
  if (expandedId !== pid) {
    expandedId = pid; detailFieldVals = {}; detailFieldFmts = {};
    renderPrompts();
  }
  pRows().forEach(function(row, i){ if (row.dataset.pid === pid) setPSel(i); });
  var form = document.querySelector('.d-fields[data-fid="'+pid+'"]');
  var first = form ? form.querySelector('.ff-menu > summary,[data-fkey]') : null;
  if (first) first.focus();
}

function closePromptForm(){
  var pid = expandedId;
  expandedId = null; detailFieldVals = {}; detailFieldFmts = {};
  renderPrompts();
  pRows().forEach(function(row, i){ if (row.dataset.pid === pid) setPSel(i); });
}

function copyFilledPrompt(pid){
  var vm = openDetailForm(pid);
  var form = document.querySelector('.d-fields[data-fid="'+pid+'"]');
  if (!vm || !form || !window.SBFillFormUI.validate(form, vm)) return;
  // Square brackets in a prompt are meant for the AI, so only its empty boxes
  // are asked about.
  checkThenCopy({}, '', vm, form, function(){ copyPrompt(pid, vm.preview); });
}

// Mirrors the Prompts tab switch, wired below with the other local prefs.
// shared/interactive-steps.js owns the key, the storage and the block.
var interactiveStepsOn = false;

// A prompt that carries a Brain (its Context block holds a `{brain: …}` token,
// shared/memory-pack.js) is handed to `cb` finished by the service worker, the
// reader the """ menu uses, so the two hand out the same text: the Brain as it
// is now, read when the prompt is copied. `note` says when a Brain was left
// out (not this person's, in the trash, empty, or not reachable), '' when
// none was. A worker that does not answer leaves a visible line per Brain.
// Every other prompt is handed over at once.
function promptBrainText(p, cb){
  var content = p.content || '';
  if (!SBMemoryPack.promptBrainRefs(content).length) { cb(content, ''); return; }
  function unread(){
    cb(SBMemoryPack.resolvePromptBrains(content, {}, 'failed'),
       SBMemoryPack.brainGapNote(SBMemoryPack.promptBrainGaps(content, {}, 'failed')));
  }
  try {
    chrome.runtime.sendMessage({ type: 'prompt_texts', texts: [content] }, function(res){
      var ok = !chrome.runtime.lastError && res && res.ok && Array.isArray(res.texts) && typeof res.texts[0] === 'string';
      if (!ok) { unread(); return; }
      cb(res.texts[0], (Array.isArray(res.notes) && res.notes[0]) || '');
    });
  } catch(e) { unread(); }
}

// `filled` is the prompt with its blanks answered. Without it, a prompt that has
// any opens its form instead.
function copyPrompt(pid, filled){
  var p = findPrompt(pid); if (!p) return;
  searchNote('prompt:'+p.id);
  if (typeof filled !== 'string' && promptAsks(p)) { openPromptForm(pid); return; }
  var written = typeof filled === 'string' ? filled : (p.content || '');
  promptBrainText({ content: written }, function(content, note){
    var text = SBInteractiveSteps.apply(content, interactiveStepsOn);
    var withBrain = SBMemoryPack.brainWentIn(p.content, content);
    var msg = text !== content ? 'Prompt copied with Interactive Steps' : 'Prompt copied';
    if (note) msg += '. ' + note;
    // What the Brain added, against the note Copy whole Brain shows past BRAIN_LONG_TOKENS.
    else if (SBMemoryPack.estimateTokens(content) - SBMemoryPack.estimateTokens(written) > BRAIN_LONG_TOKENS) msg += '. Long Brain: check the paste';
    function copied(){
      // A copy is a use: the shared counter and the use log, as the """ menu does.
      try { chrome.runtime.sendMessage({ type: 'log_prompt_use', prompt_id: p.id, brain: withBrain }); }
      catch(e) { console.error('[Fibonax] prompt use not recorded:', e); }
      if (p.organization_id && p.folder_id && teamLastUse) {
        markTeamUse('prompts', p.id);
        renderPrompts();
      }
      var nm = gi('pname-'+pid);
      var orig = nm ? nm.textContent : '';
      if (nm) nm.textContent = '✓ Copied!';
      setTimeout(function() { if (nm) nm.textContent = orig; }, 1500);
      showToast(msg);
    }
    // The copy can run a moment after the click while the worker reads the
    // Brain; a refused clipboard is said, never shown as a copy.
    ifUsesAllowed(withBrain ? ['prompt', 'brain'] : ['prompt'], function(){
      var write;
      try { write = navigator.clipboard.writeText(text); } catch(_) { write = Promise.reject(new Error('clipboard')); }
      write.then(copied, function(){ showToast('Could not copy. Try again'); });
    });
  });
}

// ── BRAINS TAB ─────────────────────────────────────────────────────
// The phone's Brains page in the popup's frame (app/public/mobile/index.html):
// list the Brains, open one, copy one item or the whole Brain. Read and copy
// only; Brains are created and changed in the dashboard. The Brains load with
// the popup for the count on their tab, what is in them the first time the tab
// opens, the way the phone loads its Brains page.
var brains        = [];
var brainItems    = [];
var brainsLoaded  = false;   // the items have arrived
var brainsLoading = false;
var brainsFailed  = false;
var openBrainId   = null;    // the Brain on screen; null lists the Brains

var BRAIN_KIND_LABEL = { fact:'Fact', note:'Note', document:'Document', conversation:'Conversation' };
// Past this, a pasted Brain is longer than anything Fibonax itself puts into a
// chat. The phone's MEM_LONG_TOKENS, for the same reason.
var BRAIN_LONG_TOKENS = 4000;
var BRAIN_COPY_SVG = '<svg viewBox="0 0 24 24"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';

// The dashboard's words for a Brain's size: "Empty", "1 item", "12 items".
function brainSize(n){ return n === 0 ? 'Empty' : n + ' ' + (n === 1 ? 'item' : 'items'); }
// The line under the tabs. The items are counted once they have arrived.
function brainStatsLine(nBrains, nItems){
  var line = nBrains + ' ' + (nBrains === 1 ? 'Brain' : 'Brains');
  return nItems === null ? line : line + ' · ' + nItems + ' ' + (nItems === 1 ? 'item' : 'items');
}
function findBrain(id){ for (var i = 0; i < brains.length; i++) { if (brains[i].id === id) return brains[i]; } return null; }
function findBrainItem(id){ for (var i = 0; i < brainItems.length; i++) { if (brainItems[i].id === id) return brainItems[i]; } return null; }
function brainItemsOf(bid){ return brainItems.filter(function(it){ return it.space_id === bid; }); }
function brainTokens(items){ return items.reduce(function(t, it){ return t + (Number(it.token_estimate) || 0); }, 0); }
// What an AI chat receives: the block the Context button inserts, built by the
// shared module, as the phone's Copy whole Brain and a Brain inside a prompt
// build it.
function brainBlock(items){
  return SBMemoryPack.formatBrainBlock(items);
}

function loadBrains(){
  if (brainsLoading) return;
  brainsLoading = true; brainsFailed = false;
  Promise.all([DB.loadBrainSpaces(), DB.loadBrainItems()]).then(function(res){
    brains = res[0];
    var live = {};
    brains.forEach(function(b){ live[b.id] = true; });
    // Items of a Brain in the trash are in the trash with it.
    brainItems = res[1].filter(function(it){ return live[it.space_id]; });
    if (openBrainId && !live[openBrainId]) openBrainId = null;
    brainsLoaded = true;
  }).catch(function(e){
    brainsFailed = true;
    console.error('[Fibonax] Could not load your Brains:', e);
    // A refresh that fails keeps what is on screen, and says so.
    if (brainsLoaded) showToast('Could not refresh your Brains');
  }).then(function(){
    brainsLoading = false;
    refreshUI();
  });
}

function brainRowHtml(b){
  var n = brainItemsOf(b.id).length;
  return '<div class="p-item brain" data-bid="'+esc(b.id)+'" tabindex="-1" role="button" aria-label="Open '+esc(b.name || 'Brain')+'">'
    + '<div class="p-body">'
    + '<div class="p-name" id="bname-'+esc(b.id)+'">'+esc(b.name || 'Brain')+'</div>'
    + '<div class="p-meta"><span class="b-info">'+esc(brainSize(n))+'</span></div>'
    + '</div>'
    // An empty Brain has nothing to copy, like a snippet with no text yet.
    + (n ? '<button class="i-act" type="button" data-copy-brain="'+esc(b.id)+'" aria-label="Copy whole Brain: '+esc(b.name || 'Brain')+'">'+ROW_ICON.copy+'Copy whole Brain</button>' : '')
    + '<span class="chev" aria-hidden="true"><svg viewBox="0 0 24 24"><polyline points="9 18 15 12 9 6"/></svg></span>'
    + '</div>';
}

function brainItemRowHtml(it){
  var info = BRAIN_KIND_LABEL[it.kind] || it.kind || '';
  return '<div class="p-item brain" data-mid="'+esc(it.id)+'" tabindex="-1" role="button" aria-label="Copy '+esc(it.name || 'item')+'">'
    + '<div class="p-body">'
    + '<div class="p-name" id="bname-'+esc(it.id)+'">'+esc(it.name || 'Untitled')+reviewChipHtml(it.review_status)+'</div>'
    + '<div class="p-meta"><span class="b-info">'+esc(info)+'</span></div>'
    + '</div>'
    + '<button class="i-act" type="button" aria-label="Copy '+esc(it.name || 'item')+'">'+ROW_ICON.copy+'Copy</button>'
    + '</div>';
}

// The open Brain, above its items: the way back, its name and size, and Copy
// whole Brain. Hidden on the list of Brains.
function renderBrainHead(brain){
  var head = gi('brain-head'); if (!head) return;
  if (!brain) { head.hidden = true; head.innerHTML = ''; return; }
  var items = brainItemsOf(brain.id);
  head.innerHTML = '<div class="b-row">'
    + '<button class="ic-btn" id="b-back" type="button" title="All Brains" aria-label="Back to all Brains"><svg viewBox="0 0 24 24"><polyline points="15 18 9 12 15 6"/></svg></button>'
    + '<div class="b-txt"><div class="b-name">'+esc(brain.name || 'Brain')+'</div><div class="b-info">'+esc(brainSize(items.length))+'</div></div>'
    + '<button class="d-btn pri" id="b-copyall" type="button">'+BRAIN_COPY_SVG+'Copy whole Brain</button>'
    + '</div>'
    + (brainTokens(items) > BRAIN_LONG_TOKENS
      ? '<div class="d-warn" role="note">Long Brain. Some AI apps cut a paste this size, so check what arrives.</div>'
      : '');
  head.hidden = false;
  gi('b-back').addEventListener('click', closeBrain);
  gi('b-copyall').addEventListener('click', function(){ copyBrain(brain.id); });
}

function renderBrains(){
  var el = gi('blist'); if (!el) return;
  bSelIdx = -1;
  var brain = openBrainId ? findBrain(openBrainId) : null;
  renderBrainHead(brainsLoaded ? brain : null);
  if (!brainsLoaded) {
    if (brainsFailed) {
      el.setAttribute('aria-busy', 'false');
      el.innerHTML = '<div class="p-empty">Could not load your Brains.<br>Click the refresh button at the top to try again.</div>';
      return;
    }
    el.setAttribute('aria-busy', 'true'); renderSkeleton(el); return;
  }
  el.setAttribute('aria-busy', 'false');
  if (!brains.length) {
    el.innerHTML = '<div class="p-empty">No Brains yet.<br>Create one in the <strong>dashboard</strong>.'+libraryLinkHtml('brains')+'</div>';
    wireLibraryLink(el);
    return;
  }
  var h;
  if (brain) {
    var all = brainItemsOf(brain.id);
    h = !all.length
      ? '<div class="p-empty">Nothing in this Brain yet.<br>Add items in the <strong>dashboard</strong>.</div>'
      : all.map(function(it){ return brainItemRowHtml(it); }).join('');
  } else {
    h = brains.map(function(b){ return brainRowHtml(b); }).join('');
  }
  el.innerHTML = h;
  el.querySelectorAll('.p-item').forEach(function(row){
    row.addEventListener('click', function(e){
      if (e.target.closest('[data-copy-brain]')) { copyBrain(row.dataset.bid); return; }
      activateBrainRow(row);
    });
  });
}

// A Brain opens; an item is copied, as a prompt row is.
function activateBrainRow(row){
  if (row.dataset.bid) openBrain(row.dataset.bid);
  else if (row.dataset.mid) copyBrainItem(row.dataset.mid);
}

function openBrain(id){
  if (!findBrain(id)) return;
  searchNote('brain:'+id);
  openBrainId = id;
  renderBrains();
}
function closeBrain(){
  openBrainId = null;
  renderBrains();
}

// Clipboard, then the row's name says so and a toast confirms. A failed copy
// says so too: a paste that quietly brings back old text is worse.
// Either way it is one Brain use.
function copyBrainText(text, nameId, message){
  ifUsesAllowed(['brain'], function(){
    navigator.clipboard.writeText(text).then(function(){
      try { chrome.runtime.sendMessage({ type: 'token_uses', kinds: ['brain'] }); }
      catch(e) { console.error('[Fibonax] Brain use not recorded:', e); }
      var nm = gi(nameId);
      if (nm) {
        var orig = nm.innerHTML;
        nm.textContent = '✓ Copied!';
        setTimeout(function(){ nm.innerHTML = orig; }, 1500);
      }
      showToast(message);
    }, function(e){
      console.error('[Fibonax] Could not copy:', e);
      showToast('Could not copy. Try again');
    });
  });
}
function copyBrain(id){
  var b = findBrain(id); if (!b) return;
  var items = brainItemsOf(b.id);
  if (!items.length) { showToast('This Brain is empty'); return; }
  copyBrainText(brainBlock(items), 'bname-'+id,
    brainTokens(items) > BRAIN_LONG_TOKENS ? 'Brain copied. Long Brain: check the paste' : 'Brain copied');
}
function copyBrainItem(id){
  var it = findBrainItem(id); if (!it) return;
  searchNote('item:'+id);
  copyBrainText(it.body || '', 'bname-'+id,
    it.review_status === 'deprecated' ? 'Copied. Deprecated: check it is still right' : 'Text copied');
}

// ── NEW NAME, SAID ONCE ────────────────────────────────────────────
// background.js raises the flag when Chrome updates the extension from a
// version before 3.69.0, the first with Brains in the popup. A new install
// never raises it: someone who never knew SprintBrain has nothing to be told.
var WELCOME_KEY = 'sb_welcome_fibonax';
function showWelcome(){
  chrome.storage.local.get(WELCOME_KEY, function(d){
    var card = gi('wel-card');
    if (card && d && d[WELCOME_KEY] === 'show') card.style.display = '';
  });
}
function dismissWelcome(){
  var card = gi('wel-card'); if (card) card.style.display = 'none';
  var next = {}; next[WELCOME_KEY] = 'seen';
  chrome.storage.local.set(next);
}

// ── REVIEW REQUEST ─────────────────────────────────────────────────
// A free account is asked for a Chrome Web Store review after 10 sign-ins, at
// most 5 times. shared/review-prompt.js holds the rule; the server holds the
// counts (review_prompt_* functions), so they follow the person to any device.
// The card is drawn only when the server says it counted the view, so a sixth
// can never be shown whatever this code decided. Any failure leaves it hidden.
function revRpc(name, body) {
  return new Promise(function(resolve) {
    sbAuthHeaders(function(err, headers) {
      if (err || !headers) { resolve(null); return; }
      fetch(SB_SUPA_URL + '/rest/v1/rpc/' + name, {
        method: 'POST',
        headers: { apikey: headers.apikey, Authorization: headers.Authorization, 'Content-Type': 'application/json' },
        body: JSON.stringify(body || {})
      }).then(function(r) {
        if (!r.ok) { console.warn('[Fibonax] Review request: ' + name + ' answered HTTP ' + r.status); return null; }
        return r.text().then(function(t) { try { return t ? JSON.parse(t) : null; } catch(e) { return null; } });
      }).then(resolve, function(e) {
        console.warn('[Fibonax] Review request: ' + name + ' failed', e);
        resolve(null);
      });
    });
  });
}
function showReviewPrompt() {
  var R = SBReviewPrompt;
  revRpc('review_prompt_status').then(function(body) {
    if (!R.shouldShow(R.readStatus(body))) return null;
    return revRpc('review_prompt_record_view');
  }).then(function(counted) {
    var card = gi('rev-card');
    if (counted !== true || !card) return;
    gi('rev-msg').textContent = R.MESSAGE;
    var go = gi('rev-go');
    go.textContent = R.REVIEW_LABEL;
    go.href = R.REVIEW_URL;
    go.setAttribute('aria-label', R.REVIEW_ARIA_LABEL);
    gi('rev-stop').textContent = R.STOP_LABEL;
    card.style.display = '';
  });
}
// The popup closes when the review tab takes focus, which can cut a request
// short, so the review link waits for the stop to be saved (1.5 s at most)
// before it opens the tab.
function stopReviewPrompt(reason) {
  var card = gi('rev-card'); if (card) card.style.display = 'none';
  return revRpc('review_prompt_stop', { p_reason: reason });
}
function openReviewPage() {
  var opened = false;
  function open() {
    if (opened) return;
    opened = true;
    var url = SBReviewPrompt.REVIEW_URL;
    try { chrome.tabs.create({ url: url }); }
    catch(e) { try { window.open(url, '_blank'); } catch(e2) {} }
  }
  stopReviewPrompt(SBReviewPrompt.STOP_REVIEWED).then(open);
  setTimeout(open, 1500);
}

// ── MODE SWITCHER ──────────────────────────────────────────────────
function setMode(m) {
  activeMode = m;
  var srow       = document.querySelector('.srow');
  var snipChips  = gi('snip-chips');
  var snipMain   = gi('snip-main');
  var pMain      = gi('prompt-main');
  var bMain      = gi('brain-main');
  var seg        = gi('mode-seg');
  var sq         = gi('sq');
  var tp         = gi('tp');
  var ptTrig     = triggerCfg.promptTrigger || '"""';

  expandedId = null; selIdx = -1; pSelIdx = -1; bSelIdx = -1;
  // The notice is per section, so switching tabs starts its list from the top
  // rather than landing on "4 of 2" from the section just left.
  inaIndex = 0;

  document.querySelectorAll('.mode-tab').forEach(function(t) {
    var on = t.dataset.mode === m;
    t.className = 'mode-tab' + (on ? ' on' : '');
    t.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  if (seg) { if (m === 'prompts') seg.classList.add('on-prompts'); else seg.classList.remove('on-prompts'); }
  if (seg) { if (m === 'brains') seg.classList.add('on-brains'); else seg.classList.remove('on-brains'); }

  renderLibStats();
  renderInactive();
  // Brains have no trigger, so the trigger example beside the search goes.
  if (tp) tp.style.display = m === 'brains' ? 'none' : '';
  if (bMain) bMain.className = 'p-main' + (m === 'brains' ? ' on' : '');

  if (m === 'prompts') {
    if (srow) srow.classList.add('pmode');
    if (snipChips) snipChips.style.display = 'none';
    if (snipMain) snipMain.style.display = 'none';
    if (pMain) pMain.className = 'p-main on';
    if (sq) sq.placeholder = 'Search prompts…';
    if (tp) tp.innerHTML = '<span class="isc-pfx">'+esc(ptTrig)+'</span>name';
    renderPrompts();
  } else if (m === 'brains') {
    if (srow) srow.classList.remove('pmode');
    if (snipChips) snipChips.style.display = 'none';
    if (snipMain) snipMain.style.display = 'none';
    if (pMain) pMain.className = 'p-main';
    if (sq) sq.placeholder = 'Search Brains…';
    if (!brainsLoaded) loadBrains();
    renderBrains();
  } else {
    if (srow) srow.classList.remove('pmode');
    if (snipChips) snipChips.style.display = '';
    if (snipMain) snipMain.style.display = '';
    if (pMain) pMain.className = 'p-main';
    if (sq) sq.placeholder = 'Search snippets…';
    if (tp) tp.innerHTML = '<span class="isc-pfx">'+esc(trig)+'</span>quoteEN';
    renderList();
  }
}

// SETTINGS — read-only trigger info + extension-local preferences. All
// management (snippets, folders, triggers, team sync) lives in the
// dashboard; the pane only mirrors state and hosts the two local prefs.
function openCfg(){
  applyTriggerCfgToInputs();
  renderRate();
  show('pane-cfg');
}

// FIBOTOKEN EXCHANGE RATE in Settings: read-only, drawn from
// shared/fibotoken-rate.js each time the pane opens, so the "on sale" line
// follows the clock. Rate details opens the rest in place.
function renderRate(){
  var root = gi('cfg-rate');
  if (!root) return;
  if (typeof SBFiboTokenRate === 'undefined') { root.style.display = 'none'; return; }
  var v = SBFiboTokenRate.view(Date.now());
  root.querySelectorAll('[data-rate]').forEach(function(n){ n.textContent = v[n.getAttribute('data-rate')]; });
  gi('rate-worth').textContent = v.worth;
  gi('rate-note').textContent = SBFiboTokenRate.DISCLAIMER;
  var packs = gi('rate-packs');
  packs.textContent = v.packsNote || '';
  packs.hidden = !v.packsNote;
}
function toggleRate(){
  var tog = gi('rate-tog');
  var more = gi('rate-more');
  var open = tog.getAttribute('aria-expanded') !== 'true';
  tog.setAttribute('aria-expanded', open ? 'true' : 'false');
  more.hidden = !open;
  if (open) more.scrollIntoView({ block: 'nearest' });
}
function openPricing(){
  var url = SBFiboTokenRate.PRICING_URL;
  try { chrome.tabs.create({ url: url }); }
  catch(e) { try { window.open(url, '_blank'); } catch(e2) {} }
}

// POMODORO TIMER: the pane and the header button ("focus" is its name inside
// the code). The background keeps the timer (background.js, sbFocusApply) and
// shared/focus-timer.js holds its rules; the popup draws the stored state and
// sends the background what was clicked.
var FOCUS_SELECTS = ['fo-work', 'fo-break', 'fo-sessions', 'fo-long', 'fo-detox'];
var focusState = null;
var focusActsKey = '';
var focusTickFor = 0;

// quiet: a tick the person did not ask for shows no toast when it fails.
function focusSend(action, quiet) {
  function failed(why) {
    console.error('[Fibonax] The Pomodoro timer did not answer:', why);
    if (!quiet) showToast('Could not reach the timer. Try again');
  }
  try {
    chrome.runtime.sendMessage({ type: 'sb_focus', action: action }, function(res) {
      var err = chrome.runtime.lastError;
      if (err) { failed(err.message); return; }
      if (!res || !res.ok) { failed('no answer'); return; }
      focusState = res.state;
      renderFocus();
    });
  } catch (e) {
    failed(e);
  }
}

function focusText(id, text) {
  var el = gi(id);
  if (el && el.textContent !== text) el.textContent = text;
}

function focusButtons(v) {
  return SBFocus.actions(v).map(function(a) {
    return '<button type="button" class="fo-btn' + (a.style ? ' ' + a.style : '') + '" data-act="' + a.act + '">' + a.text + '</button>';
  }).join('');
}

function renderFocus() {
  var now = Date.now();
  var v = SBFocus.view(focusState, now);

  // The header button shows the time while the timer runs.
  var label = SBFocus.pillText(v);
  var hb = gi('bfocus');
  if (hb) {
    focusText('fo-pill', label);
    gi('fo-pill').hidden = !label;
    hb.classList.toggle('on', !!label);
    hb.setAttribute('aria-label', label ? 'Pomodoro timer, ' + v.title + ', ' + v.clock + ' left' : 'Pomodoro timer');
  }

  // An alarm can fire a few seconds late: when this clock reaches zero, the
  // background is asked to move on, once per phase.
  if ((v.mode === 'work' || v.mode === 'break') && v.leftMs <= 0) {
    var endsAt = focusState && focusState.run ? focusState.run.endsAt : 0;
    if (endsAt && focusTickFor !== endsAt) {
      focusTickFor = endsAt;
      focusSend({ type: 'tick' }, true);
    }
  }

  var pane = gi('pane-focus');
  if (!pane || pane.className.indexOf('on') < 0) return;

  focusText('fo-phase', v.title);
  focusText('fo-clock', v.clock);
  focusText('fo-next', v.next);

  var key = v.mode + ':' + v.kind;
  if (key !== focusActsKey) {
    focusActsKey = key;
    gi('fo-acts').innerHTML = focusButtons(v);
    if (v.mode !== 'work') gi('fo-ask').hidden = true;
  }

  var warn = v.warnings.join(' ');
  focusText('fo-warn', warn);
  gi('fo-warn').hidden = !warn;
  focusText('fo-note', v.note || '');
  gi('fo-note').hidden = !v.note;

  var st = SBFocus.stats(focusState, now);
  focusText('fo-t-done', String(st.today.done));
  focusText('fo-t-extra', String(st.today.extra));
  focusText('fo-t-skip', String(st.today.skipped));
  focusText('fo-w-done', String(st.week.done));
  focusText('fo-w-extra', String(st.week.extra));
  focusText('fo-w-skip', String(st.week.skipped));
  focusText('fo-dilute', st.diluted ? SBFocus.DILUTION_NOTE : '');
  gi('fo-dilute').hidden = !st.diluted;

  // A control being changed keeps what the person picked until it is saved.
  FOCUS_SELECTS.forEach(function(id) {
    var sel = gi(id);
    if (sel && document.activeElement !== sel) sel.value = String(v.settings[sel.getAttribute('data-key')]);
  });
  var ch = gi('fo-chime');
  if (ch && document.activeElement !== ch) ch.checked = v.settings.chime;
  var au = gi('fo-auto');
  if (au && document.activeElement !== au) au.checked = v.settings.autoStart;
}

function openFocus(){
  show('pane-focus');
  focusActsKey = '';
  renderFocus();
}

function focusInit() {
  FOCUS_SELECTS.forEach(function(id) {
    var sel = gi(id);
    if (!sel) return;
    var key = sel.getAttribute('data-key');
    sel.innerHTML = SBFocus.OPTIONS[key].map(function(n) {
      return '<option value="' + n + '">' + SBFocus.optionLabel(key, n) + '</option>';
    }).join('');
    sel.addEventListener('change', function() {
      var patch = {};
      patch[key] = Number(sel.value);
      focusSend({ type: 'settings', settings: patch });
    });
  });
  on('fo-chime', 'change', function() {
    focusSend({ type: 'settings', settings: { chime: gi('fo-chime').checked } });
  });
  on('fo-auto', 'change', function() {
    focusSend({ type: 'settings', settings: { autoStart: gi('fo-auto').checked } });
  });

  chrome.storage.local.get(SBFocus.STORAGE_KEY, function(d) {
    if (chrome.runtime.lastError) {
      console.error('[Fibonax] Could not read the Pomodoro timer:', chrome.runtime.lastError.message);
      return;
    }
    focusState = d ? d[SBFocus.STORAGE_KEY] : null;
    renderFocus();
    // A phase that ended while nothing was looking moves on now.
    focusSend({ type: 'tick' }, true);
  });
  chrome.storage.local.get(SBFocus.PHOTO_KEY, function(d) {
    if (chrome.runtime.lastError) {
      console.error('[Fibonax] Could not read the detox day picture:', chrome.runtime.lastError.message);
      return;
    }
    focusSetPhotos(d ? d[SBFocus.PHOTO_KEY] : null);
  });
  chrome.storage.onChanged.addListener(function(changes, area) {
    if (area !== 'local') return;
    // Pictures saved in the picture tab show here without reopening the popup.
    if (changes[SBFocus.PHOTO_KEY]) focusSetPhotos(changes[SBFocus.PHOTO_KEY].newValue);
    if (!changes[SBFocus.STORAGE_KEY]) return;
    focusState = changes[SBFocus.STORAGE_KEY].newValue;
    renderFocus();
  });
  setInterval(renderFocus, 1000);
}

// DETOX DAY: the pictures the person loves, kept on this device, and the call
// that shows them as a carousel when they press Start on their detox day.
var focusPhotos = [];
var focusGallery = null;

function focusSetPhotos(stored) {
  focusPhotos = SBFocus.photoUrls(stored);
  var n = focusPhotos.length;
  var img = gi('fo-thumb-img');
  if (n) { img.src = focusPhotos[0]; img.hidden = false; }
  else { img.removeAttribute('src'); img.hidden = true; }
  gi('fo-thumb').classList.toggle('has', n > 0);
  focusText('fo-pic-count', n > 1 ? n + ' pictures, shown as a gallery' : n === 1 ? '1 picture' : '');
  gi('fo-pic-btn').textContent = n ? 'Manage pictures' : 'Add pictures';
}

// A page of its own: a file picker opened inside the popup can close the popup.
function openFocusPhotoPage() {
  try {
    chrome.tabs.create({ url: chrome.runtime.getURL('focus/photo.html') });
  } catch (e) {
    console.error('[Fibonax] Could not open the picture page:', e);
    showToast('Could not open the picture page. Try again');
  }
}

function openDetoxCall() {
  focusText('fo-call-t', SBFocus.detoxTitle(focusState));
  focusText('fo-call-line', SBFocus.DETOX_LINE);
  focusGallery = SBFocusCarousel.create(focusPhotos);
  if (focusGallery) gi('fo-call-gallery').appendChild(focusGallery.el);
  gi('fo-call-add').hidden = !!focusGallery;
  gi('pane-focus').inert = true;
  gi('fo-call').hidden = false;
  gi('fo-call-off').focus();
}

function closeDetoxCall() {
  if (focusGallery) { focusGallery.destroy(); focusGallery = null; }
  gi('fo-call').hidden = true;
  gi('pane-focus').inert = false;
  var start = gi('fo-acts').querySelector('[data-act="start"]');
  if (start) start.focus();
}

// Dashboard link — opens the Fibonax web app in a browser tab.
// Reuses an already-open dashboard tab (focuses it) instead of stacking duplicates,
// mirroring the context-menu behaviour in background.js.
var SB_DASHBOARD_HOME_URL = 'https://app.fibonax.com/';
function openDashboard(){
  try {
    chrome.tabs.query({ url: SB_DASHBOARD_HOME_URL + '*' }, function(tabs){
      if (tabs && tabs.length) {
        chrome.tabs.update(tabs[0].id, { active: true });
        if (tabs[0].windowId != null) chrome.windows.update(tabs[0].windowId, { focused: true });
      } else {
        chrome.tabs.create({ url: SB_DASHBOARD_HOME_URL });
      }
    });
  } catch(e) {
    try { chrome.tabs.create({ url: SB_DASHBOARD_HOME_URL }); } catch(e2) { window.open(SB_DASHBOARD_HOME_URL, '_blank'); }
  }
}

// Starter library — the empty Snippets, Prompts and Brains lists offer it.
// The dashboard page opens its library window when its address carries
// ?library (LibraryDialog), and sign-in keeps the address.
var SB_LIBRARY_PATHS = { snippets: '', prompts: 'prompts', brains: 'memory' };
function libraryLinkHtml(section){
  return '<br><button class="lib-link" type="button" data-library="'+section+'">Browse the starter library</button>';
}
function wireLibraryLink(el){
  var b = el.querySelector('[data-library]');
  if (!b) return;
  b.addEventListener('click', function(){
    var url = SB_DASHBOARD_HOME_URL + SB_LIBRARY_PATHS[b.getAttribute('data-library')] + '?library';
    try { chrome.tabs.create({ url: url }); }
    catch(e) { try { window.open(url, '_blank'); } catch(e2) {} }
  });
}

// WIRE EVENTS
function on(id,ev,fn){ var e=gi(id); if(e) e.addEventListener(ev,fn); }
on('bcfg','click',    openCfg);
on('bdash','click',   openDashboard);
on('bmanage','click', openDashboard);
on('rate-tog','click', toggleRate);
on('rate-go','click',  openPricing);
on('bbcfg','click',   function(){ show('pane-list'); refreshUI(); });
on('bfocus','click',  openFocus);
on('bbfocus','click', function(){ show('pane-list'); refreshUI(); });
on('fo-acts','click', function(e){
  var btn = e.target.closest('[data-act]');
  if (!btn) return;
  var act = btn.getAttribute('data-act');
  var ask = gi('fo-ask');
  if (act === 'ask') {
    ask.hidden = false;
    ask.querySelector('[data-min]').focus();
    return;
  }
  // Starting work on the detox day first shows the picture the person loves.
  if (act === 'start' && SBFocus.isDetoxDay(focusState, Date.now())) {
    openDetoxCall();
    return;
  }
  ask.hidden = true;
  focusSend({ type: act });
});
on('fo-ask','click', function(e){
  var btn = e.target.closest('button');
  if (!btn) return;
  gi('fo-ask').hidden = true;
  var minutes = Number(btn.getAttribute('data-min'));
  if (minutes) { focusSend({ type: 'extra', minutes: minutes }); return; }
  var back = gi('fo-acts').querySelector('[data-act="ask"]');
  if (back) back.focus();
});
on('fo-pic-btn','click', openFocusPhotoPage);
on('fo-call-add','click', openFocusPhotoPage);
on('fo-call-off','click', function(){ window.close(); });
on('fo-call-go','click', function(){
  closeDetoxCall();
  focusSend({ type: 'start' });
});
on('fo-call','keydown', function(e){
  if (e.key === 'Escape') { e.preventDefault(); closeDetoxCall(); }
});
on('brel','click', function(){
  if(brainsLoaded || activeMode==='brains') loadBrains();
  Promise.all([DB.loadAll(), DB.loadPrompts()]).then(function(results){
    loaded=true;
    var data=results[0]; var prmData=Array.isArray(results[1])?results[1]:[];
    prompts=prmData;
    if(data&&data.snippets&&data.snippets.length>0){ snips=data.snippets; if(data.folders&&data.folders.length>0) folders=data.folders; }
    syncSnippets();
    syncPrompts();
    refreshUI();
  });
  loadTeamLastUse();
});
on('wel-ok','click', dismissWelcome);
on('rev-go','click', function(e){ e.preventDefault(); openReviewPage(); });
on('rev-stop','click', function(){ stopReviewPrompt(SBReviewPrompt.STOP_DISMISSED); });
on('cfg-default-lang','change', function(e){ userPrefs.defaultLang = e.target.value; saveUserPrefs(); });
on('tcfg-saint','change', function(e){ saintOn = e.target.checked; SBSaintOfDay.saveEnabled(saintOn); showSaint(); });
// Interactive Steps switch in the Prompts tab.
if (gi('p-steps-on')) {
  SBInteractiveSteps.load(function(stored){ interactiveStepsOn = stored; gi('p-steps-on').checked = stored; });
  on('p-steps-on','change', function(e){ interactiveStepsOn = e.target.checked; SBInteractiveSteps.save(interactiveStepsOn); });
}

// Mode tabs
document.querySelectorAll('.mode-tab').forEach(function(tab){
  tab.addEventListener('click', function(){ setMode(tab.dataset.mode); });
});

// SEARCH WINDOW ("Search or ask")
// The search bar no longer takes the typing itself. A click on it, Ctrl+K, or
// the first letter typed while it has focus opens the search window every
// surface shares (shared/command-palette.js), with that letter already in it:
// "open the popup, type, Enter" needs no click, as before. The window looks
// across snippets, prompts and Brains at once; this block hands it the popup's
// library and says what "open" means here.
var searchWindow = null;
var searchRecents = null, searchRecentsFor = null;
var searchMeta = null, searchMetaAsked = false;
var searchItemsCache = null;

function searchPerson(id){
  if(!id) return '';
  if(id===SB_CURRENT_USER_ID) return 'You';
  return (searchMeta && searchMeta.names[id]) || 'Teammate';
}
function searchFolderName(id){
  for(var i=0;i<folders.length;i++){ if(folders[i].id===id) return folders[i].name||''; }
  return '';
}
function searchWhen(iso){
  var at=iso ? Date.parse(iso) : NaN;
  return isFinite(at) ? at : 0;
}
function searchLabelsOf(kind,id){
  return (searchMeta && searchMeta[kind][id]) || [];
}
function searchOnce(values){
  var out=[];
  values.forEach(function(v){ if(v && out.indexOf(v)<0) out.push(v); });
  return out;
}

// The library as the rows the window lists. A snippet in several languages is
// one row, found by the text of any of them, as it is one row in the list.
function searchItems(){
  if(searchItemsCache) return searchItemsCache;
  var out=[];
  groupSnips(snips).forEach(function(g){
    var s=g.master, text=[], keywords=[], labels=[], edited=0;
    // The notes first, so a search that finds one shows that line (see asset-search.js).
    g.rows.forEach(function(r){ if(r.usage_description) text.push(r.usage_description); });
    g.rows.forEach(function(r){
      text.push(r.body||'');
      for(var k in r.bodies){ if(typeof r.bodies[k]==='string') text.push(r.bodies[k]); }
      keywords=keywords.concat(r.alternative_queries||[]);
      labels=labels.concat(searchLabelsOf('snippetLabels', r.id));
      edited=Math.max(edited, searchWhen(r.updated_at));
    });
    out.push({
      key:'snippet:'+s.id, kind:'snippet', id:s.id, spaceId:null,
      title:String(s.title||'').replace(/\s*(EN|ES|IT|FR)$/,''),
      shortcut:s.shortcut ? trig+shortWord(s.shortcut) : '',
      place:searchFolderName(s.folder), placeKey:s.folder ? 'folder:'+s.folder : '',
      byName:searchPerson(s.user_id), edited:edited,
      labels:searchOnce(labels), keywords:searchOnce(keywords), text:searchOnce(text)
    });
  });
  prompts.forEach(function(p){
    out.push({
      key:'prompt:'+p.id, kind:'prompt', id:p.id, spaceId:null,
      title:p.name||'', shortcut:p.shortcut||'',
      place:searchFolderName(p.folder_id), placeKey:p.folder_id ? 'folder:'+p.folder_id : '',
      byName:searchPerson(p.user_id), edited:searchWhen(p.updated_at),
      labels:searchLabelsOf('promptLabels', p.id),
      keywords:p.intent_category ? [p.intent_category] : [], text:searchOnce([p.usage_description||'', SBMemoryPack.labelPrompt(p.content)])
    });
  });
  brains.forEach(function(b){
    out.push({
      key:'brain:'+b.id, kind:'brain', id:b.id, spaceId:null,
      title:b.name||'Brain', shortcut:'', place:'', placeKey:'brain:'+b.id,
      byName:searchPerson(b.user_id), edited:searchWhen(b.updated_at),
      labels:[], keywords:[], text:[b.description||'']
    });
  });
  brainItems.forEach(function(it){
    var b=findBrain(it.space_id); if(!b) return;
    out.push({
      key:'item:'+it.id, kind:'item', id:it.id, spaceId:it.space_id,
      title:it.name||'Untitled', shortcut:'', place:b.name||'Brain', placeKey:'brain:'+it.space_id,
      byName:searchPerson(it.user_id), edited:searchWhen(it.updated_at),
      labels:[], keywords:[], text:[it.summary||'', it.body||'']
    });
  });
  searchItemsCache=out;
  return out;
}

// What was opened lately, kept on this computer, one list per account.
function searchRecentStore(){
  if(!window.SBRecents) return null;
  if(!searchRecents || searchRecentsFor!==SB_CURRENT_USER_ID){
    searchRecentsFor=SB_CURRENT_USER_ID;
    searchRecents=SBRecents.open(SBRecents.chromeStore('sb_recents_'+(SB_CURRENT_USER_ID||'guest')));
  }
  return searchRecents;
}
function searchNote(key){
  var store=searchRecentStore();
  if(store) store.record(key);
}

// The item's own page on the dashboard, in a new tab: the links the Review
// button of the unused-item notice uses.
function searchOpenInDashboard(item){
  var id=encodeURIComponent(item.id);
  var url=item.kind==='snippet' ? SB_DASHBOARD_HOME_URL+'?snippet='+id
    : item.kind==='prompt' ? SB_DASHBOARD_HOME_URL+'prompts?prompt='+id
    : item.kind==='brain' ? SB_DASHBOARD_HOME_URL+'memory/'+id
    : SB_DASHBOARD_HOME_URL+'memory/'+encodeURIComponent(item.spaceId)+'?item='+id;
  try { chrome.tabs.create({ url: url }); }
  catch(e) {
    try { window.open(url, '_blank'); }
    catch(e2) { console.error('[Fibonax] Could not open the dashboard:', e2); showToast('Could not open the dashboard'); }
  }
}

// Opening means what a click on that row means in its own tab: a snippet shows
// its detail with the fill form, a prompt or a Brain item is copied, a Brain
// opens.
function searchOpen(item, secondary){
  if(secondary){ searchOpenInDashboard(item); return; }
  if(item.kind==='snippet'){
    if(activeMode!=='snippets') setMode('snippets');
    var s=null;
    for(var i=0;i<snips.length;i++){ if(snips[i].id===item.id){ s=snips[i]; break; } }
    // A folder chip that does not hold it would leave the row off the list.
    if(s && !inFolderSubtree(s.folder, selFolder)){ selFolder='ALL'; renderFolders(); }
    if(expandedId!==item.id) toggleDetail(item.id); else reSel(item.id);
  } else if(item.kind==='prompt'){
    if(activeMode!=='prompts') setMode('prompts');
    copyPrompt(item.id);
  } else if(item.kind==='brain'){
    if(activeMode!=='brains') setMode('brains');
    openBrain(item.id);
  } else {
    if(activeMode!=='brains') setMode('brains');
    openBrain(item.spaceId);
    copyBrainItem(item.id);
  }
}

// The first time the window opens it asks for what it lists beyond the tab in
// view: the Brains (loaded with their own tab otherwise), and the teammates
// and labels its chips offer.
function searchOpened(){
  if(!brainsLoaded) loadBrains();
  if(searchMetaAsked) return;
  searchMetaAsked=true;
  DB.loadSearchMeta().then(function(meta){
    searchMeta=meta;
    searchItemsCache=null;
    if(searchWindow) searchWindow.refresh();
  });
}

function openSearchWindow(text){
  if(!window.SBCommandPalette || !window.SBRecents) return;
  // Another account signed in since it was built: its recents are not this one's.
  if(searchWindow && searchRecentsFor!==SB_CURRENT_USER_ID){ searchWindow.destroy(); searchWindow=null; }
  if(!searchWindow){
    searchWindow=SBCommandPalette.create({
      name:'sb-search',
      items:searchItems,
      loading:function(){ return !loaded && !snips.length; },
      recents:searchRecentStore(),
      secondaryLabel:'Open in dashboard',
      onOpen:searchOpen,
      onToggle:function(open){ if(open) searchOpened(); },
      trigger:function(){ return gi('sq'); }
    });
  }
  searchWindow.open(text||'');
}

on('sq','click', function(){ openSearchWindow(''); });
// Pasting into the bar searches for what was pasted.
on('sq','paste', function(e){
  var data=e.clipboardData||window.clipboardData;
  var text=data ? String(data.getData('text')||'') : '';
  e.preventDefault();
  openSearchWindow(text.replace(/\s+/g,' ').replace(/^ | $/g,''));
});

// ── KEYBOARD NAVIGATION (popup only, guarded by #pane-list) ─────────────
function listRows(){ var el=gi('list'); return el?Array.prototype.slice.call(el.querySelectorAll('.item')):[]; }
function setSel(i){
  var rows=listRows(); if(!rows.length){ selIdx=-1; return; }
  if(i<0)i=0; if(i>=rows.length)i=rows.length-1; selIdx=i;
  rows.forEach(function(r,idx){ if(idx===selIdx) r.classList.add('sel'); else r.classList.remove('sel'); });
  try{ rows[selIdx].scrollIntoView({block:'nearest'}); }catch(e){}
}
function reSel(id){ var rows=listRows(); for(var i=0;i<rows.length;i++){ if(rows[i].dataset.id===id){ setSel(i); return; } } }
function pRows(){ var el=gi('plist'); return el?Array.prototype.slice.call(el.querySelectorAll('.p-item')):[]; }
function setPSel(i){
  var rows=pRows(); if(!rows.length){ pSelIdx=-1; return; }
  if(i<0)i=0; if(i>=rows.length)i=rows.length-1; pSelIdx=i;
  rows.forEach(function(r,idx){ if(idx===pSelIdx) r.classList.add('sel'); else r.classList.remove('sel'); });
  try{ rows[pSelIdx].scrollIntoView({block:'nearest'}); }catch(e){}
}
function bRows(){ var el=gi('blist'); return el?Array.prototype.slice.call(el.querySelectorAll('.p-item')):[]; }
function setBSel(i){
  var rows=bRows(); if(!rows.length){ bSelIdx=-1; return; }
  if(i<0)i=0; if(i>=rows.length)i=rows.length-1; bSelIdx=i;
  rows.forEach(function(r,idx){ if(idx===bSelIdx) r.classList.add('sel'); else r.classList.remove('sel'); });
  try{ rows[bSelIdx].scrollIntoView({block:'nearest'}); }catch(e){}
}
document.addEventListener('keydown', function(e){
  var pane=gi('pane-list'); if(!pane || pane.className.indexOf('on')<0) return;
  var gate=gi('sb-auth'); if(gate && gate.classList.contains('on')) return;
  var cl=gi('cl-bg'); if(cl && cl.classList.contains('on')){ if(e.key==='Escape') closeChangelog(); return; }
  var sq=gi('sq'); var k=e.key;

  // Editing a fill-form field or the Link box above it → leave every key to the
  // input (no list nav): a "/" in a pasted link must not jump to search.
  var ae=document.activeElement;
  if(ae && ae.closest && (ae.closest('.d-fields') || ae.closest('.d-link'))) return;

  if(k==='/' && document.activeElement!==sq){ if(sq){ e.preventDefault(); sq.focus(); } return; }

  // The search window: Ctrl+K from anywhere on the list, or the first letter
  // typed while the search bar has focus, which goes into the window with it.
  if((e.ctrlKey||e.metaKey) && String(k).toLowerCase()==='k'){ e.preventDefault(); openSearchWindow(''); return; }
  if(ae===sq && String(k).length===1 && k!==' ' && !e.ctrlKey && !e.metaKey && !e.altKey){ e.preventDefault(); openSearchWindow(k); return; }

  // A focused button keeps its own Enter: the row's Copy or Fill in, and the
  // buttons in an open snippet, each do what they say once, not twice.
  if(k==='Enter' && ae && ae.tagName==='BUTTON') return;

  if(activeMode==='prompts'){
    if(k==='ArrowDown'){ e.preventDefault(); setPSel(pSelIdx+1); }
    else if(k==='ArrowUp'){ e.preventDefault(); setPSel(pSelIdx-1); }
    else if(k==='Enter'){ if(pSelIdx<0 && pRows().length) setPSel(0); var pr=pRows()[pSelIdx]; if(pr){ e.preventDefault(); copyPrompt(pr.dataset.pid); } }
    else if(k==='Escape' && expandedId){ e.preventDefault(); closePromptForm(); }
    return;
  }

  // Brains: Enter opens a Brain or copies an item; Escape steps back to the
  // list of Brains. A focused button keeps its own Enter.
  if(activeMode==='brains'){
    if(k==='ArrowDown'){ e.preventDefault(); setBSel(bSelIdx+1); }
    else if(k==='ArrowUp'){ e.preventDefault(); setBSel(bSelIdx-1); }
    else if(k==='Enter' && !(ae && ae.tagName==='BUTTON')){ if(bSelIdx<0 && bRows().length) setBSel(0); var br=bRows()[bSelIdx]; if(br){ e.preventDefault(); activateBrainRow(br); } }
    else if(k==='Escape' && openBrainId){ e.preventDefault(); closeBrain(); }
    return;
  }

  if(k==='ArrowDown'){ e.preventDefault(); setSel(selIdx+1); }
  else if(k==='ArrowUp'){ e.preventDefault(); setSel(selIdx-1); }
  else if(k==='Enter'){
    if(selIdx<0 && listRows().length) setSel(0);
    var row=listRows()[selIdx];
    if(row){ e.preventDefault(); if(expandedId===row.dataset.id) copyDetailPrimary(row.dataset.id); else toggleDetail(row.dataset.id); }
  }
  else if(k==='ArrowRight' && selIdx>=0){
    var rr=listRows()[selIdx]; if(rr && expandedId!==rr.dataset.id){ e.preventDefault(); toggleDetail(rr.dataset.id); }
  }
  else if(k==='ArrowLeft' && expandedId){ e.preventDefault(); toggleDetail(expandedId); }
  else if(k==='Escape' && expandedId){ e.preventDefault(); toggleDetail(expandedId); }
});

// ── SANTO DEL GIORNO + DAYS TO CHRISTMAS (footer) ──────────────────
// The rules live in shared/saint-of-day.js, with a dashboard copy pinned by
// scripts/check-saint-of-day.js. The saint comes from the saint-of-the-day
// server function, kept on this device for the day and shown only while the
// Settings switch is on. The Christmas line is plain date arithmetic: no
// network, no switch, always shown.
var saintOn = true;

function renderXmas() {
  var el = gi('xmas');
  if (el) el.textContent = SBSaintOfDay.christmasLabel(SBSaintOfDay.daysToChristmas(Date.now()));
}

// textContent only: the name came over the network. null hides the line and
// the divider that sits between it and the Christmas line.
function renderSaint(name) {
  var el = gi('saint');
  if (!el) return;
  el.textContent = name ? SBSaintOfDay.label(name) : '';
  el.hidden = !name;
  var sep = gi('saint-sep');
  if (sep) sep.hidden = !name;
}

// Asks the server function. Any answer that is not a usable saint leaves the
// line hidden, quietly: it is a courtesy, and an error bar over it would be
// worse than its absence. The function logs why on its side.
function fetchSaint() {
  sbAuthHeaders(function(err, headers) {
    if (err || !headers) return;
    var ctl = new AbortController();
    var timer = setTimeout(function() { ctl.abort(); }, 8000);
    fetch(SB_SUPA_URL + '/functions/v1/' + SBSaintOfDay.FUNCTION_NAME, {
      method: 'POST',
      signal: ctl.signal,
      headers: { apikey: headers.apikey, Authorization: headers.Authorization, 'Content-Type': 'application/json' },
      body: '{}'
    }).then(function(r) {
      return r.ok ? r.json() : null;
    }).then(function(body) {
      clearTimeout(timer);
      var reading = SBSaintOfDay.readResponse(body);
      if (!reading) { renderSaint(null); return; }
      SBSaintOfDay.saveCache(SBSaintOfDay.makeEntry(reading, Date.now()));
      if (saintOn) renderSaint(reading.name);
    }).catch(function() {
      clearTimeout(timer);
      renderSaint(null);
    });
  });
}

// A saint kept on this device is shown at once and costs no request. One that
// is no longer today's is never shown while the new one loads.
function showSaint() {
  if (!saintOn) { renderSaint(null); return; }
  SBSaintOfDay.loadCache(function(entry) {
    if (entry && SBSaintOfDay.isFresh(entry, Date.now())) { renderSaint(entry.name); return; }
    renderSaint(null);
    fetchSaint();
  });
}

// Changelog events — version bar AND changelog modal are rendered AFTER this <script>
// tag in popup.html, so we wait for DOM ready before binding (otherwise gi() returns null).
document.addEventListener('DOMContentLoaded', function() {
  var v = document.getElementById('ver-btn');
  if (v) {
    v.textContent = 'v' + chrome.runtime.getManifest().version;
    v.addEventListener('click', openChangelog);
  }
  renderXmas();
  var clx = document.getElementById('cl-x');
  if (clx) clx.addEventListener('click', closeChangelog);
  var clbg = document.getElementById('cl-bg');
  if (clbg) clbg.addEventListener('click', function(e){ if(e.target===clbg) closeChangelog(); });
});


// GROUPING for extension list — one row per snippet, translations folded in.
function groupSnips(arr) {
  return SBSnippetStats.index(arr).groups;
}

// LANGUAGE VARIANT SYSTEM v2.4
var LANGS = ['EN','ES','IT','FR'];

// Languages embedded in a single row's `bodies` map (dashboard model). Returns
// lang -> a synthetic variant view backed by the same row, with `body` set to
// the per-language content so the editor tabs, language picker and expansion
// can treat it like a standalone variant. Empty strings are ignored.
function bodyVariants(snip){
  var out = {};
  var b = snip && snip.bodies;
  if(!b || typeof b !== 'object') return out;
  LANGS.forEach(function(l){
    var txt = b[l];
    if(typeof txt !== 'string' || !txt.trim()) return;
    var view = {}; for(var k in snip) view[k] = snip[k];
    view.lang = l; view.body = txt;
    out[l] = view;
  });
  return out;
}

function findVariants(snip){
  if(!snip) return {};
  var v = {};
  var g = SBSnippetStats.groupFor(snips, snip);
  var rows = g ? g.rows : [snip];
  // First row per language wins, then the snippet being viewed reclaims its own
  // language — opening a row must always show that row's body.
  rows.forEach(function(s){ if(!v[s.lang]) v[s.lang]=s; });
  v[snip.lang] = snip;
  // Dashboard single-row model: surface languages embedded in the bodies map.
  // Real sibling rows (legacy lang_group_id model) take precedence when both
  // exist. Every row in the group is expanded, not just the one being viewed:
  // a group can hold sibling rows for ES/IT while EN lives only inside another
  // row's bodies, and reading one row's map dropped that language from the
  // editor tabs and the language picker.
  rows.forEach(function(r){
    var emb = bodyVariants(r);
    Object.keys(emb).forEach(function(l){ if(!v[l]) v[l] = emb[l]; });
  });
  return v;
}

function showToast(msg){
  var t=gi('toast');
  if(!t){
    t=document.createElement('div'); t.id='toast';
    t.setAttribute('role','status'); t.setAttribute('aria-live','polite');
    t.style.cssText='position:fixed;bottom:68px;left:50%;transform:translateX(-50%);background:var(--sb-toast-bg);color:#fff;padding:8px 16px;border-radius:9999px;font-size:12px;font-weight:600;z-index:9999;opacity:0;transition:opacity var(--sb-dur-slow);box-shadow:var(--sb-shadow-lg);pointer-events:none;white-space:nowrap';
    document.body.appendChild(t);
  }
  t.textContent=msg; t.style.opacity='1';
  clearTimeout(t._to); t._to=setTimeout(function(){ t.style.opacity='0'; },1800);
}


// ── AUTH GATE (AUTH-EXT-001 phase A) ──────────────────────────────
// The extension signs in only through the dashboard (AUTH-EXT-002). Sign-in
// emails and passwords are guarded by a Cloudflare Turnstile check, which a
// Manifest V3 popup cannot load, so the old email-code box here was retired.
var SB_DASHBOARD_LINK_URL = 'https://app.fibonax.com/extension-link';

(function initAuthGate() {
  var gate    = document.getElementById('sb-auth');
  var ssoBtn  = document.getElementById('sb-auth-sso-btn');
  var msgEl   = document.getElementById('sb-auth-msg');
  if (!gate || !ssoBtn) return;

  var booted = false;

  // A code box left half way by an older version has nothing to resume now.
  chrome.storage.local.remove('sb_otp_pending');

  function setMsg(text, ok) {
    msgEl.textContent = text || '';
    msgEl.className = 'sb-auth-msg' + (ok ? ' ok' : '');
  }

  function showGate() {
    gate.classList.add('on');
    setMsg('');
  }

  function hideGate() {
    gate.classList.remove('on');
  }

  function bootOnce(session) {
    SB_CURRENT_USER_ID = session.user_id;
    applyPopupGreeting(session);
    var emailLabel = document.getElementById('sb-signed-as');
    if (emailLabel && session.email) emailLabel.textContent = 'Signed in as ' + session.email;
    var signOutBtn = document.getElementById('sb-signout-btn');
    if (signOutBtn && !signOutBtn._wired) {
      signOutBtn._wired = true;
      signOutBtn.addEventListener('click', function() { window.sbSignOut(); });
    }
    if (!booted) { booted = true; boot(); }
    // Runs after a session exists, because the capture card reads memory_spaces
    // and writes through the user's own JWT. Self-guarding: it hides itself on
    // any page that is not a supported chat thread.
    try { if (window.sbInitChatCapture) window.sbInitChatCapture(); } catch(e) {}
  }

  // ── SSO via dashboard (AUTH-EXT-002) ────────────────────────────
  ssoBtn.addEventListener('click', function() {
    try { chrome.tabs.create({ url: SB_DASHBOARD_LINK_URL }); } catch(e) { window.open(SB_DASHBOARD_LINK_URL, '_blank'); }
    setMsg('Finish signing in on the dashboard tab. This window signs in by itself.', true);
  });

  // React to a session that arrives via SSO handoff (background.js stores it).
  chrome.storage.onChanged.addListener(function(changes, area) {
    if (area !== 'local' || !changes.sb_session) return;
    var next = changes.sb_session.newValue;
    if (next && next.access_token && !booted) {
      chrome.storage.local.set({ sb_remember_until: Math.floor(Date.now() / 1000) + 30 * 24 * 60 * 60 });
      hideGate();
      bootOnce(next);
    }
  });

  // Initial check: if a session exists already, skip the gate.
  sbGetSession(function(session) {
    if (session && session.access_token) {
      hideGate();
      bootOnce(session);
      // Async liveness check: if this session was revoked from the dashboard
      // (Settings → Security), drop back to the sign-in gate immediately.
      sbCheckSessionAlive(function(alive) {
        if (!alive) window.sbSignOut();
      });
    }
    else { showGate(); }
  });

  // Expose a sign-out hook for the existing settings menu to call.
  window.sbSignOut = function() {
    sbClearSession(function() {
      booted = false;
      SB_CURRENT_USER_ID = null;
      // Clear in-memory snippet cache so the next sign-in shows the new user's data.
      try { snips = []; folders = []; refreshUI(); } catch(e) {}
      showGate();
    });
  };
})();

// ── SAVE THIS CHAT ────────────────────────────────────────────────────────────
//
// Captures the conversation on the active tab and stores it as memory items.
//
// Why this lives in the popup, given popup.js is the read-only launcher: the
// v2.87.0 refactor moved snippet and folder MANAGEMENT to the dashboard, which
// could own it because the dashboard can reach the same rows. Capture is not
// management and has no such option. Only the extension can see your ChatGPT
// tab, so this is the one surface where the action is possible at all.
(function() {
  'use strict';

  // Chunks are written one at a time, not in parallel. memory_save_shard takes
  // a FOR UPDATE lock and assigns version numbers, and concurrent writes of
  // parts of one transcript would race for no gain on a handful of rows.
  //
  // ⚠ supaFetch RESOLVES ON HTTP ERRORS. It logs the body and resolves with the
  // Response either way, so the status has to be checked explicitly here or a
  // rejected write reports success.
  function saveSequentially(items, index, done) {
    if (index >= items.length) { done(null, items.length); return; }
    supaFetch('rpc/memory_save_shard', 'POST', items[index], '')
      .then(function(r) {
        if (!r || !r.ok) { done(new Error('http_' + (r && r.status)), index); return; }
        saveSequentially(items, index + 1, done);
      })
      .catch(function(err) { done(err, index); });
  }

  // Save this page, at the top of the Brains tab. The page reads itself and
  // shows its own Save to Brain card, so this only asks for it and gets out of
  // the way. Opened from inside a Brain, that Brain comes preselected.
  function initPageSave(tab) {
    var card = document.getElementById('page-card');
    var btn  = document.getElementById('page-save');
    if (!card || !btn || card._wired) return;
    card._wired = true;
    document.getElementById('page-meta').textContent = tab.title || '';
    card.style.display = '';
    btn.addEventListener('click', function() {
      btn.disabled = true;
      chrome.tabs.sendMessage(tab.id, { type: 'SB_SAVE_PAGE', spaceId: openBrainId }, function(res) {
        if (!chrome.runtime.lastError && res && res.ok) { window.close(); return; }
        btn.disabled = false;
        document.getElementById('page-note').textContent =
          'Could not read this page. Reload it and try again.';
        document.getElementById('page-note').className = 'cap-note err';
      });
    });
  }

  function initCapture() {
    var card = document.getElementById('cap-card');
    if (!card || card._wired) return;

    var metaEl  = document.getElementById('cap-meta');
    var selEl   = document.getElementById('cap-space');
    var saveEl  = document.getElementById('cap-save');
    var noteEl  = document.getElementById('cap-note');
    if (!metaEl || !selEl || !saveEl || !noteEl) return;

    function note(text, isError) {
      noteEl.textContent = text || '';
      noteEl.className = 'cap-note' + (isError ? ' err' : '');
    }

    chrome.tabs.query({ active: true, currentWindow: true }, function(tabs) {
      var tab = tabs && tabs[0];
      // id < 0 is the shim's synthetic tab: no page to talk to.
      if (!tab || typeof tab.id !== 'number' || tab.id < 0) return;

      chrome.tabs.sendMessage(tab.id, { type: 'SB_CAPTURE_CHAT' }, function(res) {
        // Not a supported chat, no thread on screen, or no content script here.
        // In every case this card stays hidden; a page that did answer can be
        // saved whole instead.
        if (chrome.runtime.lastError || !res) return;
        if (!res.ok || !res.data) { initPageSave(tab); return; }

        var meta   = res.data.meta;
        var blocks = res.data.blocks || [];
        if (!blocks.length) return;

        card._wired = true;
        card.style.display = '';
        metaEl.textContent = meta.host + ' · ' + meta.turns.length + ' messages';
        metaEl.title = meta.title;

        // A Brain chosen by hand is never moved, even by an answer still on
        // its way.
        var picked = false;
        selEl.addEventListener('change', function() {
          picked = true;
          note('');
        });

        // The Brains, with each one's description and every item's name and
        // summary: the list Save to Brain offers too, and the words the Brain
        // suggestion reads. Both capture paths ask the background for it.
        chrome.runtime.sendMessage({ type: 'memory_spaces' }, function(res) {
          if (chrome.runtime.lastError || !res || !res.ok) {
            saveEl.disabled = true;
            note('Could not load your Brains.', true);
            return;
          }
          var spaces = res.rows || [];
          if (!spaces.length) {
            selEl.style.display = 'none';
            saveEl.disabled = true;
            note('Create a Brain in the dashboard first.');
            return;
          }
          selEl.innerHTML = '';
          for (var i = 0; i < spaces.length; i++) {
            var opt = document.createElement('option');
            opt.value = spaces[i].id;
            opt.textContent = spaces[i].name;
            selEl.appendChild(opt);
          }

          // The Brain the conversation's words suggest (its title, then what
          // was said, without the speakers' names), else the last one a
          // capture went to, else the default: the rule Save to Brain and the
          // phone follow, from the same module.
          var chunker = window.SBMemoryChunk;
          if (!chunker) return;
          var said = meta.turns.map(function(turn) { return turn.text; }).join('\n\n');
          var hint = chunker.suggestBrain(meta.title + '\n\n' + said, spaces, res.items || []);
          chunker.loadLastBrain(function(last) {
            // Chosen by hand, or already saving: the Brain is settled.
            if (picked || saveEl.disabled) return;
            var id = chunker.pickBrain(hint, last, spaces);
            if (id) selEl.value = id;
            note(hint.note);
          });
        });

        saveEl.addEventListener('click', function() {
          if (saveEl.disabled) return;
          var spaceId = selEl.value;
          if (!spaceId) return;

          var chunker = window.SBMemoryChunk;
          if (!chunker) { note('Chunker unavailable.', true); return; }

          var packed = chunker.chunkBlocks(blocks);
          var parts  = packed.chunks;
          if (!parts.length) { note('Nothing to save.', true); return; }

          // Names are unique per user among live rows, so a bare title collides
          // the second time the same chat is saved. The moment of the save, in
          // the rule every capture shares, keeps re-saving a conversation an
          // append rather than an error.
          var when = new Date();
          chunker.saveLastBrain(spaceId);

          var payloads = [];
          for (var i = 0; i < parts.length; i++) {
            payloads.push({
              p_shard_id: null,
              p_name: chunker.captureName(meta.title, when, i + 1, parts.length),
              p_summary: (meta.host + ' conversation, ' + meta.turns.length + ' messages').slice(0, 280),
              p_body: parts[i],
              p_editor_display: 'Extension',
              p_space_id: spaceId,
              p_kind: 'conversation',
              // The source URL is the one piece of provenance worth keeping:
              // it is how someone gets back to the original thread later.
              p_metadata: { source_url: meta.url, host: meta.host, part: i + 1, parts: parts.length },
              p_pinned: false,
              p_priority: 0,
              p_edit_note: null,
              p_surface: 'extension'
            });
          }

          saveEl.disabled = true;
          saveEl.textContent = 'Saving…';
          note('');

          saveSequentially(payloads, 0, function(err, count) {
            if (err) {
              saveEl.disabled = false;
              saveEl.textContent = 'Save';
              note(count > 0 ? 'Saved ' + count + ' of ' + payloads.length + ', then failed.'
                             : 'Could not save this chat.', true);
              return;
            }
            saveEl.textContent = 'Saved';
            var detail = payloads.length > 1 ? ' as ' + payloads.length + ' items' : '';
            note('Saved to Brain' + detail +
                 (packed.forced ? '. ' + packed.forced + ' long message(s) were split mid-paragraph.' : '.'));
          });
        });
      });
    });
  }

  window.sbInitChatCapture = initCapture;
})();
