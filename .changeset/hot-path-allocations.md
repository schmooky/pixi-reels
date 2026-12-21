---
'pixi-reels': minor
---

Perf: far less garbage per spin and per cascade. Measured with V8's sampling heap profiler on the test harness, a 5x3 spin allocates about 40% less per round and a 3-level 6x5 cascade about 18% less (the engine's own share: about 50% and 30% less).

- Events: `emit` no longer copies the listener list or builds an argument array per call (listener lists are replaced, not changed, when a listener is added or removed; 0 to 4 arguments are passed through as they are). New `hasListeners(event)`; the engine skips building the payload of `phase:step` and the per-cell cascade symbol events when nothing hears them.
- Phase steps: one context object per step, with its abort controller, `wait` and `until` made only when the step uses them, and no copy of the context per step. `ctx.quickened` now reads live inside a step, as documented. `phase.run()` no longer wraps its promise in a second one. A stopping reel reads its brake settings each frame without rebuilding the phase's profile.
- Per wrap and per placed cell: a `StaticSpinSymbol` joining a spinning reel no longer wakes its live inner symbol (for Spine, a pooled skeleton and its idle track) only to put it back to sleep; random draws look their table up by index instead of building two key strings; placed symbols are sized without intermediate objects.
- Curved reels: a cell's projected quad is computed with plain numbers, one object per cell per frame instead of about twelve.
- The clock's sweep, the controller's frame loop and cascade tracks (now typed arrays) make nothing per frame.
