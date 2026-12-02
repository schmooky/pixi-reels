// The spin lifecycle, drawn live with pixi-silk: one lane per reel under the board, a bar per
// phase in the phase's colour, timed off the reel's own phase:enter events.
import type { RecipeContext, RecipeResult } from '@pixi-reels/kit';
import { PHASE_CARD_COLORS } from 'pixi-reels';
import { DebugPlaque } from 'pixi-reels/debug';
import { SilkGraphics } from 'pixi-silk';
import { Container } from 'pixi.js';
import { genericSet, roundLoop } from './shared.js';

const PHASES = ['start', 'spin', 'anticipation', 'stop', 'landed'] as const;
const WINDOW_MS = 3400;
const LANE_H = 14;
const LANE_GAP = 8;

export default async function scene({ app }: RecipeContext): Promise<RecipeResult> {
  const root = new Container();
  const reelSet = await genericSet(app);
  root.addChild(reelSet);

  const width = reelSet.width;
  const top = reelSet.height + 34;
  const lanes = new SilkGraphics();
  lanes.y = top;
  root.addChild(lanes);

  // The legend: one pill per phase.
  let x = 0;
  for (const p of PHASES) {
    const pill = new DebugPlaque({ text: p.toUpperCase(), accent: PHASE_CARD_COLORS[p], color: 0x0b0e14, fill: PHASE_CARD_COLORS[p], fillAlpha: 1, radius: 'pill', padding: [10, 4], fontSize: 12 });
    pill.position.set(x, top + 5 * (LANE_H + LANE_GAP) + 10);
    root.addChild(pill);
    x += pill.width + 8;
  }

  // Per reel: [phase, startMs] pairs since the round's spin:start.
  let t0 = performance.now();
  let spans: Array<Array<[string, number]>> = reelSet.reels.map(() => []);
  reelSet.events.on('spin:start', () => {
    t0 = performance.now();
    spans = reelSet.reels.map(() => []);
  });
  reelSet.reels.forEach((reel, i) => {
    reel.events.on('phase:enter', (name: string) => spans[i].push([name, performance.now() - t0]));
    reel.events.on('phase:exit', () => spans[i].push(['landed', performance.now() - t0]));
  });

  const draw = () => {
    const now = performance.now() - t0;
    lanes.clear();
    for (let i = 0; i < spans.length; i++) {
      const y = i * (LANE_H + LANE_GAP);
      lanes.roundRect(0, y, width, LANE_H, LANE_H / 2).fill({ color: 0xffffff, alpha: 0.06 });
      const s = spans[i];
      for (let k = 0; k < s.length; k++) {
        const [phase, from] = s[k];
        const to = Math.min(k + 1 < s.length ? s[k + 1][1] : now, phase === 'landed' ? from + 260 : Number.POSITIVE_INFINITY);
        const x0 = (Math.min(from, WINDOW_MS) / WINDOW_MS) * width;
        const x1 = (Math.min(to, WINDOW_MS) / WINDOW_MS) * width;
        if (x1 - x0 < 1) continue;
        lanes.roundRect(x0, y, x1 - x0, LANE_H, LANE_H / 2).fill(PHASE_CARD_COLORS[phase] ?? PHASE_CARD_COLORS.other);
      }
    }
  };
  app.ticker.add(draw);
  const stop = roundLoop(reelSet, 1400);

  app.stage.addChild(root);
  return { reelSet, stage: root, cleanup: () => { stop(); app.ticker.remove(draw); } };
}
