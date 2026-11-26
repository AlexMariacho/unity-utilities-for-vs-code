# VS Code Bridge (Unity package)

Editor-only package that connects the Unity Editor to the **Unity for VS Code** extension.

## Install

Package Manager → **+** → *Add package from git URL…*:

```
https://github.com/<you>/unityforvscode.git?path=/unity-package
```

or *Add package from disk…* and pick `unity-package/package.json`.

## What it does

The editor listens on `127.0.0.1` (port and auth token in `Library/VSCodeBridge/connection.json`)
and the extension connects automatically. It is disabled in batch mode (CI builds).

- live instances of a script in all open scenes and the prefab stage, including unsaved changes;
- Inspector values of serialized fields in open scenes, prefabs and ScriptableObject assets;
- selecting and pinging objects in Unity from VS Code (opens the scene or prefab when needed);
- Play / Pause / Step / Refresh from VS Code, Unity console forwarded to VS Code.
