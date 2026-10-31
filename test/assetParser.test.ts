import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseAssetUsages, parseMetaGuid } from '../src/core/assetParser';

const SCRIPT = '0123456789abcdef0123456789abcdef';
const PREFAB = 'fedcba9876543210fedcba9876543210';

const SCENE = `%YAML 1.1
%TAG !u! tag:unity3d.com,2011:
--- !u!1 &100
GameObject:
  m_Name: Root
--- !u!4 &101
Transform:
  m_GameObject: {fileID: 100}
  m_Father: {fileID: 0}
--- !u!1 &200
GameObject:
  m_Name: Player
--- !u!4 &201
Transform:
  m_GameObject: {fileID: 200}
  m_Father: {fileID: 101}
--- !u!114 &202
MonoBehaviour:
  m_GameObject: {fileID: 200}
  m_Enabled: 1
  m_Script: {fileID: 11500000, guid: ${SCRIPT}, type: 3}
  speed: 5
--- !u!1001 &300
PrefabInstance:
  m_Modification:
    m_Modifications:
    - target: {fileID: 1, guid: ${PREFAB}, type: 3}
      propertyPath: m_LocalPosition.x
      value: 1
    - target: {fileID: 1, guid: ${PREFAB}, type: 3}
      propertyPath: m_Name
      value: Enemy (1)
  m_SourcePrefab: {fileID: 100100000, guid: ${PREFAB}, type: 3}
`;

test('reads script usages with hierarchy paths', () => {
  const u = parseAssetUsages(SCENE);
  assert.deepEqual(u.scripts, [{ scriptGuid: SCRIPT, gameObjectPath: 'Root/Player', line: 16, fileId: '202' }]);
});

test('reads prefab instances with overridden names', () => {
  const u = parseAssetUsages(SCENE);
  assert.deepEqual(u.prefabInstances, [{ sourcePrefabGuid: PREFAB, name: 'Enemy (1)', line: 22, fileId: '300' }]);
});

test('ScriptableObject assets have no GameObject', () => {
  const asset = `%YAML 1.1\n--- !u!114 &11400000\nMonoBehaviour:\n  m_GameObject: {fileID: 0}\n  m_Script: {fileID: 11500000, guid: ${SCRIPT}, type: 3}\n`;
  assert.equal(parseAssetUsages(asset).scripts[0].gameObjectPath, undefined);
});

test('reads guid from .meta', () => {
  assert.equal(parseMetaGuid(`fileFormatVersion: 2\nguid: ${SCRIPT}\nMonoImporter:\n`), SCRIPT);
});
