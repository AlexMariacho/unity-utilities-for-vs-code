import assert from 'node:assert/strict';
import * as path from 'node:path';
import { test } from 'node:test';
import { parseCsproj, predefinedAssembly, updateCompileItems } from '../src/core/csproj';

const file = path.resolve('proj', 'Game.csproj');
const at = (p: string) => path.resolve('proj', p);
const text = '\uFEFF<Project>\r\n  <ProjectCapability Include="Unity" />\r\n  <ItemGroup>\r\n    <Compile Include="Assets\\A.cs" />\r\n    <Compile Include="Assets\\B.cs" />\r\n  </ItemGroup>\r\n</Project>\r\n';

test('adds and removes scripts, keeping the format', () => {
  const updated = updateCompileItems(text, file, [at('Assets/New & Co/C.cs')], [at('Assets/A.cs')])!;
  assert.equal(updated, text.replace('Assets\\A.cs', 'x').replace('    <Compile Include="x" />\r\n', '').replace('B.cs" />\r\n', 'B.cs" />\r\n    <Compile Include="Assets\\New &amp; Co\\C.cs" />\r\n'));
  assert.deepEqual(parseCsproj(updated, file).compileFiles, [at('Assets/B.cs'), at('Assets/New & Co/C.cs')]);
});

test('leaves up-to-date and hand-written projects alone', () => {
  assert.equal(updateCompileItems(text, file, [at('Assets/A.cs')], [at('Assets/Z.cs')]), undefined);
  assert.equal(updateCompileItems(text.replace('ProjectCapability', 'X'), file, [at('Assets/C.cs')], []), undefined);
});

test('predefined assemblies', () => {
  assert.equal(predefinedAssembly('Assets/Scripts/A.cs'), 'Assembly-CSharp');
  assert.equal(predefinedAssembly('Assets\\Scripts\\Editor\\A.cs'), 'Assembly-CSharp-Editor');
  assert.equal(predefinedAssembly('Assets/Plugins/Editor/A.cs'), 'Assembly-CSharp-Editor-firstpass');
  assert.equal(predefinedAssembly('Packages/x/A.cs'), undefined);
});
