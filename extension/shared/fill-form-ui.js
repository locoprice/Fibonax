// DOM presentation shared by the overlay, popup and mobile fill forms.
// Existing controls keep their handlers, values, order and keyboard semantics.
(function(root) {
  'use strict';
  function enhance(host, vm, cfg) {
    if (!host || host._fillUI) return;
    host.classList.add('ff-form');
    var rows = Array.prototype.slice.call(host.querySelectorAll(cfg.row));
    rows.forEach(function(row, index) {
      var field = vm.fields[index];
      if (!field) return;
      row.classList.add('ff-field');
      row.dataset.ffKey = field.key;
      var title = root.SBFillForm.fieldTitle(field);
      row.querySelectorAll(cfg.caption).forEach(function(el) { el.remove(); });
      var label = document.createElement('div');
      label.className = 'ff-label';
      label.textContent = title;
      row.prepend(label);
      row.querySelectorAll(cfg.control).forEach(function(el) {
        if (el.type !== 'radio' && el.type !== 'checkbox') el.setAttribute('aria-label', title);
      });
      var menu = row.querySelector(cfg.menu);
      if (menu) {
        var dropdown = document.createElement('details');
        dropdown.className = 'ff-menu';
        var summary = document.createElement('summary');
        summary.setAttribute('aria-label', title + ' — choices');
        dropdown.appendChild(summary);
        menu.replaceWith(dropdown);
        dropdown.appendChild(menu);
        dropdown.addEventListener('keydown', function(e) {
          if (e.key === 'Escape' && dropdown.open) {
            e.stopPropagation(); dropdown.open = false; summary.focus();
          }
        });
        dropdown.addEventListener('change', function(e) {
          if (e.target.type === 'radio' && !e.target.hasAttribute('data-other')) {
            dropdown.open = false; summary.focus();
          }
        });
      }
      var error = document.createElement('p');
      error.className = 'ff-error';
      error.setAttribute('role', 'alert');
      error.id = 'ff-error-' + cfg.prefix + '-' + index;
      error.hidden = true;
      row.appendChild(error);
      row.querySelectorAll(cfg.control).forEach(function(el) { el.setAttribute('aria-describedby', error.id); });
    });
    if (vm.sections.length > 1) {
      vm.sections.forEach(function(section) {
        var group = document.createElement('details'); group.className = 'ff-section'; group.open = true;
        var summary = document.createElement('summary'); summary.textContent = section.title;
        group.appendChild(summary);
        var grid = document.createElement('div'); grid.className = 'ff-grid'; group.appendChild(grid);
        var members = rows.filter(function(row) { return section.keys.indexOf(row.dataset.ffKey) !== -1; });
        if (members.length) members[0].before(group);
        members.forEach(function(row) { grid.appendChild(row); });
      });
    }
    host._fillUI = { rows: rows, cfg: cfg, attempted: false, progress: drawnProgress(host, cfg) };
    refresh(host, vm);
  }
  // A form drawn again in the same place (the phone redraws its form for
  // another language or another snippet) takes over the line already above
  // it, so there is only ever one, and a form too short for it hides it.
  function drawnProgress(host, cfg) {
    var prev = (cfg.progressBefore || host).previousElementSibling;
    return prev && prev.classList.contains('ff-progress') ? prev : null;
  }
  // ── PROGRESS ────────────────────────────────────────────────────
  // The line above a long form that says how far along it is. What it counts
  // and when it shows come from the view model (SBFillForm.progress); this
  // only draws it, right before the form, or right before cfg.progressBefore
  // when a surface names a place of its own (the overlay sets it above its
  // footer; the phone keeps it in view while the form scrolls). Made the
  // first time it is needed and then updated in place, so a keystroke moves
  // the line rather than redrawing it.
  function drawProgress(host, state, p) {
    var bar = state.progress;
    if (!p || !p.show) { if (bar) bar.hidden = true; return; }
    if (!bar) {
      bar = document.createElement('div');
      bar.className = 'ff-progress';
      var track = document.createElement('div');
      track.className = 'ff-progress-track';
      track.setAttribute('role', 'progressbar');
      track.setAttribute('aria-label', 'Form progress');
      track.setAttribute('aria-valuemin', '0');
      var fill = document.createElement('span');
      fill.className = 'ff-progress-fill';
      track.appendChild(fill);
      var text = document.createElement('span');
      text.className = 'ff-progress-text';
      // The same words the bar carries as its value, so a screen reader
      // hears them once.
      text.setAttribute('aria-hidden', 'true');
      bar.appendChild(track);
      bar.appendChild(text);
      (state.cfg.progressBefore || host).before(bar);
      state.progress = bar;
    }
    bar.hidden = false;
    var meter = bar.querySelector('.ff-progress-track');
    meter.setAttribute('aria-valuemax', String(p.total));
    meter.setAttribute('aria-valuenow', String(p.done));
    meter.setAttribute('aria-valuetext', p.label);
    bar.querySelector('.ff-progress-fill').style.width = p.percent + '%';
    // One dot per field, each at the middle of its share of the line, made
    // again only when the number of fields changes (a field shown or hidden).
    var dots = meter.querySelectorAll('.ff-progress-dot');
    if (dots.length !== p.filled.length) {
      Array.prototype.forEach.call(dots, function(d) { d.remove(); });
      p.filled.forEach(function(_, i) {
        var dot = document.createElement('span');
        dot.className = 'ff-progress-dot';
        dot.setAttribute('aria-hidden', 'true');
        dot.style.left = ((i + 0.5) / p.filled.length * 100) + '%';
        meter.appendChild(dot);
      });
      dots = meter.querySelectorAll('.ff-progress-dot');
    }
    p.filled.forEach(function(on, i) { dots[i].classList.toggle('ff-progress-dot--on', on); });
    bar.querySelector('.ff-progress-text').textContent = p.label;
    bar.classList.toggle('ff-progress--done', p.total > 0 && p.done === p.total);
  }
  function refresh(host, vm) {
    if (!host || !host._fillUI) return;
    var state = host._fillUI;
    drawProgress(host, state, vm.progress);
    state.rows.forEach(function(row) {
      var field = vm.fields.find(function(f) { return f.key === row.dataset.ffKey; });
      if (!field) return;
      var summary = row.querySelector('.ff-menu > summary');
      if (summary) summary.textContent = field.value || (field.otherOn ? field.other : 'Choose an option');
      row.querySelector('.ff-label').textContent = root.SBFillForm.fieldTitle(field) + (field.required ? ' *' : '');
      var message = state.attempted ? field.error : '';
      var error = row.querySelector('.ff-error'); error.hidden = !message; error.textContent = message;
      // A box flagged by Fix it stops being flagged the moment it is changed.
      var warn = row.querySelector('.ff-warn');
      if (warn && row._ffWarnedValue !== field.value) { warn.remove(); delete row._ffWarnedValue; }
      row.querySelectorAll(state.cfg.control).forEach(function(el) {
        el.setAttribute('aria-invalid', message ? 'true' : 'false');
      });
    });
  }
  function validate(host, vm) {
    if (!host || !host._fillUI) return vm.errors.length === 0;
    host._fillUI.attempted = true; refresh(host, vm);
    if (!vm.errors.length) return true;
    var row = host._fillUI.rows.find(function(r) { return r.dataset.ffKey === vm.errors[0].key; });
    if (row) {
      var parent = row.parentElement;
      while (parent && parent !== host) { if (parent.tagName === 'DETAILS') parent.open = true; parent = parent.parentElement; }
      var menu = row.querySelector('.ff-menu'); if (menu) menu.open = true;
      var control = row.querySelector(host._fillUI.cfg.control);
      if (control) control.focus();
      row.scrollIntoView({block:'nearest'});
    }
    return false;
  }
  // ── BEFORE IT GOES OUT ──────────────────────────────────────────
  // What every surface shows when SBFillForm.unfinished() finds something in
  // the text about to be inserted or copied. One window, built here, so the
  // page, the popup and the phone say the same words in the same order and
  // answer the same keys. The words come from SBFillForm.unfinishedText.

  function words(key, slots) { return root.SBFillForm.unfinishedText(key, slots); }

  function lowerFirst(s) { return s ? s.charAt(0).toLowerCase() + s.slice(1) : s; }

  // The line under one piece: why it was flagged and, for a piece that sits in
  // a box, which box to look in.
  function why(item, fields) {
    if (item.kind === 'empty' || !item.key) return item.reason;
    var field = (fields || []).find(function(f) { return f.key === item.key; });
    return field ? item.reason + ' · ' + words('in-field', { title: root.SBFillForm.fieldTitle(field) }) : item.reason;
  }

  var openDialog = null;

  // The frame every window here shares: the title with its icon, a line of
  // text, the caller's own parts, one or two buttons, and the same way out (Esc,
  // the close button, the backdrop). Only one is ever open.
  function openWindow(o) {
    if (openDialog) openDialog.close();
    var doc = root.document;
    var returnFocus = doc.activeElement;

    var bd = doc.createElement('div');
    bd.id = 'ff-unf-bd';
    var box = doc.createElement('div');
    box.id = 'ff-unf';
    box.setAttribute('role', 'alertdialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-labelledby', 'ff-unf-title');
    box.setAttribute('aria-describedby', 'ff-unf-intro');
    if (o.tone) box.className = o.tone;

    var head = doc.createElement('div');
    head.className = 'ff-unf-head';
    var icon = doc.createElement('span');
    icon.className = 'ff-unf-icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">' + o.icon + '</svg>';
    var title = doc.createElement('h2');
    title.id = 'ff-unf-title';
    title.textContent = o.title;
    var closeBtn = doc.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'ff-unf-close';
    closeBtn.setAttribute('aria-label', o.closeLabel);
    closeBtn.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>';
    head.appendChild(icon); head.appendChild(title); head.appendChild(closeBtn);

    var body = doc.createElement('div');
    body.className = 'ff-unf-body';
    var intro = doc.createElement('p');
    intro.id = 'ff-unf-intro';
    intro.textContent = o.text;
    body.appendChild(intro);
    var middle = o.build ? o.build(doc, body) : null;

    var foot = doc.createElement('div');
    foot.className = 'ff-unf-foot';
    var secondary = doc.createElement('button');
    secondary.type = 'button';
    secondary.className = 'ff-unf-secondary';
    secondary.textContent = o.secondary;
    var primary = null;
    foot.appendChild(secondary);
    if (o.primary) {
      primary = doc.createElement('button');
      primary.type = 'button';
      primary.className = 'ff-unf-primary';
      primary.textContent = o.primary;
      foot.appendChild(primary);
    }

    box.appendChild(head); box.appendChild(body); box.appendChild(foot);
    doc.body.appendChild(bd);
    doc.body.appendChild(box);

    var settled = false;
    function remove() {
      if (settled) return false;
      settled = true;
      doc.removeEventListener('keydown', onKey, true);
      box.remove(); bd.remove();
      if (openDialog === handle) openDialog = null;
      return true;
    }
    function cancel() {
      if (!remove()) return;
      if (returnFocus && returnFocus.isConnected && typeof returnFocus.focus === 'function') {
        try { returnFocus.focus({ preventScroll: true }); } catch (e) { returnFocus.focus(); }
      }
      if (typeof o.onClose === 'function') o.onClose();
    }
    function onKey(e) {
      if (settled) return;
      if (e.key === 'Escape') {
        e.preventDefault(); e.stopPropagation(); cancel();
        return;
      }
      if (!box.contains(doc.activeElement)) return;
      // The page under the window must not act on a key meant for it: Enter in
      // a mail editor sends, a letter can be a shortcut.
      e.stopPropagation();
      if (e.key === 'Tab') {
        var stops = [closeBtn, middle, secondary, primary].filter(function(n) { return n && !n.disabled; });
        var at = stops.indexOf(doc.activeElement);
        var next = e.shiftKey ? (at <= 0 ? stops.length - 1 : at - 1) : (at === stops.length - 1 ? 0 : at + 1);
        e.preventDefault();
        stops[next].focus();
      }
    }

    closeBtn.addEventListener('click', cancel);
    bd.addEventListener('click', cancel);
    if (primary) primary.addEventListener('click', function() { if (remove()) o.onPrimary(); });
    secondary.addEventListener('click', function() { o.onSecondary(remove); });
    doc.addEventListener('keydown', onKey, true);
    // The safe choice holds the focus, so a stray Enter fixes, or closes,
    // rather than sends.
    (primary || closeBtn).focus();

    var handle = {
      close: remove,
      busy: function(on) {
        [closeBtn, middle, secondary, primary].forEach(function(n) { if (n) n.disabled = !!on; });
        box.setAttribute('aria-busy', on ? 'true' : 'false');
      }
    };
    openDialog = handle;
    return handle;
  }

  /**
   * Opens the warning. Only one is ever open: a second call replaces the first.
   *
   * @param {Object} opts
   * @param {Array}  opts.items    what SBFillForm.unfinished() found
   * @param {Array}  [opts.fields] the form's fields, to name the box a piece is in
   * @param {string} opts.primary  'fix' (back to the form), 'edit' (open the
   *   editor), or '' where neither can help: the phone, which edits nothing
   * @param {string} opts.anyway   'insert-anyway', 'copy-anyway' or 'share-anyway'
   * @param {boolean} [opts.mute]  offer "Don't warn me about this snippet again"
   * @param {Function} opts.onPrimary
   * @param {Function} opts.onAnyway  (muted, done): muted is true when the mute
   *   box is ticked; the window then stays open until done() is called
   * @param {Function} opts.onClose   Esc, the close button or the backdrop
   * @returns {{ close: Function, busy: Function }} close removes it with no answer;
   *   busy(true) holds the buttons while the caller saves the mute choice
   */
  function unfinishedDialog(opts) {
    var items = opts.items || [];
    var shown = items.slice(0, root.SBFillForm.UNFINISHED_SHOWN);
    var muteBox = null;
    var handle = openWindow({
      icon: '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/>',
      title: words('title'),
      text: words('intro'),
      closeLabel: 'Cancel',
      primary: opts.primary ? words(opts.primary) : '',
      secondary: words(opts.anyway),
      onPrimary: opts.onPrimary,
      onClose: opts.onClose,
      onSecondary: function(remove) {
        var muted = !!(muteBox && muteBox.checked);
        // Ticked, the window stays open, held, while the caller saves the choice,
        // and closes when the caller says so. Otherwise it closes first.
        if (muted) handle.busy(true);
        else if (!remove()) return;
        opts.onAnyway(muted, remove);
      },
      build: function(doc, body) {
        var list = doc.createElement('ul');
        list.className = 'ff-unf-list';
        shown.forEach(function(item) {
          var li = doc.createElement('li');
          var piece = doc.createElement('span');
          piece.className = 'ff-unf-piece' + (item.kind === 'empty' ? ' ff-unf-box' : '');
          piece.textContent = item.text;
          var line = doc.createElement('span');
          line.className = 'ff-unf-why';
          line.textContent = why(item, opts.fields);
          li.appendChild(piece); li.appendChild(line);
          list.appendChild(li);
        });
        body.appendChild(list);
        if (items.length > shown.length) {
          var more = doc.createElement('p');
          more.className = 'ff-unf-more';
          more.textContent = words('more', { n: items.length - shown.length });
          body.appendChild(more);
        }
        if (opts.mute) {
          var mute = doc.createElement('label');
          mute.className = 'ff-unf-mute';
          muteBox = doc.createElement('input');
          muteBox.type = 'checkbox';
          var muteText = doc.createElement('span');
          muteText.textContent = words('mute');
          mute.appendChild(muteBox); mute.appendChild(muteText);
          body.appendChild(mute);
        }
        return muteBox;
      }
    });
    return handle;
  }

  /**
   * Today's free uses are used up and there are no FiboTokens left. The words
   * are SBTokenUse.notice()'s, the same on every surface.
   *
   * @param {Object} opts
   * @param {{title: string, text: string, buy: string, pro: string}} opts.notice
   * @param {Function} opts.onBuy
   * @param {Function} opts.onPro
   */
  function usesDialog(opts) {
    return openWindow({
      tone: 'ff-uses',
      icon: '<ellipse cx="12" cy="6" rx="8" ry="3"/><path d="M4 6v6c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6"/>',
      title: opts.notice.title,
      text: opts.notice.text,
      closeLabel: 'Close',
      primary: opts.notice.buy,
      secondary: opts.notice.pro,
      onPrimary: opts.onBuy,
      onSecondary: function(remove) { if (remove()) opts.onPro(); }
    });
  }

  /**
   * Fix it: marks each box the warning named with what was wrong in it, and
   * puts the caret in the first. Marks the snippet's own text cannot carry
   * stay in the window's list; nothing here rewrites what the person typed.
   * Returns whether any box was marked.
   */
  function flag(host, vm, items) {
    if (!host || !host._fillUI) return false;
    var doc = root.document;
    var byKey = {};
    (items || []).forEach(function(it) { if (it.key) (byKey[it.key] = byKey[it.key] || []).push(it); });
    var first = null;
    host._fillUI.rows.forEach(function(row, index) {
      var key = row.dataset.ffKey;
      var note = row.querySelector('.ff-warn');
      var mine = byKey[key];
      if (!mine) { if (note) note.remove(); delete row._ffWarnedValue; return; }
      if (!note) {
        note = doc.createElement('p');
        note.className = 'ff-warn';
        note.id = 'ff-warn-' + host._fillUI.cfg.prefix + '-' + index;
        var error = row.querySelector('.ff-error');
        row.insertBefore(note, error || null);
        row.querySelectorAll(host._fillUI.cfg.control).forEach(function(el) {
          var ids = (el.getAttribute('aria-describedby') || '').split(' ').filter(Boolean);
          if (ids.indexOf(note.id) === -1) ids.push(note.id);
          el.setAttribute('aria-describedby', ids.join(' '));
        });
      }
      note.textContent = mine.map(function(it) {
        return it.kind === 'empty' ? it.reason : '“' + it.text + '”: ' + lowerFirst(it.reason);
      }).join(' · ');
      var field = vm.fields.find(function(f) { return f.key === key; });
      row._ffWarnedValue = field ? field.value : '';
      if (!first) first = row;
    });
    if (!first) return false;
    var parent = first.parentElement;
    while (parent && parent !== host) { if (parent.tagName === 'DETAILS') parent.open = true; parent = parent.parentElement; }
    var control = first.querySelector('.ff-menu > summary') || first.querySelector(host._fillUI.cfg.control);
    if (control) control.focus();
    first.scrollIntoView({ block: 'nearest' });
    return true;
  }

  // ── PREVIEW ─────────────────────────────────────────────────────
  // The finished message in a preview box: the text, and each picture in its
  // place. Built from nodes, never from markup: the text comes from people and
  // web pages. A picture the page will not load (some sites refuse outside
  // pictures) shows as a labelled box. Pictures already drawn are kept, so
  // typing in the form does not make them blink.
  // An email layout is drawn in a frame of its own instead, as the dashboard
  // draws it (LayoutFrame.tsx): the card with its tables, colours and spacing,
  // in a document that runs nothing and reads nothing of the page
  // (layoutDocument in fill-form.js). The frame stays across redraws and only
  // its body is rewritten, so typing in the form does not reload it. A page
  // whose policy refuses the frame gets the card as lines and cells instead.
  function showPreview(box, vm) {
    if (!box) return;
    var M = root.SBFillForm;
    var layout = vm.formatted && !vm.parts ? String(vm.formatted) : '';
    var framed = !!layout && !box._ffNoFrame && M.isEmailLayout(layout) && layoutFrame(box, layout);
    box.classList.toggle('ff-framed', framed);
    if (framed) { box.classList.remove('ff-layout'); return; }
    var lines = layout ? M.layoutFragment(layout) : null;
    box.classList.toggle('ff-layout', !!lines);
    if (lines) { box.textContent = ''; box.appendChild(lines); return; }
    if (!vm.parts) { box.textContent = vm.preview; return; }
    var drawn = {};
    Array.prototype.forEach.call(box.querySelectorAll('[data-ff-pic]'), function(n) {
      (drawn[n.dataset.ffPic] = drawn[n.dataset.ffPic] || []).push(n);
    });
    box.textContent = '';
    vm.parts.forEach(function(part) {
      if (!part.picture) { box.appendChild(document.createTextNode(part.text)); return; }
      var pic = part.picture, key = pic.size + ' ' + pic.src + ' ' + pic.alt;
      var again = drawn[key] && drawn[key].shift();
      if (again) { box.appendChild(again); return; }
      var img = document.createElement('img');
      img.className = 'ff-pic ff-pic--' + pic.size;
      img.alt = pic.alt;
      img.dataset.ffPic = key;
      img.addEventListener('error', function() {
        var label = document.createElement('span');
        label.className = 'ff-pic-missing';
        label.dataset.ffPic = key;
        label.textContent = root.SBFillForm.pictureText('missing') + (pic.alt ? ': ' + pic.alt : '');
        if (img.parentNode) img.parentNode.replaceChild(label, img);
      });
      img.src = pic.src;
      box.appendChild(img);
    });
  }

  // Draws an email layout in the box's frame, making the frame on the first
  // call. False once the page has refused the frame.
  function layoutFrame(box, html) {
    var M = root.SBFillForm;
    var frame = box.querySelector('iframe.ff-frame');
    if (frame && frame._ffHtml === html) return true;
    if (frame && frame._ffReady) {
      frame._ffHtml = html;
      frame.contentDocument.body.innerHTML = html;
      sizeFrame(frame);
      return true;
    }
    if (!frame) {
      frame = document.createElement('iframe');
      frame.className = 'ff-frame';
      frame.title = 'Layout';
      frame.setAttribute('sandbox', 'allow-same-origin');
      frame.setAttribute('referrerpolicy', 'no-referrer');
      frame.addEventListener('load', function() {
        var inner = frame.contentDocument;
        // The frame's first, blank document loads before the layout does.
        if (inner && inner.URL !== 'about:srcdoc') return;
        if (!inner || !inner.body) {
          // The page's policy refused the frame: the card as lines and cells.
          box._ffNoFrame = true;
          box.classList.remove('ff-framed');
          box.classList.add('ff-layout');
          box.textContent = '';
          box.appendChild(M.layoutFragment(frame._ffHtml));
          return;
        }
        frame._ffReady = true;
        sizeFrame(frame);
      });
      // A card wraps differently at every width, and a pane hidden behind a
      // switch (the overlay's Preview on a narrow window) measures nothing
      // until it shows: the height is read again whenever the frame's own
      // size changes.
      if (typeof ResizeObserver === 'function') {
        new ResizeObserver(function() { sizeFrame(frame); }).observe(frame);
      }
      box.textContent = '';
      box.appendChild(frame);
    }
    // Asked again before the first document has loaded: the newest layout wins.
    frame._ffHtml = html;
    frame.srcdoc = M.layoutDocument(html);
    readyFrame(frame, 40);
    return true;
  }

  // The frame's load waits for the card's pictures, so the height is read as
  // soon as the layout's document has its body, and the frame takes redraws
  // from then on.
  function readyFrame(frame, tries) {
    var inner = frame.contentDocument;
    if (inner && inner.URL === 'about:srcdoc' && inner.body && inner.readyState !== 'loading') {
      frame._ffReady = true;
      sizeFrame(frame);
      return;
    }
    if (tries > 0) setTimeout(function() { readyFrame(frame, tries - 1); }, 50);
  }

  // The frame as tall as the card, and again as each of its pictures arrives.
  // The box around it scrolls; the frame never does. A frame that is not laid
  // out yet (a hidden pane) measures nothing and keeps its height for now.
  function sizeFrame(frame) {
    var inner = frame.contentDocument;
    if (!inner || !inner.body) return;
    var height = inner.body.offsetHeight;
    if (!height) return;
    frame.style.height = Math.min(Math.max(height, 40), 2400) + 'px';
    Array.prototype.forEach.call(inner.images, function(img) {
      if (img._ffSized) return;
      img._ffSized = true;
      img.addEventListener('load', function() { sizeFrame(frame); });
    });
  }

  // The line that says where an email layout or the pictures go ('left-out',
  // 'copy', 'share'), decided in formattedNote. Hidden while the text has
  // neither.
  function pictureNote(el, vm, key) {
    if (!el) return;
    var text = root.SBFillForm.formattedNote(vm, key);
    el.hidden = !text;
    el.textContent = text;
  }

  // ── SEASONAL LINE ───────────────────────────────────────────────
  // The row that says the season's sentence is going in ("Christmas wishes
  // included") with the button that leaves it out this once, and puts it
  // back. What it says is the view model's `season` (SBFillForm.fillForm,
  // decided in shared/season.js); this only draws it into `el`, the same on
  // the page, in the popup and on the phone. Hidden while the text has no
  // seasonal line or nothing is in season. onToggle(off) runs on the button:
  // the surface keeps `off`, hands it back to fillForm as `seasonOff` and
  // draws its form again. The row is made once and updated in place, so the
  // button a person just pressed keeps the focus.
  function seasonNote(el, vm, onToggle) {
    if (!el) return;
    var s = vm && vm.season && vm.season.active ? vm.season : null;
    el.hidden = !s;
    if (!s) return;
    var state = el._ffSeason;
    if (!state) {
      var doc = el.ownerDocument;
      el.classList.add('ff-season');
      var text = doc.createElement('span');
      text.className = 'ff-season-text';
      text.setAttribute('role', 'status');
      var btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = 'ff-season-btn';
      el.textContent = '';
      el.appendChild(text);
      el.appendChild(btn);
      state = el._ffSeason = { text: text, btn: btn, off: false, toggle: null };
      btn.addEventListener('click', function(e) {
        e.preventDefault(); e.stopPropagation();
        if (typeof state.toggle === 'function') state.toggle(!state.off);
      });
    }
    state.off = s.off;
    state.toggle = onToggle;
    state.text.textContent = s.label;
    state.btn.textContent = s.action;
    el.classList.toggle('ff-season--off', s.off);
  }

  // ── OFTEN SENT NEXT ─────────────────────────────────────────────
  // The snippets a person usually sends right after this one, offered where
  // the snippet is used: as a list under the fill window's preview, which
  // shows what each ticked one adds, and on the page's card after a snippet
  // without a form.
  // Which ones come next is decided from the use history by
  // SBUsageAnalytics.nextAfter ({ fromId: [{ id, count }] }); this decides
  // which of them to offer and draws the offer, for the page, the popup and
  // the phone alike. Only a snippet with nothing to fill is offered: it goes
  // in as it is, a blank line before it. Several can be ticked, and they go in
  // in the order they were ticked. The cross asks first, then hides that pair
  // for NEXT_HIDE_DAYS on the device. A hidden pair stays in the list as one
  // line, "Firma hidden", with Bring back, so a slip is never lost.
  var NEXT_HIDE_DAYS = 30;
  var NEXT_SEPARATOR = '\n\n';
  var NEXT_PLACES = ['1st', '2nd', '3rd', '4th', '5th'];

  // `title` is the snippet's name; a number for 'place' and 'add-many'.
  function nextWords(key, title) {
    var t = String(title || 'it');
    switch (key) {
      case 'tick': return 'Add ' + t + ' after it';
      case 'why': return 'Often sent next';
      case 'list': return 'Often sent next: tick to add after your text';
      case 'place': return 'Goes in ' + (NEXT_PLACES[Number(title) - 1] || t + 'th');
      case 'card': return 'Often sent with ' + t;
      case 'card-hint': return 'Add it right after this text.';
      case 'card-many': return 'Often sent with this one';
      case 'card-many-hint': return 'Tick the ones to add. They go in the order you tick them.';
      case 'add': return 'Add ' + t;
      case 'add-many': return 'Add ' + t + ' snippets';
      case 'add-none': return 'Tick one to add';
      case 'hide': return 'Don’t suggest ' + t + ' after this snippet';
      case 'ask': return 'Stop suggesting ' + t + ' after this snippet?';
      case 'ask-stop': return 'Stop';
      case 'ask-keep': return 'Keep';
      case 'hidden': return t + ' hidden';
      case 'back': return 'Bring back';
      case 'back-label': return 'Suggest ' + t + ' after this snippet again';
      default: return '';
    }
  }

  /**
   * The snippets to offer after `fromId`, the most used first; empty when there
   * is none. `map` is nextAfter's answer, `library` the snippets this surface
   * can expand ({ id, body, fieldCfg or field_cfg, lang }), `hidden` the pairs
   * the cross hid ({ 'from>to': iso }).
   */
  function nextsFor(map, fromId, library, hidden, now) {
    return nextsPick(map, fromId, library, hidden, now, false);
  }

  /** The ones nextsFor leaves out because the cross hid them: drawn as "Firma hidden". */
  function hiddenNextsFor(map, fromId, library, hidden, now) {
    return nextsPick(map, fromId, library, hidden, now, true);
  }

  function nextsPick(map, fromId, library, hidden, now, wantHidden) {
    var hits = map && fromId ? map[fromId] : null;
    // An answer kept from before the list holds a single { id, count }.
    hits = Array.isArray(hits) ? hits : (hits ? [hits] : []);
    var t = now || Date.now();
    var out = [];
    hits.forEach(function(hit) {
      if (!hit || !hit.id || hit.id === fromId || !root.SBFillForm) return;
      if (out.some(function(n) { return n.id === hit.id; })) return;
      var at = hidden && hidden[fromId + '>' + hit.id] ? Date.parse(hidden[fromId + '>' + hit.id]) : NaN;
      if ((!isNaN(at) && t - at < NEXT_HIDE_DAYS * 86400000) !== wantHidden) return;
      var next = null;
      for (var i = 0; library && i < library.length; i++) { if (library[i] && library[i].id === hit.id) { next = library[i]; break; } }
      if (!next) return;
      var vm = root.SBFillForm.fillForm(next.body || '', {}, { fieldCfg: next.fieldCfg || next.field_cfg || {}, lang: next.lang });
      if (!vm.fields.length && !vm.buttons.length) out.push(next);
    });
    return out;
  }

  /** The hidden pairs with this one added and the ones past NEXT_HIDE_DAYS dropped. */
  function hideNext(hidden, fromId, toId, now) {
    var t = now || Date.now();
    var out = {};
    Object.keys(hidden || {}).forEach(function(k) {
      var at = Date.parse(hidden[k]);
      if (!isNaN(at) && t - at < NEXT_HIDE_DAYS * 86400000) out[k] = hidden[k];
    });
    out[fromId + '>' + toId] = new Date(t).toISOString();
    return out;
  }

  /** Bring back: the hidden pairs without this one. Never changes `hidden`. */
  function showNext(hidden, fromId, toId) {
    var out = {};
    Object.keys(hidden || {}).forEach(function(k) {
      if (k !== fromId + '>' + toId) out[k] = hidden[k];
    });
    return out;
  }

  /**
   * The question the cross asks before it hides a pair: "Stop suggesting Firma
   * after this snippet?" with Stop and Keep. Keep is the one focused, so a slip
   * of the thumb followed by Enter changes nothing. Returns { el, focus }.
   */
  function nextAsk(doc, next, onStop, onKeep) {
    var el = doc.createElement('div');
    el.className = 'ff-next-ask';
    el.setAttribute('role', 'group');
    el.setAttribute('aria-label', nextWords('ask', next.title));
    var q = doc.createElement('span');
    q.className = 'ff-next-q';
    q.textContent = nextWords('ask', next.title);
    var stop = doc.createElement('button');
    stop.type = 'button';
    stop.className = 'ff-next-btn';
    stop.textContent = nextWords('ask-stop');
    var keep = doc.createElement('button');
    keep.type = 'button';
    keep.className = 'ff-next-btn ff-next-btn--main';
    keep.textContent = nextWords('ask-keep');
    stop.addEventListener('click', function(e) { e.preventDefault(); e.stopPropagation(); onStop(); });
    keep.addEventListener('click', function(e) { e.preventDefault(); e.stopPropagation(); onKeep(); });
    el.appendChild(q); el.appendChild(stop); el.appendChild(keep);
    return { el: el, focus: function() { keep.focus(); } };
  }

  /**
   * The ticked ids in the order they were ticked, after one more tick: `id`
   * joins at the end when `on`, and leaves when not. Never changes `order`.
   */
  function nextToggle(order, id, on) {
    var out = (order || []).filter(function(x) { return x !== id; });
    if (on) out.push(id);
    return out;
  }

  /**
   * The offer: one row per snippet in `list`, each a tick box "Add Firma after
   * it", the line "Often sent next" and a cross. The cross asks first
   * (nextAsk); Keep puts the row back as it was, Stop hides that pair
   * (onHide(next)) and leaves the line "Firma hidden" with Bring back
   * (opts.onShow(next)), which puts the row back unticked. `opts.hidden` are
   * pairs hidden before, drawn as that line from the start. Every row starts
   * unticked: nothing extra goes in unless the person asks. With several rows,
   * a ticked one says where it goes ("Goes in 2nd"). onChange(picked, left)
   * runs after each tick, each Stop and each Bring back, `left` being the rows
   * still offered. `opts.list` draws it as the list under a fill window's
   * preview, headed "Often sent next: tick to add after your text". Returns
   * { el, picked } where picked() is the ticked snippets in the order they
   * were ticked.
   */
  function nextOffer(doc, list, onHide, onChange, opts) {
    var asList = !!(opts && opts.list);
    var group = doc.createElement('div');
    group.className = asList ? 'ff-nexts ff-nexts--list' : 'ff-nexts';
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', nextWords(asList ? 'list' : 'why'));
    if (asList) {
      // A div: the page's window resets every p to the text around it.
      var head = doc.createElement('div');
      head.className = 'ff-nexts-head';
      head.setAttribute('aria-hidden', 'true');
      head.textContent = nextWords('list');
      group.appendChild(head);
    }
    var rows = [];
    var order = [];

    function picked() {
      if (!group.isConnected) return [];
      return order.map(function(id) {
        return rows.filter(function(row) { return row.next.id === id; })[0].next;
      });
    }
    function offered() {
      return rows.filter(function(row) { return row.state !== 'hidden'; });
    }
    function paint() {
      var many = offered().length > 1;
      rows.forEach(function(row) {
        var at = order.indexOf(row.next.id);
        var placed = at !== -1 && many;
        row.why.textContent = placed ? nextWords('place', at + 1) : nextWords('why');
        if (placed) row.el.setAttribute('data-place', String(at + 1));
        else row.el.removeAttribute('data-place');
      });
      if (typeof onChange === 'function') onChange(picked(), offered().length);
    }

    function addRow(next, state) {
      var box = doc.createElement('div');
      var label = doc.createElement('label');
      label.className = 'ff-next-tick';
      var tick = doc.createElement('input');
      tick.type = 'checkbox';
      var words = doc.createElement('span');
      var strong = doc.createElement('span');
      strong.className = 'ff-next-title';
      strong.textContent = nextWords('tick', next.title);
      var why = doc.createElement('span');
      why.className = 'ff-next-why';
      why.textContent = nextWords('why');
      words.appendChild(strong); words.appendChild(why);
      label.appendChild(tick); label.appendChild(words);
      var hide = doc.createElement('button');
      hide.type = 'button';
      hide.className = 'ff-next-hide';
      hide.setAttribute('aria-label', nextWords('hide', next.title));
      hide.title = nextWords('hide', next.title);
      hide.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>';
      var row = { next: next, el: box, tick: tick, why: why, state: state };
      var ask = nextAsk(doc, next, function() {
        // Stop: the pair is hidden, and the row says so with Bring back.
        order = nextToggle(order, next.id, false);
        tick.checked = false;
        draw('hidden');
        back.focus();
        if (typeof onHide === 'function') onHide(next);
        paint();
      }, function() {
        // Keep: the row as it was, tick and all.
        draw('offer');
        hide.focus();
      });
      var gone = doc.createElement('span');
      gone.className = 'ff-next-gone';
      gone.textContent = nextWords('hidden', next.title);
      var back = doc.createElement('button');
      back.type = 'button';
      back.className = 'ff-next-btn';
      back.textContent = nextWords('back');
      back.setAttribute('aria-label', nextWords('back-label', next.title));
      function draw(s) {
        row.state = s;
        box.className = 'ff-next' + (s === 'ask' ? ' ff-next--ask' : s === 'hidden' ? ' ff-next--hidden' : '');
        box.textContent = '';
        if (s === 'ask') box.appendChild(ask.el);
        else if (s === 'hidden') { box.appendChild(gone); box.appendChild(back); }
        else { box.appendChild(label); box.appendChild(hide); }
      }
      tick.addEventListener('change', function() {
        order = nextToggle(order, next.id, tick.checked);
        paint();
      });
      hide.addEventListener('click', function(e) {
        e.preventDefault(); e.stopPropagation();
        draw('ask');
        ask.focus();
      });
      back.addEventListener('click', function(e) {
        e.preventDefault(); e.stopPropagation();
        draw('offer');
        tick.focus();
        if (opts && typeof opts.onShow === 'function') opts.onShow(next);
        paint();
      });
      draw(state);
      rows.push(row);
      group.appendChild(box);
    }

    (list || []).forEach(function(next) { addRow(next, 'offer'); });
    ((opts && opts.hidden) || []).forEach(function(next) { addRow(next, 'hidden'); });
    return { el: group, picked: picked };
  }

  /** The next snippet's text as it goes in, and its formatted form when it has one. */
  function nextText(next) {
    var vm = root.SBFillForm.fillForm(next.body || '', {}, {
      fieldCfg: next.fieldCfg || next.field_cfg || {}, lang: next.lang, formatted: next.bodyHtml || next.body_html || null
    });
    return { text: vm.preview, formatted: vm.formatted || null };
  }

  function nextEscape(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  /**
   * What the ticked snippets add after the first text, in the order given, a
   * blank line before each. `html` is the same in formatted form, for a first
   * text that goes in formatted (wantHtml); null otherwise.
   */
  function nextAddition(list, wantHtml) {
    var text = '', html = '';
    (list || []).forEach(function(next) {
      var t = nextText(next);
      text += NEXT_SEPARATOR + t.text;
      if (wantHtml) html += '<br><br>' + (t.formatted || nextEscape(t.text).replace(/\n/g, '<br>'));
    });
    return { text: text, html: wantHtml ? html : null };
  }

  /**
   * What the ticked snippets add, shown at the end of a preview box, after a
   * blank line, so the preview reads as the message that goes out. Run it after
   * each tick and after each redraw of the box; none ticked takes it away.
   */
  function nextPreview(box, list) {
    if (!box) return;
    for (var i = box.children.length - 1; i >= 0; i--) {
      if (box.children[i].className === 'ff-next-added') box.removeChild(box.children[i]);
    }
    var text = nextAddition(list, false).text;
    if (!text) return;
    var add = box.ownerDocument.createElement('span');
    add.className = 'ff-next-added';
    add.textContent = text;
    box.appendChild(add);
  }

  /** The names for a toast: "Firma", "Alternativa and Firma", "A, B and C". */
  function nextNames(list) {
    var names = (list || []).map(function(n) { return String(n.title || 'a snippet'); });
    if (names.length < 2) return names.join('');
    return names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1];
  }

  root.SBFillFormUI = { enhance: enhance, refresh: refresh, validate: validate,
    unfinishedDialog: unfinishedDialog, usesDialog: usesDialog, flag: flag, showPreview: showPreview, pictureNote: pictureNote,
    seasonNote: seasonNote,
    NEXT_HIDE_DAYS: NEXT_HIDE_DAYS, NEXT_SEPARATOR: NEXT_SEPARATOR,
    nextWords: nextWords, nextsFor: nextsFor, hiddenNextsFor: hiddenNextsFor, hideNext: hideNext, showNext: showNext,
    nextToggle: nextToggle, nextAsk: nextAsk, nextOffer: nextOffer,
    nextText: nextText, nextAddition: nextAddition, nextPreview: nextPreview, nextNames: nextNames };
})(typeof window !== 'undefined' ? window : this);
