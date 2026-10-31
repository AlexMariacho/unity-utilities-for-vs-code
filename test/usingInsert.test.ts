import assert from 'node:assert/strict';
import { test } from 'node:test';
import { computeUsingInsertion } from '../src/core/usingInsert';

test('keeps usings sorted with System first', () => {
  const text = 'using System;\nusing TMPro;\nusing UnityEngine;\n\nclass A {}';
  assert.deepEqual(computeUsingInsertion(text, 'System.Collections', ['System', 'TMPro', 'UnityEngine']), {
    line: 1,
    text: 'using System.Collections;\n',
  });
  assert.deepEqual(computeUsingInsertion(text, 'UnityEngine.UI', ['System', 'TMPro', 'UnityEngine']), {
    line: 3,
    text: 'using UnityEngine.UI;\n',
  });
  assert.equal(computeUsingInsertion(text, 'TMPro', ['System', 'TMPro', 'UnityEngine'])?.line, undefined);
});

test('inserts at the top of a file without usings, preserving CRLF', () => {
  const text = 'public class A : MonoBehaviour\r\n{\r\n}\r\n';
  assert.deepEqual(computeUsingInsertion(text, 'UnityEngine', []), { line: 0, text: 'using UnityEngine;\r\n\r\n' });
});

test('skips a header comment separated by a blank line, but not a doc comment', () => {
  const header = '// Copyright\n// Company\n\nclass A {}';
  assert.equal(computeUsingInsertion(header, 'UnityEngine', [])?.line, 3);
  const doc = '/// <summary>A</summary>\nclass A {}';
  assert.equal(computeUsingInsertion(doc, 'UnityEngine', [])?.line, 0);
});
