---
'pixi-reels': minor
---

Add: typed symbol ids. `new ReelSetBuilder<Id>()` checks ids in `register`, `weights`, `symbolData` and `initialFrame`, and `build()` returns a `ReelSet<Id>` whose `setResult`, `setColumn`, `setSymbolAt`, `pin`, `getVisibleGrid`, `getTargets` and `spin()` result use the same union. The type parameter defaults to `string`, so existing code compiles unchanged.
