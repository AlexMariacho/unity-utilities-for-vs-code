import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { dependencyEdges, escapeHtml } from '../src/core/dependencyGraph';

test('limits edges to selected files and removes duplicates and self references', () => {
  assert.deepEqual(dependencyEdges(['a', 'b'], [
    { from: 'a', to: 'b' }, { from: 'a', to: 'b' }, { from: 'b', to: 'a' },
    { from: 'a', to: 'a' }, { from: 'outside', to: 'b' }, { from: 'a', to: 'outside' },
  ]), [{ from: 'a', to: 'b' }, { from: 'b', to: 'a' }]);
});

test('escapes file names before inserting them into webview HTML', () => {
  assert.equal(escapeHtml(`<script a="x" b='y'>&`), '&lt;script a=&quot;x&quot; b=&#39;y&#39;&gt;&amp;');
});
