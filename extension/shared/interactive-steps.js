// interactive-steps.js: the "Interactive Steps" prompt setting, decided once.
//
// When the switch is on, a prompt handed out by Fibonax starts with a block
// that asks the AI to work one step at a time and wait for the user between
// steps. Every surface that hands out a prompt carries the switch:
//
//   extension/popup/popup.js          Prompts tab, copy
//   extension/content/content.js      the """ picker and """shortcut, insert
//   app/public/mobile/index.html      Prompts page, copy and share (generated copy)
//   app/src/lib/interactiveSteps.ts   dashboard preview window, copy (TS copy)
//
// The block is added when a prompt leaves Fibonax and is never saved into
// the prompt, so switching it off gives back exactly the text that was written.
//
// A prompt can also carry Interactive Steps of its own, set in the dashboard's
// prompt editor and kept on its Objective block: `steps: {on, list}`, each step
// `{text, then}`. That block is part of the prompt's saved text (promptSection),
// so it reaches every surface by itself, and `apply` never adds a second one.
//
// The setting belongs to the device, not the account. The extension keeps it in
// chrome.storage.local, where content.js follows it live. The web surfaces keep
// it under the same key in localStorage: the dashboard and mobile are served
// from one origin and read one key.
//
// scripts/check-interactive-steps.js pins the behaviour, compares the dashboard
// copy, and writes the mobile copy (--write).
(function(root) {
  'use strict';

  var KEY = 'sb_interactive_steps_enabled';

  var OPEN = '<INTERACTIVE_STEPS>';

  var BLOCK = [
    OPEN,
    'Work through this task with me one step at a time.',
    '1. Start by listing the steps you plan to take, one short line each, and ask me to confirm the plan.',
    '2. Then complete one step per reply. Show the result of that step and stop.',
    '3. End each reply with one short question: continue, change something, or skip ahead.',
    '4. Wait for my answer before you start the next step. Apply any change I ask for first.',
    '5. After the last step, give me the complete final result in one piece.',
    'If this prompt also asks you to ask me clarifying questions, ask them before you list the steps.',
    '</INTERACTIVE_STEPS>'
  ].join('\n');

  // What the AI does when a step of the person's own is done. 'wait' is the
  // default, and what any value this version does not know reads as.
  var THEN = {
    wait: 'Then stop and wait for my answer.',
    choose: 'Give me 3 different versions of it, then stop and wait for me to choose one.',
    go: 'Then go straight on to the next step.'
  };
  var THEN_LAST_GO = 'Then finish.';

  // The steps these prompt blocks carry: each on one line, blank ones left out.
  function stepsOf(blocks) {
    var task = (Array.isArray(blocks) ? blocks : []).filter(function(b) { return b && b.type === 'objective'; })[0];
    var stored = task && task.steps;
    var list = stored && Array.isArray(stored.list) ? stored.list : [];
    return {
      on: !!stored && stored.on === true,
      list: list
        .filter(function(s) { return s && typeof s.text === 'string'; })
        .map(function(s) {
          return {
            text: s.text.replace(/\s+/g, ' ').trim(),
            then: s.then === 'choose' || s.then === 'go' ? s.then : 'wait'
          };
        })
        .filter(function(s) { return s.text !== ''; })
    };
  }

  // The block for a list of steps. Without any, the AI plans its own: BLOCK.
  function section(list) {
    if (!list.length) return BLOCK;
    var lines = [OPEN, 'Work through this task with me in these steps, in this order:'];
    list.forEach(function(step, i) {
      var last = i === list.length - 1;
      lines.push((i + 1) + '. ' + step.text);
      lines.push('   ' + (last && step.then === 'go' ? THEN_LAST_GO : THEN[step.then]));
    });
    return lines.concat([
      'Show the result of each step. When a step tells you to stop, end your reply there.',
      'Apply any change I ask for before you go on.',
      'After the last step, give me the complete final result in one piece.',
      'If this prompt also asks you to ask me clarifying questions, ask them before the first step.',
      '</INTERACTIVE_STEPS>'
    ]).join('\n');
  }

  // What a prompt's own switch writes into its text: nothing while it is off.
  function promptSection(blocks) {
    var steps = stepsOf(blocks);
    return steps.on ? section(steps.list) : '';
  }

  // The extension stores a boolean and localStorage stores a string. Only an
  // explicit "on" counts, so nothing stored means off.
  function isOn(value) {
    return value === true || value === 'true';
  }

  // The extension's own storage, or null on a web page.
  function extensionStorage() {
    var c = root.chrome;
    if (!c || !c.storage || !c.storage.local || !c.runtime) return null;
    return c.storage.local;
  }

  // cb(on) once the stored value is known.
  function load(cb) {
    var store = extensionStorage();
    if (store) {
      try {
        store.get(KEY, function(d) {
          cb(!root.chrome.runtime.lastError && isOn(d && d[KEY]));
        });
      } catch (e) {
        // A page left open across an extension reload has lost its context.
        // It keeps the default until it is reloaded, like every other setting.
        cb(false);
      }
      return;
    }
    try {
      cb(isOn(root.localStorage.getItem(KEY)));
    } catch (e) {
      console.error('Interactive Steps: could not read the setting on this device:', e);
      cb(false);
    }
  }

  function save(on) {
    var store = extensionStorage();
    if (store) {
      var patch = {};
      patch[KEY] = on === true;
      store.set(patch, function() {
        if (root.chrome.runtime.lastError) {
          console.error('Interactive Steps: could not save the setting:', root.chrome.runtime.lastError.message);
        }
      });
      return;
    }
    try {
      root.localStorage.setItem(KEY, on === true ? 'true' : 'false');
    } catch (e) {
      console.error('Interactive Steps: could not save the setting on this device:', e);
    }
  }

  // The text a prompt hands out. The block goes first, then a blank line, then
  // the prompt. An empty prompt stays empty, and a prompt that already carries
  // a block, its own included, is left alone, so no text ever has two.
  function apply(text, on) {
    var body = text == null ? '' : String(text);
    if (!on || !body.trim()) return body;
    if (/(^|\n)\s*<INTERACTIVE_STEPS>\s*\n/.test(body)) return body;
    return BLOCK + '\n\n' + body;
  }

  var API = {
    KEY: KEY,
    BLOCK: BLOCK,
    promptSection: promptSection,
    isOn: isOn,
    load: load,
    save: save,
    apply: apply
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = API;
  } else {
    root.SBInteractiveSteps = API;
  }

}(typeof globalThis !== 'undefined' ? globalThis : typeof self !== 'undefined' ? self : this));
