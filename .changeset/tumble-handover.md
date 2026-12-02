---
'pixi-reels': minor
---

Add: `tumble({ handover: 'reel' })` lets each reel of a tumble spin drop in as soon as its own fall is over, instead of every reel waiting for the slowest one. The fall's stagger carries through, so the board is never empty. And `tumble({ fall: { overlap } })` starts a reel's drop-in that many ms before its fall ends, so the new symbols chase the old ones out; the falling symbols leave the strip at the handover and go back to the pool when their fall ends. Both can also be set in a speed profile's `tumble` (the profile the spin started on decides the handover; a live `setSpeed` does not change it mid-round). The overlap is capped at one symbol's fall, so every cell has started falling by the handover. Refills have no fall and keep their `stopDelay` stagger. The default (`'board'`, no overlap) is unchanged.
