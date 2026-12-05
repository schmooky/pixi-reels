/**
 * Compile-time probes for typed symbol ids: `new ReelSetBuilder<Id>()` makes
 * the set's result grids, pins and weights take only those ids. Nothing runs;
 * see profileCompat.types.ts for how the claims are checked.
 */
import { ReelSetBuilder } from '../../src/core/ReelSetBuilder.js';
import type { ReelSet } from '../../src/core/ReelSet.js';
import { HeadlessSymbol } from '../../src/testing/HeadlessSymbol.js';

type Id = 'cherry' | 'seven' | 'wild';

const builder = new ReelSetBuilder<Id>()
  .symbols((r) => {
    r.register('cherry', HeadlessSymbol, {});
    // @ts-expect-error not one of the set's ids
    r.register('lemon', HeadlessSymbol, {});
  })
  .weights({ cherry: 10, seven: 2 })
  .initialFrame([{ visible: ['cherry', 'seven', 'wild'] }]);

// @ts-expect-error not one of the set's ids
builder.weights({ lemon: 1 });

declare const set: ReelSet<Id>;
set.setResult([{ visible: ['cherry', 'wild', 'seven'], data: [{ value: 5 }] }]);
// @ts-expect-error not one of the set's ids
set.setResult([{ visible: ['cherry', 'lemon', 'seven'] }]);
set.pin(0, 0, 'wild');
// @ts-expect-error not one of the set's ids
set.pin(0, 0, 'lemon');

async function round(): Promise<void> {
  const result = await set.spin();
  const first: Id = result.symbols[0][0];
  const grid: Id[][] = set.getVisibleGrid();
  void first;
  void grid;
}
void round;

// A typed set still goes where an untyped one is expected.
const untyped: ReelSet = set;
void untyped;
