/**
 * The production build's messages (ADR 026).
 *
 * pixi-reels ships two builds of the same source. The development build, the
 * default, says everything: every error explains what went wrong and what to
 * do, every notice reads as advice, and the v1 rename guards name the 2.0
 * spelling. The production build, which bundlers pick through the
 * `production` export condition, keeps the behaviour and drops the prose:
 *
 * - An error message becomes `pixi-reels E1a2b3c [args]`: a code for the
 *   message template, then the values the template was filled with. The
 *   templates are in `messages.json` next to the build, and the development
 *   build prints the full text.
 * - A notice keeps its code and loses its message.
 * - The v1 rename guards are gone: the module is replaced by no-ops.
 *
 * The source is not touched for any of this. The plugin rewrites the message
 * arguments of `new Error()` / `RangeError` / `TypeError`, of the builder's
 * `errors.push()` and of the `notice*()` calls, as the production build loads
 * each module.
 */
import { createHash } from 'node:crypto';
import ts from 'typescript';
import type { Plugin } from 'vite';

const ERRORS = new Set(['Error', 'RangeError', 'TypeError']);
const NOTICES = new Set(['noticeError', 'noticeWarn', 'noticeWarnOnce', 'noticeInfo']);

/** `src/config/v1Renames.ts` in the production build: the guards, with nothing to guard. */
const V1_RENAMES_STUB = `
export const V1_BUILDER_METHODS = {};
export const V1_OPTION_KEYS = {};
export const V1_OPTION_VALUES = {};
export function renamedMessage(context, v1, v2) { return context + '.' + v1 + ' is ' + v2 + ' since v2'; }
export function assertNoV1Keys() {}
export function assertNoV1Value() {}
`;

type Part = { text: string } | { expr: ts.Expression };

/** A message expression as its literal text and the expressions spliced into it. */
function flatten(e: ts.Expression): Part[] {
  if (ts.isParenthesizedExpression(e)) return flatten(e.expression);
  if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return [{ text: e.text }];
  if (ts.isTemplateExpression(e)) {
    const parts: Part[] = [{ text: e.head.text }];
    for (const span of e.templateSpans) parts.push({ expr: span.expression }, { text: span.literal.text });
    return parts;
  }
  if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    return [...flatten(e.left), ...flatten(e.right)];
  }
  return [{ expr: e }];
}

/**
 * Rewrite one module's messages. `messages` collects code -> template for the
 * whole build. Returns `null` when the module has no message to rewrite.
 */
export function quietSource(code: string, fileName: string, messages: Map<string, string>): string | null {
  const sf = ts.createSourceFile(fileName, code, ts.ScriptTarget.Latest, true);
  const edits: { start: number; end: number; text: string }[] = [];

  const shorten = (expr: ts.Expression): void => {
    const parts = flatten(expr);
    const literal = parts.map((p) => ('text' in p ? p.text : '')).join('');
    // `new Error(message)` with nothing literal in it: no prose to drop.
    if (!/[a-z]{2}/i.test(literal)) return;
    const args: string[] = [];
    const template = parts
      .map((p) => {
        if ('text' in p) return p.text;
        const source = p.expr.getText(sf);
        let index = args.indexOf(source);
        if (index === -1) index = args.push(source) - 1;
        return `{${index}}`;
      })
      .join('');
    const id = `E${createHash('sha1').update(template).digest('hex').slice(0, 6)}`;
    const known = messages.get(id);
    if (known !== undefined && known !== template) {
      throw new Error(`quietMessages: code ${id} is taken by two messages:\n  ${known}\n  ${template}`);
    }
    messages.set(id, template);
    const text =
      args.length === 0
        ? `'pixi-reels ${id}'`
        : `\`pixi-reels ${id} [${args.map((a) => `\${${a}}`).join(', ')}]\``;
    edits.push({ start: expr.getStart(sf), end: expr.getEnd(), text });
  };

  const visit = (node: ts.Node): void => {
    if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && ERRORS.has(node.expression.text)) {
      const message = node.arguments?.[0];
      if (message) shorten(message);
    } else if (ts.isCallExpression(node)) {
      const callee = node.expression;
      if (ts.isIdentifier(callee) && NOTICES.has(callee.text) && node.arguments.length >= 2) {
        const message = node.arguments[1];
        edits.push({ start: message.getStart(sf), end: message.getEnd(), text: "''" });
      } else if (
        ts.isPropertyAccessExpression(callee) &&
        callee.name.text === 'push' &&
        ts.isIdentifier(callee.expression) &&
        callee.expression.text === 'errors'
      ) {
        for (const message of node.arguments) shorten(message);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);

  if (edits.length === 0) return null;
  edits.sort((a, b) => a.start - b.start);
  for (let i = 1; i < edits.length; i++) {
    // A message inside another message's arguments would be lost in the
    // outer rewrite. None exists; fail the build if one appears.
    if (edits[i].start < edits[i - 1].end) {
      const { line } = sf.getLineAndCharacterOfPosition(edits[i].start);
      throw new Error(`quietMessages: ${fileName}:${line + 1} nests one message inside another.`);
    }
  }
  let out = code;
  for (let i = edits.length - 1; i >= 0; i--) {
    out = out.slice(0, edits[i].start) + edits[i].text + out.slice(edits[i].end);
  }
  return out;
}

/** The Vite plugin for the production build. Emits `messages.json`. */
export function quietMessages(): Plugin {
  const messages = new Map<string, string>();
  return {
    name: 'pixi-reels:quiet-messages',
    enforce: 'pre',
    load(id) {
      if (id.endsWith('/src/config/v1Renames.ts')) return V1_RENAMES_STUB;
      return null;
    },
    transform(code, id) {
      if (!id.includes('/src/') || !id.endsWith('.ts') || id.endsWith('/src/config/v1Renames.ts')) return null;
      const out = quietSource(code, id, messages);
      return out === null ? null : { code: out, map: null };
    },
    generateBundle() {
      const sorted = Object.fromEntries([...messages].sort(([a], [b]) => a.localeCompare(b)));
      this.emitFile({ type: 'asset', fileName: 'messages.json', source: `${JSON.stringify(sorted, null, 2)}\n` });
    },
  };
}
