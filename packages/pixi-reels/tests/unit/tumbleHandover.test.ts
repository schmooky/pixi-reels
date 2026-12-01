/**
 * `tumble({ handover: 'reel' })` and `tumble({ fall: { overlap } })`: the
 * board is never empty on a tumble spin. With `'reel'` each reel drops in as
 * soon as its own fall is over, instead of every reel waiting for the slowest
 * one; with `overlap` a reel's drop-in starts while its last symbols are
 * still falling out.
 */
import gsap from 'gsap';
import { describe, expect, it } from 'vitest';
import { ReelSetBuilder } from '../../src/core/ReelSetBuilder.js';
import { createTestReelSet } from '../../src/testing/index.js';
import type { TumbleConfig } from '../../src/cascade/TumbleConfig.js';

const GRID = [{ visible: ['a', 'b', 'c'] }, { visible: ['b', 'c', 'a'] }, { visible: ['c', 'a', 'b'] }];

/**
 * Drive gsap off the test's ticker, carrying on from where gsap's clock is.
 * Its clock is global: a second harness that restarted it from 0 would leave
 * every new tween waiting out the time the first one ran.
 */
function driveGsap(ticker: { lastTime: number; add: (fn: () => void) => unknown; remove: (fn: () => void) => unknown }): () => void {
  gsap.ticker.remove(gsap.updateRoot);
  const origin = gsap.globalTimeline.time() - ticker.lastTime / 1000;
  const driver = (): void => gsap.updateRoot(origin + ticker.lastTime / 1000);
  ticker.add(driver);
  return () => { ticker.remove(driver); };
}

function make(tumble: TumbleConfig) {
  const h = createTestReelSet({ reels: 3, visibleCells: 3, symbolIds: ['a', 'b', 'c', 'd'], gsap, tumble });
  // 400 ms between reels starting their fall, none between their drop-ins.
  h.reelSet.speed.addProfile('t', {
    name: 't', spinDelay: 400, spinSpeed: 30, stopDelay: 400, anticipationDelay: 0,
    bounceDistance: 0, bounceDuration: 0, accelerationEase: 'none', decelerationEase: 'none',
    accelerationDuration: 0, minimumSpinTime: 0,
  });
  h.reelSet.setSpeed('t');
  const stop = driveGsap(h.ticker);
  return { ...h, destroy: () => { stop(); h.destroy(); } };
}

/** Run one tumble spin; record when each reel's fall ended and drop-in started. */
async function tumbleRound(h: ReturnType<typeof make>) {
  const times: Record<string, number[]> = { fallStart: [], fallEnd: [], dropInStart: [], landed: [] };
  let now = 0;
  h.reelSet.events.on('cascade:fall:start', ({ reelIndex }) => { times.fallStart[reelIndex] = now; });
  h.reelSet.events.on('cascade:fall:end', ({ reelIndex }) => { times.fallEnd[reelIndex] = now; });
  h.reelSet.events.on('cascade:dropIn:start', ({ reelIndex }) => { times.dropInStart[reelIndex] = now; });
  h.reelSet.events.on('spin:reelLanded', (i) => { times.landed[i] = now; });
  let done = false;
  const spin = h.reelSet.spin({ mode: 'cascade' }).then(() => { done = true; });
  h.reelSet.setResult(GRID);
  for (let i = 0; i < 1000 && !done; i++) {
    h.ticker.tick(16);
    now += 16;
    await new Promise((r) => setTimeout(r, 0));
  }
  await spin;
  expect(h.reelSet.getVisibleGrid()).toEqual(GRID.map((c) => c.visible));
  return times;
}

const FALL = { duration: 300, ease: 'none', cellStagger: 0 } as const;
const DROP = { duration: 300, ease: 'none', cellStagger: 0 } as const;

describe("tumble({ handover: 'reel' })", () => {
  it("'board' (default): no reel drops in until the last reel has fallen", async () => {
    const h = make({ fall: FALL, dropIn: DROP });
    try {
      const t = await tumbleRound(h);
      const lastFall = Math.max(...t.fallEnd);
      for (const at of t.dropInStart) expect(at).toBeGreaterThanOrEqual(lastFall);
    } finally {
      h.destroy();
    }
  });

  it("'reel': each reel drops in right after its own fall, while later reels still fall", async () => {
    const h = make({ fall: FALL, dropIn: DROP, handover: 'reel' });
    try {
      const t = await tumbleRound(h);
      // Reel 0 is filling before reel 2 has even finished falling.
      expect(t.dropInStart[0]).toBeLessThan(t.fallEnd[2]);
      // Each reel's drop-in follows its own fall at once: no stopDelay on top.
      for (let r = 0; r < 3; r++) expect(t.dropInStart[r] - t.fallEnd[r]).toBeLessThanOrEqual(32);
      // The fall's stagger carries through to the landings.
      expect(t.landed[0]).toBeLessThan(t.landed[1]);
      expect(t.landed[1]).toBeLessThan(t.landed[2]);
    } finally {
      h.destroy();
    }
  });
});

