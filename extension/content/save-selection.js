// SAVE TO BRAIN — turns highlighted text, or the whole page, into memory items.
//
// Two ways in, one card: "Save selection to Fibonax" (SB_SAVE_SELECTION) and
// "Save page to Fibonax" (SB_SAVE_PAGE), which page-clip.js reads.
//
// The third capture path, beside chat-capture.js (a whole AI conversation, via
// the popup) and the dashboard's own editor. This one is the cheapest of the
// three and the one that has to work everywhere, so it assumes nothing about
// the page: no adapter list, no per-host selectors, just whatever the user
// highlighted.
//
// WHY THE PAGE READS ITS OWN SELECTION. The background worker could pass
// info.selectionText from the click, and that is what the obvious version of
// this does. Chrome truncates that string. The result is a clipping that looks
// complete, is not, and gives the user no signal that the tail went missing —
// so the worker sends the click and this reads window.getSelection() in full,
// keeping its own text only as a fallback for the case where the selection is
// already gone.
//
// WHY THE WORKER DOES THE WRITING. A content script shares the page's world.
// Handing it the user's session would put a memory-write credential on every
// site they visit. Everything that touches Supabase goes through a message.
(function (root) {
  'use strict';

  var doc = root.document;

  var CARD_ID = 'sb-save-sel';
  var BD_ID   = 'sb-save-sel-bd';
  var CSS_ID  = 'sb-save-sel-css';

  var BRAND = '#1B4FD8';

  function ask(type, payload, cb) {
    try {
      chrome.runtime.sendMessage(Object.assign({ type: type }, payload || {}), function (res) {
        if (chrome.runtime.lastError || !res || !res.ok) { cb(new Error('unavailable')); return; }
        cb(null, res);
      });
    } catch (e) { cb(e); }
  }

  function injectCss() {
    if (doc.getElementById(CSS_ID)) return;
    var s = doc.createElement('style');
    s.id = CSS_ID;
    // Self-contained on purpose. content.js injects a keyframe of its own, but
    // borrowing it would make this file break the day that block is renamed.
    s.textContent =
      '@keyframes sbSaveSelIn{0%{opacity:0;transform:translate(-50%,-50%) scale(.75)}' +
      '100%{opacity:1;transform:translate(-50%,-50%) scale(1)}}';
    doc.head.appendChild(s);
  }

  function close() {
    [CARD_ID, BD_ID].forEach(function (id) {
      var el = doc.getElementById(id);
      if (el) el.remove();
    });
    doc.removeEventListener('keydown', onKey, true);
  }

  function onKey(e) {
    if (e.key === 'Escape') { e.stopPropagation(); close(); }
  }

  /** One line of plain text, for the summary and the preview. */
  function flatten(text) {
    return String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
  }

  function el(tag, style, text) {
    var node = doc.createElement(tag);
    if (style) node.style.cssText = style;
    // textContent throughout: every string here comes off the page, and this is
    // the only file in the extension that puts page text into its own DOM.
    if (text != null) node.textContent = text;
    return node;
  }

  function button(label, primary) {
    return el('button',
      'flex:1;padding:9px 14px;border-radius:9px;font-size:13px;font-weight:700;' +
      'cursor:pointer;font-family:inherit;border:' +
      (primary ? 'none;background:' + BRAND + ';color:#fff' : '1.5px solid #E4E4E7;background:#fff;color:#52525B'),
      label);
  }

  /** The highlighted text, as the card takes it. */
  function selectionClip(text) {
    // A page served from a file, a data: URL or a sandboxed frame has no
    // hostname, so neither the label nor the metadata can assume one.
    var host = location.hostname || '';
    return {
      title: flatten(doc.title) || host || 'Untitled page',
      host: host,
      // A data: URL carries the whole document in location.href. Provenance is
      // worth keeping; a megabyte of it inside a jsonb column is not.
      source: location.href.slice(0, 2048),
      text: text,
      preview: text,
      failed: 'Could not save this selection.',
      pack: function (chunker) {
        var packed = chunker.chunkText(text);
        return {
          forced: packed.forced,
          items: packed.chunks.map(function (body) {
            return { body: body, summary: chunker.captureSummary(body) };
          })
        };
      }
    };
  }

  /** The whole page, as the card takes it. An empty `text` means none was found. */
  function pageClip(spaceId) {
    var reader = root.SBPageClip;
    var page = reader.read(doc, location);
    if (!page) return { host: location.hostname || '', text: '' };
    var text = reader.toPlain(page.blocks.join('\n\n'));
    return {
      title: page.title,
      host: page.host,
      source: page.source,
      text: text,
      preview: page.title + '\n\n' + text,
      failed: 'Could not save this page.',
      spaceId: spaceId || '',
      pack: function (chunker) { return reader.pack(page, chunker); }
    };
  }

  function show(clip) {
    close();
    injectCss();

    var chunker = root.SBMemoryChunk;
    var host  = clip.host;
    var title = clip.title;
    var text  = clip.text;
    var flat  = flatten(text);
    var words = flat ? flat.split(' ').length : 0;
    var packed = chunker && text ? clip.pack(chunker) : { items: [], forced: 0 };
    var parts  = packed.items;

    var bd = el('div', 'position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:2147483646;');
    bd.id = BD_ID;
    bd.addEventListener('click', close);

    function mount() {
      doc.body.appendChild(bd);
      doc.body.appendChild(card);
      doc.addEventListener('keydown', onKey, true);
      // So Tab reaches the card's buttons rather than the page behind it.
      card.focus({ preventScroll: true });
    }

    var card = el('div',
      'position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);' +
      'z-index:2147483647;width:380px;max-width:92vw;' +
      'background:#fff;border-radius:20px;padding:22px;' +
      'box-shadow:0 24px 80px rgba(0,0,0,.22);' +
      'font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;' +
      'animation:sbSaveSelIn .3s cubic-bezier(.34,1.56,.64,1) forwards;');
    card.id = CARD_ID;
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-label', 'Save to Brain');
    card.tabIndex = -1;
    card.style.outline = 'none';

    card.appendChild(el('div',
      'font-size:17px;font-weight:700;color:#18181B;margin-bottom:3px', 'Save to Brain'));
    card.appendChild(el('div',
      'font-size:11px;color:#A1A1AA;margin-bottom:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap',
      [host, words && words.toLocaleString('en') + (words === 1 ? ' word' : ' words'),
        parts.length > 1 && 'saves as ' + parts.length + ' items'].filter(Boolean).join(' · ')));

    if (!text) {
      card.appendChild(el('div', 'font-size:13px;line-height:1.5;color:#52525B;margin-bottom:14px',
        'Fibonax found no text to save on this page. If you can see some, highlight it, ' +
        'right-click and choose Save selection to Fibonax.'));
      var ok = button('Close', true);
      ok.style.width = '100%';
      ok.addEventListener('click', close);
      card.appendChild(ok);
      mount();
      return;
    }

    card.appendChild(el('div',
      'font-size:12px;line-height:1.5;color:#52525B;background:#F4F4F5;border-radius:10px;' +
      'padding:10px 12px;max-height:120px;overflow-y:auto;overflow-wrap:anywhere;margin-bottom:14px;white-space:pre-wrap',
      clip.preview));

    var select = el('select',
      'width:100%;padding:9px 10px;border:1.5px solid #E4E4E7;border-radius:9px;' +
      'font-size:13px;font-family:inherit;color:#18181B;background:#fff;margin-bottom:12px');
    select.setAttribute('aria-label', 'Brain to save into');

    var note = el('div', 'font-size:11px;color:#A1A1AA;margin-top:10px;min-height:14px');

    function setNote(message, isError) {
      note.textContent = message || '';
      note.style.color = isError ? '#DC2626' : '#A1A1AA';
    }

    // Why the Brain was offered, or that none fits: the line the phone shows
    // under its Brain list, from the same rule (SBMemoryChunk.suggestBrain).
    var why = el('div', 'font-size:11px;line-height:1.45;color:#71717A;margin:-6px 0 12px;display:none');

    function setWhy(message) {
      why.textContent = message || '';
      why.style.display = message ? '' : 'none';
    }

    // A Brain chosen by hand is never moved, even by an answer still on its way.
    var picked = false;
    select.addEventListener('change', function () {
      picked = true;
      setWhy('');
    });

    var row     = el('div', 'display:flex;gap:8px');
    var cancel  = button('Cancel', false);
    var save    = button('Save', true);
    cancel.addEventListener('click', close);
    row.appendChild(cancel);
    row.appendChild(save);

    card.appendChild(select);
    card.appendChild(why);
    card.appendChild(row);
    card.appendChild(note);

    mount();

    save.disabled = true;
    ask('memory_spaces', null, function (err, res) {
      var spaces = (res && res.rows) || [];
      if (err || !spaces.length) {
        select.style.display = 'none';
        // Covers both causes: the Brains could not be loaded, or the account
        // has none yet.
        setNote('No Brains available. Open the dashboard and check you are signed in.', true);
        return;
      }
      spaces.forEach(function (s) {
        var opt = doc.createElement('option');
        opt.value = s.id;
        opt.textContent = s.name;
        select.appendChild(opt);
      });
      save.disabled = false;

      // Opened from inside a Brain in the popup: that Brain is the answer.
      if (clip.spaceId && spaces.some(function (s) { return s.id === clip.spaceId; })) {
        select.value = clip.spaceId;
        return;
      }

      // The Brain the words suggest (the page's title, then the selection),
      // else the last one a capture went to, else the default: the phone's
      // rule, from the same module.
      if (!chunker) return;
      var hint = chunker.suggestBrain(title + '\n\n' + text, spaces, (res && res.items) || []);
      chunker.loadLastBrain(function (last) {
        // Chosen by hand, or already saving: the Brain is settled.
        if (picked || save.disabled) return;
        var id = chunker.pickBrain(hint, last, spaces);
        if (id) select.value = id;
        setWhy(hint.note);
      });
    });

    save.addEventListener('click', function () {
      if (save.disabled) return;
      var spaceId = select.value;
      if (!spaceId) return;

      if (!chunker) { setNote('Cannot prepare this text to save.', true); return; }
      if (!parts.length) { setNote('Nothing to save.', true); return; }

      // Named and summarised by the rule every capture shares (the chat
      // capture and the phone's Save to Brain use it too): the page title,
      // then the moment of the save, which keeps names unique.
      var when = new Date();

      var payloads = parts.map(function (item, i) {
        return {
          p_shard_id: null,
          p_name: chunker.captureName(title, when, i + 1, parts.length),
          p_summary: item.summary,
          p_body: item.body,
          p_editor_display: 'Extension',
          p_space_id: spaceId,
          p_kind: 'note',
          p_metadata: { source_url: clip.source, host: host, part: i + 1, parts: parts.length },
          p_pinned: false,
          p_priority: 0,
          p_edit_note: null,
          p_surface: 'extension'
        };
      });

      chunker.saveLastBrain(spaceId);
      save.disabled = true;
      save.textContent = 'Saving…';
      setNote('');

      // One at a time. Each call writes a row, a version and an audit entry, and
      // a partial result has to be reportable as one.
      (function next(i) {
        if (i >= payloads.length) {
          save.textContent = 'Saved';
          setNote('Saved to Brain' + (payloads.length > 1 ? ' as ' + payloads.length + ' items' : '') +
                  (packed.forced ? '. Long text was split mid-paragraph.' : '.'));
          setTimeout(close, 1400);
          return;
        }
        ask('memory_save', { payload: payloads[i] }, function (err) {
          if (err) {
            save.disabled = false;
            save.textContent = 'Save';
            setNote(i > 0 ? 'Saved ' + i + ' of ' + payloads.length + ', then failed.'
                          : clip.failed, true);
            return;
          }
          next(i + 1);
        });
      }(0));
    });
  }

  /**
   * A page that breaks DOM building mid-card would otherwise leave its backdrop
   * covering the site with no way to dismiss it.
   */
  function open(makeClip) {
    try {
      show(makeClip());
      return true;
    } catch (e) {
      close();
      console.warn('[Fibonax] save to Brain:', e && e.message);
      return false;
    }
  }

  chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
    if (!msg) return;

    // Answers at once, so the popup knows whether to close or say it failed.
    if (msg.type === 'SB_SAVE_PAGE') {
      sendResponse({ ok: open(function () { return pageClip(msg.spaceId); }) });
      return;
    }

    if (msg.type !== 'SB_SAVE_SELECTION') return;
    var sel = '';
    try {
      var s = root.getSelection();
      if (s) sel = String(s);
    } catch (e) { /* cross-origin frame, or a page that traps getSelection */ }
    if (!sel.trim()) sel = String(msg.fallbackText || '');
    if (!sel.trim()) return;
    open(function () { return selectionClip(sel); });
  });

}(typeof window !== 'undefined' ? window : this));
