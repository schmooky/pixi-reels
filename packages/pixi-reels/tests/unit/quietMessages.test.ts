/**
 * ADR 026: the production build rewrites message arguments, nothing else.
 * `quietSource` is the rewrite the `vite build --mode quiet` plugin applies
 * to every module; these pin what it turns each kind of message into.
 */
import { describe, it, expect } from 'vitest';
import { quietSource } from '../../build/quietMessages.js';

function quiet(code: string, messages = new Map<string, string>()) {
  return { out: quietSource(code, 'm.ts', messages), messages };
}

describe('quietSource', () => {
  it('turns an error message into a code and the values it was filled with', () => {
    const { out, messages } = quiet(
      "throw new RangeError(`pin(): reel ${reel} out of range [0, ${this._reels.length})`);",
    );
    const [[id, template]] = [...messages];
    expect(id).toMatch(/^E[0-9a-f]{6}$/);
    expect(template).toBe('pin(): reel {0} out of range [0, {1})');
    expect(out).toBe(`throw new RangeError(\`pixi-reels ${id} [\${reel}, \${this._reels.length}]\`);`);
  });

  it('reads concatenations, and gives a repeated value one slot', () => {
    const { messages } = quiet(
      "throw new Error(`${what} needs '${f}'. ` + 'Add it with import { ' + `${f} }`);",
    );
    expect([...messages.values()]).toEqual(["{0} needs '{1}'. Add it with import { {1} }"]);
  });

  it('gives a message with no values a plain string', () => {
    const { out, messages } = quiet("errors.push('reels() must be called with a positive number.');");
    expect(out).toBe(`errors.push('pixi-reels ${[...messages.keys()][0]}');`);
  });

  it('drops a notice message and keeps its code and detail', () => {
    const { out } = quiet("noticeWarnOnce('quicken-cascade', 'a long ' + 'explanation', err);");
    expect(out).toBe("noticeWarnOnce('quicken-cascade', '', err);");
  });

  it('leaves a message with no prose in it, and code that is not a message', () => {
    expect(quiet('throw new Error(msg); const s = `reel ${i} landed`;').out).toBeNull();
  });

  it('the same template is one code wherever it appears', () => {
    const messages = new Map<string, string>();
    quiet("throw new Error('nothing to land on yet');", messages);
    quiet("throw new TypeError('nothing to land on yet');", messages);
    expect(messages.size).toBe(1);
  });
});
