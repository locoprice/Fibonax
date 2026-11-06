// chime.js: the Pomodoro timer's chime, written once.
//
// Two soft bell tones made by the browser, so the extension ships no sound
// file. Two places play it:
//
//   extension/offscreen/chime.html   Chrome: the background opens it as an
//                                    offscreen page when a phase ends
//   extension/content/focus-break.js Safari, which has no offscreen pages: the
//                                    background asks the open tab to play it
(function(root) {
  'use strict';

  function play() {
    var ctx = new AudioContext();
    if (ctx.state === 'suspended') ctx.resume();
    [[880, 0], [1318.5, 0.18]].forEach(function(tone) {
      var osc = ctx.createOscillator();
      var gain = ctx.createGain();
      var at = ctx.currentTime + tone[1];
      osc.type = 'sine';
      osc.frequency.value = tone[0];
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(0.25, at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 1.6);
      osc.connect(gain).connect(ctx.destination);
      osc.start(at);
      osc.stop(at + 1.7);
    });
  }

  root.SBChime = { play: play };

}(typeof globalThis !== 'undefined' ? globalThis : self));
