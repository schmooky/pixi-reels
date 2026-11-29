---
'pixi-reels': patch
---

Fix: an error for a renamed v1 name no longer tells you to run `npx pixi-reels-codemod v1-to-v2`. That package is not on npm, so the command fetched whatever anyone published under the name; the error now points at the codemod in the 2.0 migration guide, which runs it from a clone of the repository.
