---
'pixi-reels': minor
---

Add: a production build with short error codes (ADR 026). Bundlers that set the `production` export condition (Vite and webpack in production mode) now get `dist/prod`, the same code with the message text taken out: an error reads `pixi-reels E1a2b3c [values]`, a console notice keeps its code and drops its text, and the v1 rename guards are gone. Every check still runs. A line slot is about 4 KB gzipped smaller. Development keeps every message, and `pixi-reels/messages.json` maps each code to its message. esbuild and Rollup get the production build once `production` is added to their conditions. Code that reads `error.message` or a notice's `message` at runtime sees the code, or an empty string, in a production bundle.
