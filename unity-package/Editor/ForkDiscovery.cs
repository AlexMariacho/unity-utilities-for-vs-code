using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Unity.CodeEditor;
using UnityEditor;

namespace MariachoDev.UnityUtilitiesForVSCode
{
    /// <summary>
    /// Lists VS Code compatible editors (RSCode) in Preferences → External Tools. Unity's own
    /// com.unity.ide.visualstudio package can generate projects for them and open files in them, but
    /// only looks for VS Code itself. This class therefore only reports paths and never claims to
    /// handle one, so everything else stays with that package.
    /// </summary>
    [InitializeOnLoad]
    internal sealed class ForkDiscovery : IExternalCodeEditor
    {
        static ForkDiscovery()
        {
            CodeEditor.Register(new ForkDiscovery());
        }

        public CodeEditor.Installation[] Installations { get; } = Candidates()
            .Where(p => File.Exists(p) || Directory.Exists(p))
            .Select(p => new CodeEditor.Installation { Name = "RSCode", Path = p })
            .ToArray();

        private static IEnumerable<string> Candidates()
        {
#if UNITY_EDITOR_WIN
            yield return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "RSCode", "rscode.exe");
            yield return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "RSCode", "rscode.exe");
#elif UNITY_EDITOR_OSX
            yield return "/Applications/RSCode.app";
#else
            yield return "/usr/bin/rscode";
            yield return "/usr/local/bin/rscode";
#endif
        }

        public bool TryGetInstallationForPath(string editorPath, out CodeEditor.Installation installation)
        {
            installation = default;
            return false;
        }

        public void Initialize(string editorInstallationPath) { }
        public void OnGUI() { }
        public void SyncAll() { }
        public void SyncIfNeeded(string[] addedFiles, string[] deletedFiles, string[] movedFiles, string[] movedFromFiles, string[] importedFiles) { }
        public bool OpenProject(string filePath = "", int line = -1, int column = -1) => false;
    }
}
