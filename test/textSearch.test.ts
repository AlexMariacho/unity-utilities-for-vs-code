import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildSearchPattern, compactLine, compileFileMask, findMatches } from '../src/core/textSearch';

const find = (text: string, query: string, o = {}) =>
  findMatches(text, buildSearchPattern({ query, matchCase: false, wholeWord: false, regex: false, ...o }), 100).map((m) => `${m.line}:${m.character}:${m.length}`);

test('finds matches with line positions', () => {
  assert.deepEqual(find('ab\r\n  AB ab\n\nabc', 'ab'), ['0:0:2', '1:2:2', '1:5:2', '3:0:2']);
  assert.deepEqual(find('ab AB', 'AB', { matchCase: true }), ['0:3:2']);
  assert.deepEqual(find('ab abc', 'ab', { wholeWord: true }), ['0:0:2']);
  assert.deepEqual(find('a.b axb', 'a.b'), ['0:0:3']);
  assert.deepEqual(find('a.b axb', 'a.b', { regex: true }), ['0:0:3', '0:4:3']);
  assert.deepEqual(find('aaa', 'x*', { regex: true }), []);
  assert.throws(() => find('', '(', { regex: true }), SyntaxError);
});

test('file masks', () => {
  assert.ok(compileFileMask('')('a.cs'));
  assert.ok(compileFileMask('*.cs, *.json')('a.JSON'));
  assert.ok(!compileFileMask('*.cs,!*.g.cs')('a.g.cs'));
  assert.ok(!compileFileMask('*.cs')('a.css'));
});

test('compacts lines around the match', () => {
  assert.deepEqual(compactLine('\t\tfoo.Bar();', 6, 3), { text: 'foo.Bar();', start: 4, end: 7 });
  const long = compactLine(`${'x'.repeat(300)}needle`, 300, 6);
  assert.equal(long.text.slice(long.start, long.end), 'needle');
});
