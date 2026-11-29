---
'pixi-reels': patch
---

Fix: a `WinPresenter.show()` that starts while another is running now replaces it cleanly: the old one's `win:end('aborted')` fires before the new `win:start` and the new win keeps its dim, because `abort()` now ends a presentation at once instead of when its in-flight animations settle.
