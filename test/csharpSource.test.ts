import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getMemberContext, namespaceAt, scanCSharp, stripNonCode } from '../src/core/csharpSource';

const SAMPLE = `using System;
using UnityEngine;
using static System.Math;
using Alias = System.String;

namespace Game.Player
{
    // class Fake : Commented {}
    [RequireComponent(typeof(Rigidbody))]
    public class PlayerController : MonoBehaviour, IDamageable
    {
        private string s = "class NotAType : X {";

        private void Update()
        {
            Move();
        }

        public class Nested<T> : ScriptableObject where T : class { }
    }

    public struct Stats { }
    public interface IDamageable { }
    public enum Team { Red, Blue }
    public record Point(int X, int Y);
    public sealed partial class Generic<TKey, TValue> : Base<TKey> where TKey : struct { }
}
`;

test('strips comments and literals, keeping offsets', () => {
  const clean = stripNonCode(SAMPLE);
  assert.equal(clean.length, SAMPLE.length);
  assert.ok(!clean.includes('Commented'));
  assert.ok(!clean.includes('NotAType'));
  assert.ok(clean.includes('PlayerController'));
});

test('finds usings, namespaces and type declarations', () => {
  const info = scanCSharp(SAMPLE);
  assert.deepEqual(info.usings, ['System', 'UnityEngine']);
  const names = info.types.map((t) => `${t.namespace}.${t.name}/${t.kind}/${t.arity}`);
  assert.deepEqual(names, [
    'Game.Player.PlayerController/class/0',
    'Game.Player.Nested/class/1',
    'Game.Player.Stats/struct/0',
    'Game.Player.IDamageable/interface/0',
    'Game.Player.Team/enum/0',
    'Game.Player.Point/record/0',
    'Game.Player.Generic/class/2',
  ]);
  const pc = info.types[0];
  assert.deepEqual(pc.baseTypes, ['MonoBehaviour', 'IDamageable']);
  assert.ok(pc.methods.has('Update'));
  assert.ok(!pc.methods.has('Move'), 'calls inside method bodies are not declarations');
  assert.equal(info.types[1].parent, pc);
  assert.deepEqual(info.types[6].baseTypes, ['Base']);
});

test('member context is the class body, not a method body', () => {
  const info = scanCSharp(SAMPLE);
  const inClass = SAMPLE.indexOf('private void Update');
  assert.equal(getMemberContext(info, inClass)?.type.name, 'PlayerController');
  const inMethod = SAMPLE.indexOf('Move();');
  assert.equal(getMemberContext(info, inMethod), undefined);
  assert.equal(namespaceAt(info, inMethod), 'Game.Player');
});

test('file-scoped namespace and unbalanced file being typed', () => {
  const text = 'namespace A.B;\nusing X;\npublic class Foo : UnityEngine.MonoBehaviour\n{\n    Upd';
  const info = scanCSharp(text);
  assert.equal(info.fileNamespace, 'A.B');
  assert.equal(info.types[0].namespace, 'A.B');
  assert.deepEqual(info.types[0].baseTypes, ['UnityEngine.MonoBehaviour']);
  assert.equal(getMemberContext(info, text.length)?.type.name, 'Foo');
});

test('verbatim, interpolated and raw strings do not break scanning', () => {
  const text = 'class A { string a = @"x "" {"; string b = $"{1}}"; string c = """\n{ class B {}\n"""; char d = \'{\'; }\nclass C {}';
  const info = scanCSharp(text);
  assert.deepEqual(info.types.map((t) => t.name), ['A', 'C']);
  assert.equal(info.types[1].parent, undefined);
});

test('byte order mark does not hide the first using', () => {
  assert.deepEqual(scanCSharp('﻿using UnityEngine;\nclass A : MonoBehaviour {}').usings, ['UnityEngine']);
});

test('lists members with a usage counter, not calls or attributes', () => {
  const info = scanCSharp(`class A : B {
    [Header("x")] [SerializeField, Range(0, 1)] float speed = Calc(1);
    public A(int x) : base(x) {}
    public List<int> Items { get; }
    int[] Data => Make();
    public T Get<T>(int k) where T : B { Call(); return new Foo(); }
    void Update() { if (x) Go(); }
  }`);
  assert.deepEqual(info.types[0].members.map((m) => `${m.kind} ${m.name}`), ['field speed', 'method A', 'property Items', 'property Data', 'method Get', 'method Update']);
});