describe("handover: 'reel' and refills", () => {
  it('leaves the stop stagger of a refill alone (a refill has no fall)', async () => {
    const h = make({ fall: FALL, dropIn: DROP, handover: 'reel' });
    try {
      await tumbleRound(h);
      const starts: number[] = [];
      let now = 0;
      h.reelSet.events.on('cascade:dropIn:start', ({ reelIndex }) => { starts[reelIndex] = now; });
      let done = false;
      const p = h.reelSet
        .refill({ winners: [0, 1, 2].map((reel) => ({ reel, cell: 2 })), grid: GRID.map((c) => ({ visible: ['d', ...c.visible.slice(0, 2)] })) })
        .then(() => { done = true; });
      for (let i = 0; i < 1000 && !done; i++) {
        h.ticker.tick(16);
        now += 16;
        await new Promise((r) => setTimeout(r, 0));
      }
      await p;
      // stopDelay 400 still staggers the refill's drop-ins.
      expect(starts[1] - starts[0]).toBeGreaterThanOrEqual(380);
      expect(starts[2] - starts[1]).toBeGreaterThanOrEqual(380);
    } finally {
      h.destroy();
    }
  });

  it("is read from the profile the spin started on, over the builder's 'board'", async () => {
    const h = make({ fall: FALL, dropIn: DROP });
    try {
      h.reelSet.speed.addProfile('t2', { ...h.reelSet.speed.active, name: 't2', tumble: { handover: 'reel' } });
      h.reelSet.setSpeed('t2');
      const t = await tumbleRound(h);
      expect(t.dropInStart[0]).toBeLessThan(t.fallEnd[2]);
    } finally {
      h.destroy();
    }
  });
});

describe('tumble({ fall: { overlap } })', () => {
  it('never hands over before the last cell has started falling, however long the overlap', async () => {
    const h = make({ fall: { duration: 200, ease: 'none', cellStagger: 150, overlap: 5000 }, dropIn: DROP, handover: 'reel' });
    try {
      const fell = new Set<string>();
      h.reelSet.events.on('cascade:fall:symbol', ({ reelIndex, cellIndex }) => fell.add(`${reelIndex}:${cellIndex}`));
      await tumbleRound(h);
      // Every cell of every reel started its fall, with its event.
      expect(fell.size).toBe(9);
    } finally {
      h.destroy();
    }
  });

  it('starts the drop-in before the old symbols are out, and returns them to the pool after', async () => {
    const h = make({ fall: { ...FALL, overlap: 200 }, dropIn: DROP, handover: 'reel' });
    try {
      const reel = h.reelSet.reels[0];
      const old = Array.from({ length: 3 }, (_, c) => reel.getSymbolAt(c));
      let stillFalling = 0;
      h.reelSet.events.on('cascade:dropIn:start', ({ reelIndex }) => {
        if (reelIndex !== 0) return;
        // The old symbols are mid-air, still drawn, and no longer on the strip.
        stillFalling = old.filter((s) => s.view.parent && s.view.alpha > 0).length;
        for (let c = 0; c < 3; c++) expect(old).not.toContain(reel.getSymbolAt(c));
      });
      const t = await tumbleRound(h);
      expect(stillFalling).toBe(3);
      // Handed over 200 ms early: the drop-in starts ~100 ms into the 300 ms fall.
      expect(t.dropInStart[0] - t.fallStart[0]).toBeLessThan(200);
      // Once their fall is over they are back in the pool: none is left in
      // reel 0's container off its strip (the pool may hand one to a later
      // reel, which is fine).
      for (const s of old) {
        if (s.view.parent === reel.container) expect(reel.symbols).toContain(s);
      }
    } finally {
      h.destroy();
    }
  });

  it('a destroyed set ends the flights with it', async () => {
    const h = make({ fall: { ...FALL, overlap: 250 }, dropIn: DROP, handover: 'reel' });
    void h.reelSet.spin({ mode: 'cascade' }).catch(() => {});
    h.reelSet.setResult(GRID);
    for (let i = 0; i < 6; i++) {
      h.ticker.tick(16);
      await new Promise((r) => setTimeout(r, 0));
    }
    expect(() => h.destroy()).not.toThrow();
  });

  it('rejects a negative overlap and an unknown handover at build time', () => {
    expect(() => new ReelSetBuilder().tumble({ fall: { overlap: -1 } })).toThrow(RangeError);
    expect(() => new ReelSetBuilder().tumble({ handover: 'column' as never })).toThrow(/'board' or 'reel'/);
  });
});
