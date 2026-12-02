/**
 * Compile-time probes for `dim()` / `dimSymbols()` options: `except` and
 * `only` name the cells either way round, never both. Nothing runs; see
 * profileCompat.types.ts for how the claims are checked.
 */
import type { BoardGrid } from '../../src/board/BoardGrid.js';
import type { HoldAndWinBoard } from '../../src/board/HoldAndWinBoard.js';

declare const grid: BoardGrid;
declare const board: HoldAndWinBoard;
const a = { reel: 0, cell: 0 };

grid.dim();
grid.dim({ except: [a], amount: 0.5 });
grid.dim({ only: [a], fade: 0 });
grid.dimSymbols({ only: [] });
board.dim({ only: [a] });
board.dimSymbols({ except: [a] });

// @ts-expect-error except and only together
grid.dim({ except: [a], only: [a] });
// @ts-expect-error except and only together
grid.dimSymbols({ except: [], only: [] });
// @ts-expect-error except and only together
board.dim({ except: [a], only: [a] });
