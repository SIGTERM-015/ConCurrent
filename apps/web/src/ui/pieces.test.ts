import { readdirSync, readFileSync } from 'node:fs';
import ts from 'typescript';
import { expect, it } from 'vitest';

// A piece of the screen is written once, in src/ui. The first class that a file there gives to an HTML tag is its name, so nobody
// keeps a list of them.
const src = new URL('../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, src), 'utf8');
/** What anybody may write: how something looks, not what it is. */
const LOOKS = ['action', 'actions', 'between', 'choice', 'error', 'grow', 'intro', 'plain', 'quiet', 'rows', 'side', 'small', 'sub', 'text', 'trouble', 'visually-hidden'];
/** Written by hand all the same. These only go down. */
const BY_HAND: Record<string, number> = {
  // The languages, which are several buttons in one row.
  'screens/Account.tsx': 1,
  // A step back inside a sheet, without an address.
  'screens/Chooser.tsx': 1,
  // A list that a screen reader counts.
  'screens/History.tsx': 1,
  // A switch that turns from anywhere on its row.
  'screens/Permissions.tsx': 1,
};

const split = (text: string) => text.split(/\s+/).filter(Boolean);
/** The classes that can end up in the attribute. What a condition compares is not one. */
function classes(node: ts.Node): string[] {
  if (ts.isStringLiteralLike(node)) return split(node.text);
  if (ts.isConditionalExpression(node)) return [...classes(node.whenTrue), ...classes(node.whenFalse)];
  if (ts.isTemplateExpression(node)) return [...split(node.head.text), ...node.templateSpans.flatMap((span) => [...classes(span.expression), ...split(span.literal.text)])];
  if (ts.isBinaryExpression(node)) return [...(node.operatorToken.kind === ts.SyntaxKind.PlusToken ? classes(node.left) : []), ...classes(node.right)];
  return (ts.isJsxExpression(node) || ts.isParenthesizedExpression(node)) && node.expression ? classes(node.expression) : [];
}

/** Every word of a text in the code: a class may be put together far from its tag. */
const words = new Set<string>();
const uses: { file: string; line: number; all: string[] }[] = [];
for (const file of readdirSync(src, { recursive: true, encoding: 'utf8' })) {
  if (!/\.tsx?$/.test(file) || file.includes('.test.')) continue;
  const source = ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true);
  const visit = (node: ts.Node) => {
    if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddleOrTemplateTail(node)) for (const word of split(node.text)) words.add(word);
    // A component that takes a class says itself what it does with it.
    if (ts.isJsxAttribute(node) && node.name.getText() === 'class' && node.initializer && /^[a-z]/.test(node.parent.parent.tagName.getText()))
      uses.push({ file, line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1, all: classes(node.initializer) });
    ts.forEachChild(node, visit);
  };
  visit(source);
}

it('is not written again on a screen', () => {
  const pieces = new Map(uses.flatMap(({ file, all: [name] }) => (file.startsWith('ui/') && name && !LOOKS.includes(name) ? [[name, file] as const] : [])));
  const found: Record<string, string[]> = {};
  for (const { file, line, all } of uses)
    if (!file.startsWith('ui/')) for (const name of all) if (pieces.has(name)) (found[file] ??= []).push(`${file}:${line} writes "${name}" by hand, and ${pieces.get(name)} has it`);
  const wrong = [...new Set([...Object.keys(found), ...Object.keys(BY_HAND)])].filter((file) => (found[file]?.length ?? 0) !== (BY_HAND[file] ?? 0));
  expect(wrong.flatMap((file) => [`${file}: ${found[file]?.length ?? 0}, and BY_HAND says ${BY_HAND[file] ?? 0}`, ...(found[file] ?? [])])).toEqual([]);
});

it('has a style for every class, and uses every style and every icon', () => {
  const css = read('styles.css').replace(/\/\*[\s\S]*?\*\/|\{[^{}]*\}/g, ' ');
  const styled = new Set([...css.matchAll(/\.([a-z][\w-]*)/gi)].map((match) => match[1]!));
  const icons = [...read('ui/icons.tsx').matchAll(/^ {2}(\w+): '[mM]/gm)].map((match) => match[1]!);
  expect({
    'styles that nobody has': [...styled].filter((name) => !words.has(name)),
    'classes without a style': [...new Set(uses.flatMap(({ all }) => all))].filter((name) => !styled.has(name)),
    'icons that nobody shows': icons.filter((name) => !words.has(name)),
  }).toEqual({ 'styles that nobody has': [], 'classes without a style': [], 'icons that nobody shows': [] });
});
