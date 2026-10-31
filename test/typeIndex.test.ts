import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';
import { scanCSharp } from '../src/core/csharpSource';
import { fuzzyMatches } from '../src/core/fuzzy';
import { readAssemblyTypes } from '../src/core/metadataReader';
import { TypeIndex } from '../src/core/typeIndex';

function unityLikeIndex(): TypeIndex {
  const index = new TypeIndex();
  index.setAssembly('core.dll', 'UnityEngine.CoreModule', [
    { namespace: 'UnityEngine', name: 'Object', arity: 0, kind: 'class', baseType: 'System.Object', isAbstract: false, isStatic: false },
    { namespace: 'UnityEngine', name: 'Component', arity: 0, kind: 'class', baseType: 'UnityEngine.Object', isAbstract: false, isStatic: false },
    { namespace: 'UnityEngine', name: 'Behaviour', arity: 0, kind: 'class', baseType: 'UnityEngine.Component', isAbstract: false, isStatic: false },
    { namespace: 'UnityEngine', name: 'MonoBehaviour', arity: 0, kind: 'class', baseType: 'UnityEngine.Behaviour', isAbstract: false, isStatic: false },
  ]);
  index.setAssembly('mirror.dll', 'Mirror', [
    { namespace: 'Mirror', name: 'NetworkBehaviour', arity: 0, kind: 'class', baseType: 'UnityEngine.MonoBehaviour', isAbstract: true, isStatic: false },
  ]);
  index.setSourceFile('base.cs', 'Base.cs', scanCSharp('using Mirror;\nnamespace Game { public abstract class Unit<T> : NetworkBehaviour {} }'));
  return index;
}

test('resolves Unity bases through source and assembly types', () => {
  const index = unityLikeIndex();
  assert.deepEqual(index.unityBasesOf('Unit', [], 'Game.Enemies'), ['UnityEngine.MonoBehaviour']);
  assert.deepEqual(index.unityBasesOf('MonoBehaviour', ['UnityEngine'], ''), ['UnityEngine.MonoBehaviour']);
  assert.deepEqual(index.unityBasesOf('Unknown', [], ''), []);
});

test('falls back to well-known names when unresolved', () => {
  assert.deepEqual(new TypeIndex().unityBasesOf('ScriptableObject', [], ''), ['UnityEngine.ScriptableObject']);
});

test('fuzzy matching follows VS Code rules', () => {
  assert.ok(fuzzyMatches('mono', 'MonoBehaviour'));
  assert.ok(fuzzyMatches('MB', 'MonoBehaviour'));
  assert.ok(!fuzzyMatches('bh', 'MonoBehaviour'));
});

/** Reads real types from the .NET runtime's CoreLib, when a .NET SDK is installed. */
test('reads public types from a real assembly', (t) => {
  let corelib: string | undefined;
  try {
    const runtimes = execFileSync('dotnet', ['--list-runtimes'], { encoding: 'utf8' });
    const m = /Microsoft\.NETCore\.App (\S+) \[(.+)\]/.exec(runtimes);
    if (m) corelib = path.join(m[2], m[1], 'System.Private.CoreLib.dll');
  } catch {
    // No dotnet.
  }
  if (!corelib || !fs.existsSync(corelib)) {
    t.skip('dotnet runtime not found');
    return;
  }
  const types = readAssemblyTypes(fs.readFileSync(corelib));
  const find = (ns: string, name: string, arity = 0) => types.find((x) => x.namespace === ns && x.name === name && x.arity === arity);
  assert.equal(find('System.Collections.Generic', 'List', 1)?.kind, 'class');
  assert.equal(find('System', 'DayOfWeek')?.kind, 'enum');
  assert.equal(find('System', 'Int32')?.kind, 'struct');
  assert.equal(find('System', 'IDisposable')?.kind, 'interface');
  assert.equal(find('System', 'Action', 1)?.kind, 'delegate');
  assert.equal(find('System', 'Math')?.isStatic, true);
  assert.ok(!types.some((x) => x.name.includes('<')));
});
