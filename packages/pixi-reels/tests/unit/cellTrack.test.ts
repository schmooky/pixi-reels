/**
 * CellTrack, the one animation a reel's cascade fall or drop-in runs as:
 * cells in start order, each eased from where it is when it starts to its
 * end, and the track reusable once its run is over.
 */
import { describe, expect, it } from 'vitest';
import { Container } from 'pixi.js';
import { CellTrack, type CellTrackHost } from '../../src/cascade/CellTrack.js';
import { ReelClock } from '../../src/utils/ReelClock.js';

function host(log: string[] = []): CellTrackHost {
  return {
    onCellStart: (_t, i) => log.push(`start ${i}`),
    onCellEnd: (_t, i) => log.push(`end ${i}`),
    onHandOver: () => log.push('handover'),
    onTrackComplete: () => log.push('complete'),
  };
}

describe('CellTrack', () => {
  it('moves more cells than its first buffer holds, each to its exact end, in start order', () => {
    const clock = new ReelClock();
    const log: string[] = [];
    const views = Array.from({ length: 21 }, (_, i) => {
      const view = new Container();
      view.y = -100 * i;
      return view;
    });
    const track = CellTrack.from([]).begin(host(log), 'y', 0.1, 'power2.out');
    views.forEach((view, i) => track.cell(view, i * 0.01, 500 + i));
    clock._run(track.sealed());
    expect(track.cellCount).toBe(21);
    expect(track.startOf(20)).toBeCloseTo(0.2, 9);
    for (let i = 0; i < 40; i++) clock.advance(16);
    views.forEach((view, i) => expect(view.y).toBe(500 + i));
    expect(log.filter((l) => l.startsWith('start')).map((l) => Number(l.slice(6)))).toEqual(
      Array.from({ length: 21 }, (_, i) => i),
    );
    expect(log.at(-1)).toBe('complete');
    clock.destroy();
  });

  it('is handed out again from its pool once its run is over, and not while it runs', () => {
    const clock = new ReelClock();
    const pool: CellTrack[] = [];
    const first = CellTrack.from(pool).begin(host(), 'x', 0.05, 'sine.out');
    first.cell(new Container(), 0, 10);
    clock._run(first.sealed());
    expect(CellTrack.from(pool)).not.toBe(first);
    expect(pool).toHaveLength(2);
    for (let i = 0; i < 10; i++) clock.advance(16);
    expect(CellTrack.from(pool)).toBe(first);
    clock.destroy();
  });
});
