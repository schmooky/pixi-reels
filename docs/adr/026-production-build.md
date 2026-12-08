# ADR 026: A production build with short error codes

## Status: Accepted (6.0)

## Context

pixi-reels fails loud. Every misuse throws with a message that says what went
wrong, which call caused it and what to do instead, and the v1 rename guards
name the 2.0 spelling of an old option. That text is the point in development
and dead weight in a shipped game: after ADR 025 moved the optional mechanics
out, long string literals were still about 10% of a line slot's minified
bundle, most of them inside `throw` statements.

Two things had to hold:

- the checks keep running in production. A game that misuses the API in a
  path QA never hit must still fail at the call, not corrupt a round
- a developer never has to configure anything to get the full text while
  working

## Decision

The package ships two builds of the same source, and the bundler picks one
through an export condition.

- `dist/` is the development build, unchanged: full messages, rename guards.
  It is what every entry resolves to by default.
- `dist/prod/` is the production build, under the `production` condition of
  every entry in the `exports` map. Vite and webpack set that condition in a
  production build. esbuild and Rollup need it configured, and without it
  they get the development build, which is the safe direction to fail in.

The production build is the development build with the prose taken out, by a
Vite plugin (`build/quietMessages.ts`) that rewrites each module as it loads:

- the message argument of `new Error()`, `RangeError` and `TypeError`, and of
  the builder's `errors.push()`, becomes `pixi-reels E1a2b3c [values]`: a
  code, then the values the message was filled with, in order. The code is
  the first six hex digits of the SHA-1 of the message template, so a message
  keeps its code until its wording changes, and two templates sharing a code
  fail the build
- a `notice*()` call keeps its code and detail and loses its message, so
  `onNotice` listeners and log levels behave the same
- `src/config/v1Renames.ts` is replaced by no-ops, so the rename guards and
  their tables are not in the build at all
- `messages.json`, emitted next to the build and exported as
  `pixi-reels/messages.json`, maps every code to its template, `{0}`, `{1}`
  marking the values

The source stays as it is. There is no `__DEV__` constant to define, so the
docs site, Vitest, the e2e fixture and the kit, which all run the source,
need no configuration and always see the full text.

The production build has no source maps (the rewrite does not keep one). It
has no types of its own either: both builds export the same names with the
same types, from the development build's `.d.ts`.

## Consequences

- A line slot on `pixi-reels/core` goes from 39.6 KB to 35.4 KB gzipped, and
  `pixi-reels` from 59.5 KB to 52.5 KB. The size check now measures the
  production build, since that is what a game ships.
- A production error is a code. To read it, reproduce on the development
  build or look the code up in `messages.json`. The values in the brackets
  are the ones the full message would have shown.
- Code that reads an error's message at runtime sees the code in production.
  Nothing in the engine branches on message text.
- A notice's `message` is empty in production; its `code` is not.
- A message nested inside another message's arguments would be lost in the
  rewrite. None exists, and the build fails if one appears.

## Alternatives considered

1. **`process.env.NODE_ENV` checks in the source**, as React and Vue do.
   One build, and bundlers drop the dead branch. But a consumer without a
   bundler define crashes on `process`, every source consumer in this repo
   would need the define, and each of the nearly 300 message sites would need its
   own guard.
2. **A `__DEV__` constant**, replaced at build time. Same single build, but
   every tool that runs the source has to define it, and a missed define is
   a `ReferenceError`.
3. **Shorter messages everywhere.** The messages are the documentation a
   developer sees first. Shortening them for every build trades the main
   reason they exist for a few KB.
4. **Drop the rename guards outright.** They date from 2.0, but they are
   still the clearest answer to a v1 snippet pasted from an old tutorial.
   Development-only keeps that and costs production nothing.
