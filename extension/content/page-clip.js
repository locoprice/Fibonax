// PAGE CLIP — reads the page on screen as clean text, ready to save to a Brain.
//
// The reading half of "Save page to Fibonax". save-selection.js draws the card
// and saves; this file only answers what is worth keeping on the page.
//
// WHAT IS READ, in order:
//   1. An AI conversation chat-capture.js recognises: its messages.
//   2. The article Readability finds: the main text without menus, sidebars,
//      footers and adverts.
//   3. Anything else (a product page, a table of data, a short notice): what
//      the page shows, minus its navigation.
//
// WHAT IS KEPT. Headings, lists, quotes, tables and code as Markdown, because
// an AI reads structure better than a wall of text. Links keep their words and
// lose their addresses, and pictures are left out: a Brain is paid for in
// tokens each time an AI reads it, and the source line leads back to both.
//
// Only what is visible is read. A page's hidden parts (closed menus, cookie
// notices, text for another screen size) are not what the user asked to keep.
(function (root) {
  'use strict';

  // Readability always answers with something. Under the first length it is a
  // scrap; under the second it may be one corner of a page that has no article,
  // such as a home page, which shows when the page holds several times more.
  var SCRAP = 400;
  var SHORT = 1500;
  var MUCH_MORE = 3;
  var TITLE_MAX = 300;
  var BYLINE_MAX = 120;
  // A data: URL carries the whole document in its address.
  var SOURCE_MAX = 2048;

  var BLOCK = 'address,article,aside,blockquote,dd,details,dialog,div,dl,dt,fieldset,figcaption,' +
    'figure,footer,form,h1,h2,h3,h4,h5,h6,header,hr,li,main,nav,ol,p,pre,section,summary,table,tbody,td,tfoot,th,thead,tr,ul';
  var SKIP = 'script,style,noscript,template,iframe,object,embed,svg,canvas,audio,video,img,picture,' +
    'button,input,select,textarea,head';
  // Words for screen readers and page editors, which nobody sees on the page.
  var UNSEEN = '.sr-only,.visually-hidden,.screen-reader-text,.skip-link,.mw-editsection';
  var CHROME = 'nav,header,footer,aside,[role="navigation"],[role="banner"],[role="contentinfo"],' +
    '[role="complementary"],[role="search"],[role="dialog"],[aria-hidden="true"]';

  /** One line of plain text. */
  function flatten(text) {
    return String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
  }

  // ── HTML to Markdown ────────────────────────────────────────────────────

  /** Text of an element with no blocks inside. A <br> stays a line break. */
  function inlineText(node) {
    if (node.nodeType === 3) return node.nodeValue.replace(/\s+/g, ' ');
    if (node.nodeType !== 1 || node.matches(SKIP)) return '';
    var tag = node.localName;
    if (tag === 'br') return '\n';
    if (tag === 'code' || tag === 'kbd' || tag === 'samp') {
      var code = flatten(node.textContent);
      return code && code.indexOf('`') < 0 ? '`' + code + '`' : code;
    }
    var out = '';
    for (var c = node.firstChild; c; c = c.nextSibling) out += inlineText(c);
    return out;
  }

  function tidy(text) {
    return text.replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  }

  /** Text as written, line breaks and indentation included. */
  function rawText(node) {
    if (node.nodeType === 3) return node.nodeValue;
    if (node.nodeType !== 1) return '';
    if (node.localName === 'br') return '\n';
    var out = '';
    for (var c = node.firstChild; c; c = c.nextSibling) out += rawText(c);
    return out;
  }

  function codeBlock(el) {
    var code = rawText(el).replace(/^\n+|\s+$/g, '');
    if (!code) return [];
    var fence = '```';
    while (code.indexOf(fence) >= 0) fence += '`';
    return [fence + '\n' + code + '\n' + fence];
  }

  function indent(text, by) {
    return text.replace(/\n(?=[^\n])/g, '\n' + by);
  }

  function list(el) {
    var ordered = el.localName === 'ol';
    var n = ordered ? parseInt(el.getAttribute('start'), 10) || 1 : 0;
    var items = [];
    for (var li = el.firstElementChild; li; li = li.nextElementSibling) {
      var body = blocksOf(li).join('\n');
      if (!body) continue;
      // Some pages nest a list straight inside a list, with no item around it.
      if ((li.localName === 'ul' || li.localName === 'ol') && items.length) {
        items.push('  ' + indent(list(li).join('\n'), '  '));
        continue;
      }
      var mark = ordered ? (n++) + '. ' : '- ';
      items.push(mark + indent(body, mark.replace(/./g, ' ')));
    }
    return items.length ? [items.join('\n')] : [];
  }

  function table(el) {
    var rows = [];
    var width = 0;
    // A table that holds another table, or a single row or column, is there
    // for the layout: its cells are read as ordinary text.
    if (!el.querySelector('table')) {
      Array.prototype.forEach.call(el.rows || [], function (tr) {
        var cells = [];
        Array.prototype.forEach.call(tr.cells, function (cell) {
          cells.push(flatten(blocksOf(cell).join(' ')).replace(/\|/g, '\\|'));
          for (var s = Math.min(cell.colSpan || 1, 20); s > 1; s--) cells.push('');
        });
        if (cells.join('')) { rows.push(cells); width = Math.max(width, cells.length); }
      });
    }
    if (rows.length < 2 || width < 2) return childBlocks(el);

    var lines = rows.map(function (cells) {
      while (cells.length < width) cells.push('');
      return '| ' + cells.join(' | ') + ' |';
    });
    lines.splice(1, 0, '|' + new Array(width + 1).join(' --- |'));
    var caption = el.caption ? flatten(el.caption.textContent) : '';
    return (caption ? [caption] : []).concat(lines.join('\n'));
  }

  function childBlocks(el) {
    var out = [];
    var run = '';
    function flush() {
      var text = tidy(run);
      if (text) out.push(text);
      run = '';
    }
    for (var c = el.firstChild; c; c = c.nextSibling) {
      if (c.nodeType === 1 && !c.matches(SKIP) && (c.matches(BLOCK) || c.querySelector(BLOCK))) {
        flush();
        out = out.concat(blocksOf(c));
      } else {
        run += inlineText(c);
      }
    }
    flush();
    return out;
  }

  /** The Markdown blocks of one element, in reading order. */
  function blocksOf(el) {
    if (el.matches(SKIP)) return [];
    var tag = el.localName;
    if (/^h[1-6]$/.test(tag)) {
      // Many sites hang a "#" or "¶" link on their headings.
      var heading = flatten(inlineText(el)).replace(/\s*[#¶]$/, '');
      return heading ? [new Array(+tag.charAt(1) + 1).join('#') + ' ' + heading] : [];
    }
    if (tag === 'pre') return codeBlock(el);
    if (tag === 'ul' || tag === 'ol') return list(el);
    if (tag === 'table') return table(el);
    if (tag === 'blockquote') {
      var quote = childBlocks(el).join('\n\n');
      return quote ? ['> ' + quote.replace(/\n/g, '\n> ')] : [];
    }
    return childBlocks(el);
  }

  function toMarkdown(el) {
    return el ? blocksOf(el).join('\n\n') : '';
  }

  /** The words alone: for the preview, the word count and the summary. */
  function toPlain(markdown) {
    return String(markdown || '')
      .replace(/^(> ?)+/gm, '')
      .replace(/^#{1,6} /gm, '')
      .replace(/^`{3,}$/gm, '')
      .replace(/^\|( --- \|)+$\n?/gm, '')
      .replace(/^\| (.*) \|$/gm, function (_, row) { return row.replace(/ \| /g, ' · ').replace(/\\\|/g, '|'); })
      .replace(/`([^`\n]+)`/g, '$1')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  // ── Reading the page ────────────────────────────────────────────────────

  /**
   * A copy of the page without what is hidden on screen. Readability takes its
   * document apart, so it must never be handed the live one.
   */
  function visibleCopy(doc) {
    var copy = doc.cloneNode(true);
    if (!doc.body || !copy.body) return copy;
    var live = doc.body.querySelectorAll('*');
    var twin = copy.body.querySelectorAll('*');
    var view = doc.defaultView;
    var gone = [];
    for (var i = 0; i < live.length && i < twin.length; i++) {
      // Scripts are never drawn, but some carry the page's title and author.
      if (live[i].localName === 'script') continue;
      if (view.getComputedStyle(live[i]).display === 'none') gone.push(twin[i]);
    }
    gone.concat(Array.prototype.slice.call(copy.body.querySelectorAll(UNSEEN)))
      .forEach(function (el) { el.remove(); });
    return copy;
  }

  /** What the page shows, minus its navigation. */
  function wholePage(copy) {
    var main = copy.querySelector('main,[role="main"]') || copy.body;
    if (!main) return [];
    Array.prototype.forEach.call(main.querySelectorAll(CHROME), function (el) { el.remove(); });
    return blocksOf(main);
  }

  function size(blocks) {
    return blocks.join('').length;
  }

  function dateOnly(value) {
    var m = /^\d{4}-\d{2}-\d{2}/.exec(String(value || ''));
    return m ? m[0] : '';
  }

  /**
   * The page, or null when it holds no text.
   *
   * Shape: { title, source, host, byline, published, blocks }. `blocks` are
   * Markdown and are never cut in two unless one alone is over the limit.
   */
  function read(doc, loc) {
    var page = {
      title: flatten(doc.title).slice(0, TITLE_MAX) || loc.hostname || 'Untitled page',
      source: loc.href.slice(0, SOURCE_MAX),
      host: loc.hostname || '',
      byline: '',
      published: '',
      blocks: []
    };

    var chat = root.SBChatCapture && root.SBChatCapture.capture();
    if (chat) {
      page.title = chat.title;
      page.blocks = root.SBChatCapture.toBlocks(chat);
      return page;
    }

    var copy = visibleCopy(doc);
    var article = null;
    try {
      // The serializer hands back the element itself: no HTML is parsed twice.
      article = new root.Readability(copy.cloneNode(true), {
        serializer: function (el) { return el; }
      }).parse();
    } catch (e) {
      // A page it cannot take apart is still read whole, below.
      console.warn('[Fibonax] page reader:', e && e.message);
    }

    var blocks = article ? blocksOf(article.content) : [];
    var length = size(blocks);
    if (length < SHORT) {
      // One <article> on the page says which part is the text, however short.
      var marked = copy.querySelectorAll('article').length === 1;
      var whole = wholePage(copy);
      if (whole.length && (length < SCRAP || (!marked && size(whole) > length * MUCH_MORE))) {
        blocks = whole;
        article = null;
      }
    }

    if (article) {
      page.title = flatten(article.title).slice(0, TITLE_MAX) || page.title;
      page.byline = flatten(article.byline).slice(0, BYLINE_MAX);
      page.published = dateOnly(article.publishedTime);
    }
    // The title is written above the text already.
    if (blocks.length && blocks[0].replace(/^#+ /, '') === page.title) blocks = blocks.slice(1);
    page.blocks = blocks;
    return blocks.length ? page : null;
  }

  /**
   * The page as Brain items: [{ body, summary }]. Each one opens with the title
   * and where it came from, so an AI handed only the third part of a long
   * article still knows what it is reading.
   */
  function pack(page, chunker) {
    var from = [page.byline && 'By ' + page.byline, page.published && 'Published ' + page.published]
      .filter(Boolean).join(' · ');
    var head = '# ' + page.title + '\nSource: ' + page.source + (from ? '\n' + from : '') + '\n\n';
    var packed = chunker.chunkBlocks(page.blocks, chunker.MAX_BODY - head.length);
    return {
      forced: packed.forced,
      items: packed.chunks.map(function (chunk) {
        return { body: head + chunk, summary: chunker.captureSummary(toPlain(chunk)) };
      })
    };
  }

  var API = { read: read, pack: pack, toMarkdown: toMarkdown, toPlain: toPlain };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = API;
  } else {
    root.SBPageClip = API;
  }

}(typeof globalThis !== 'undefined' ? globalThis : typeof self !== 'undefined' ? self : this));
