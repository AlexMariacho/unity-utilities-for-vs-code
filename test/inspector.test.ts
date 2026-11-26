import assert from 'node:assert/strict';
import * as path from 'node:path';
import { test } from 'node:test';
import { linkifyStack } from '../src/core/console';
import { scanCSharp } from '../src/core/csharpSource';
import { findMemberDeclaration, summarizeValues } from '../src/core/inspector';

test('summarizes Inspector values by frequency', () => {
  assert.equal(summarizeValues(['5', '5']), '5');
  assert.equal(summarizeValues(['5', '10', '5', '2', '7']), '5 ×2, 10, 2 …');
});

test('finds field and auto-property declarations at member level only', () => {
  const text = `class Player : MonoBehaviour
{
    [SerializeField] private float speed = 5f;
    public int health;
    [field: SerializeField] public string Title { get; private set; }
    private float Speed => speed;
    void Update() { var health = 1; speed = 2; }
}`;
  const type = scanCSharp(text).types[0];
  const lineOf = (name: string) => {
    const offset = findMemberDeclaration(text, type, name);
    return offset === undefined ? undefined : text.slice(0, offset).split('\n').length - 1;
  };
  assert.equal(lineOf('speed'), 2);
  assert.equal(lineOf('health'), 3);
  assert.equal(lineOf('Title'), 4);
  assert.equal(lineOf('Speed'), undefined, 'expression-bodied property is not serialized');
  assert.equal(lineOf('missing'), undefined);
});

test('makes Unity stack traces clickable', () => {
  const root = path.resolve('/proj');
  assert.equal(
    linkifyStack('Player:Update () (at Assets/Scripts/Player.cs:12)', root),
    `Player:Update () (at ${path.join(root, 'Assets/Scripts/Player.cs')}:12)`,
  );
});
