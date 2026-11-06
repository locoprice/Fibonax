// chime.js: the Pomodoro timer's chime, on Chrome.
//
// A Manifest V3 service worker cannot play sound, so background.js opens this
// page as an offscreen document (sbFocusChime) when a work session or a break
// ends, and it plays as soon as it loads. The tones live in shared/chime.js.
// Chrome closes the page by itself after 30 silent seconds.
(function() {
  'use strict';
  try {
    self.SBChime.play();
  } catch (e) {
    console.error('[Fibonax] Could not play the Pomodoro timer chime:', e);
  }
})();
