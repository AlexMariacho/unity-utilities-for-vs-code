import assert from 'node:assert/strict';
import { test } from 'node:test';
import { scanCSharp } from '../src/core/csharpSource';
import { findMissingImports } from '../src/core/importResolver';
import { TypeIndex } from '../src/core/typeIndex';

function index(): TypeIndex {
  const i = new TypeIndex();
  const add = (file: string, text: string) => i.setSourceFile(file, file, scanCSharp(text));
  add('player.cs', 'namespace Game.Player { public class PlayerController {} public class GameManager {} public class Pool<T> {} }');
  add('a.cs', 'namespace Game.A { public class Config {} public class InjectAttribute {} public enum Mode { Idle } }');
  add('b.cs', 'namespace Game.B { public class Config {} }');
  return i;
}
const missing = (text: string) => findMissingImports(text, index(), () => true).map((m) => `${m.reference.name}:${m.namespaces.join('|')}`);
const body = (code: string) => `using UnityEngine;\npublic class Foo : MonoBehaviour {\n${code}\n}`;

test('finds missing imports in type positions', () => {
  const player = ['PlayerController:Game.Player'];
  assert.deepEqual(missing(body('private PlayerController _player;')), player);
  assert.deepEqual(missing(body('[SerializeField] PlayerController player;')), player);
  assert.deepEqual(missing(body('[Header("x")] private PlayerController[] players;')), player);
  assert.deepEqual(missing(body('List<PlayerController> players;')), player);
  assert.deepEqual(missing(body('void A() { var p = GetComponent<PlayerController>(); }')), player);
  assert.deepEqual(missing(body('void A() { var p = new PlayerController(); }')), player);
  assert.deepEqual(missing(body('void A(int x, PlayerController p) {}')), player);
  assert.deepEqual(missing(body('void A() { var t = typeof(PlayerController); var c = (PlayerController)o; }')), [...player, ...player]);
  assert.deepEqual(missing('public class Foo : PlayerController {}'), player);
  assert.deepEqual(missing(body('void A() { GameManager.Run(); }')), ['GameManager:Game.Player']);
  assert.deepEqual(missing(body('private Pool<int> pool;')), ['Pool:Game.Player']);
  assert.deepEqual(missing(body('[Inject] private int x;')), ['Inject:Game.A']);
  assert.deepEqual(missing(body('private Config c;')), ['Config:Game.A|Game.B']);
});

test('ignores names that are not unresolved types', () => {
  assert.deepEqual(missing(body('private int PlayerController;')), []);
  assert.deepEqual(missing(body('public Other PlayerController { get; } void A() { PlayerController.Run(); }')), []);
  assert.deepEqual(missing(body('void PlayerController() {}')), []);
  assert.deepEqual(missing(body('void A() { x.PlayerController = 1; Mode = 2; }')), []);
  assert.deepEqual(missing(body('enum E { Mode, Config }')), []);
  assert.deepEqual(missing(body('// PlayerController p;\nstring s = "PlayerController p";')), []);
  assert.deepEqual(missing(body('void A() { System.Action a; Game.Player.X b; }')), []);
  assert.deepEqual(missing('class Foo<Mode> { Mode m; Config Get<Config>() where Config : new() { Config c; } }'), []);
  assert.deepEqual(missing(body('private Pool pool;')), []); // arity differs
  assert.deepEqual(missing(`using Game.Player;\n${body('PlayerController p;')}`), []);
  assert.deepEqual(missing('namespace Game.Player.Ui { class Foo { PlayerController p; } }'), []);
  assert.deepEqual(missing('using PlayerController = X.Y;\nclass Foo { PlayerController p; }'), []);
});

test('only certain imports may be added without asking', () => {
  const i = index();
  i.setSourceFile('base.cs', 'base.cs', scanCSharp('namespace Z { public class Base { protected object GameManager; class Mode {} } }'));
  const certain = (code: string) => findMissingImports(body(code), i, () => true).map((m) => m.isCertain);
  assert.deepEqual(certain('PlayerController p;'), [true]);
  assert.deepEqual(certain('Config c;'), [false]); // two namespaces
  assert.deepEqual(certain('Mode m;'), [false]); // may be an inherited nested type
  assert.deepEqual(certain('void A() { GameManager.Run(); }'), [false]); // may be an inherited member
});
