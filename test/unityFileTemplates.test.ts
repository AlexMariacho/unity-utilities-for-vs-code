import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { unityFileContents, validateClassName, validateNamespace } from '../src/core/unityFileTemplates';

test('validates class and cross-platform file names', () => {
  for (const name of ['Player', '_Player2', 'Class']) assert.equal(validateClassName(name), undefined);
  for (const name of ['', '2Player', 'My Class', 'Player.cs', '../Player', 'class', 'CON', 'lpt1']) {
    assert.ok(validateClassName(name), name);
  }
});

test('creates Unity script templates with matching class names', () => {
  assert.match(unityFileContents('MonoBehaviour', 'Player'), /using UnityEngine;\n\npublic class Player : MonoBehaviour/);
  const asset = unityFileContents('ScriptableObject', 'Settings');
  assert.match(asset, /CreateAssetMenu\(fileName = "Settings"/);
  assert.match(asset, /public class Settings : global::UnityEngine\.ScriptableObject/);
  const editor = unityFileContents('EditorWindow', 'ToolWindow');
  assert.match(editor, /^#if UNITY_EDITOR\n/);
  assert.match(editor, /GetWindow<ToolWindow>\("ToolWindow"\)/);
  assert.match(editor, /#endif\n$/);
});

test('handles names matching the template base type', () => {
  assert.ok(validateClassName('MonoBehaviour', 'MonoBehaviour'));
  assert.equal(validateClassName('Player', 'MonoBehaviour'), undefined);
  assert.match(unityFileContents('ScriptableObject', 'ScriptableObject'), /class ScriptableObject : global::UnityEngine\.ScriptableObject/);
  assert.match(unityFileContents('EditorWindow', 'EditorWindow'), /class EditorWindow : global::UnityEditor\.EditorWindow/);
});

test('validates optional C# namespace', () => {
  for (const value of ['', 'Game', 'MyCompany.Game_2']) assert.equal(validateNamespace(value), undefined);
  for (const value of ['Game..Core', '.Game', 'Game.', '123.Game', 'Game.class', 'Game;']) assert.ok(validateNamespace(value), value);
});

test('wraps each template in a block namespace when configured', () => {
  assert.equal(unityFileContents('MonoBehaviour', 'Player', 'Game.Core'),
    'using UnityEngine;\n\nnamespace Game.Core\n{\n    public class Player : MonoBehaviour\n    {\n    }\n}\n');
  assert.match(unityFileContents('ScriptableObject', 'Settings', 'Game'), /namespace Game\n\{\n    \[CreateAssetMenu/);
  assert.match(unityFileContents('EditorWindow', 'ToolWindow', 'Game'), /namespace Game\n\{\n    public class ToolWindow[\s\S]*\n\}\n#endif\n$/);
  assert.equal(unityFileContents('MonoBehaviour', 'Player', ''), unityFileContents('MonoBehaviour', 'Player'));
});
