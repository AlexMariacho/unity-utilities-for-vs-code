# Unity Utilities for VS Code Bridge (Unity package)

Editor-only package that connects the Unity Editor to the **Unity Utilities for VS Code** extension by mariachodev.

## Install

Package Manager → **+** → *Add package from git URL…*:

```
https://github.com/AlexMariacho/unity-utilities-for-vs-code.git?path=/unity-package
```

or *Add package from disk…* and pick `unity-package/package.json`.
Remove older `com.babushkin.vscode-bridge` or `com.mariachodev.vscode-bridge` packages before installing this package. See the [repository README](https://github.com/AlexMariacho/unity-utilities-for-vs-code) for the VS Code extension installation.

## What it does

The editor listens on `127.0.0.1` (port and auth token in `Library/VSCodeBridge/connection.json`)
and the extension connects automatically. It is disabled in batch mode (CI builds).

- live instances of a script in all open scenes and the prefab stage, including unsaved changes;
- Inspector values of serialized fields in open scenes, prefabs and ScriptableObject assets;
- selecting and pinging objects in Unity from VS Code (opens the scene or prefab when needed);
- Play / Pause / Step / Refresh from VS Code, Unity console forwarded to VS Code.
- RSCode listed in Preferences → External Tools; project generation and opening files stay with `com.unity.ide.visualstudio`.
