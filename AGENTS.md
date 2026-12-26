# Project instructions

- After changes, increment the version of each affected package using `major.minor.patch`.
- Incrementing `minor` resets `patch` to zero; incrementing `major` resets both `minor` and `patch` to zero.
- Version the VS Code extension and Unity package independently. Keep the extension version in `package.json`, both root version entries in `package-lock.json`, and versioned installation examples in sync.
- Preserve unrelated working-tree changes and do not publish or commit unless requested.
- To install or troubleshoot the extension, the C# language server and the Unity package, follow `INSTALL.md`. Keep it up to date when installation steps or requirements change.
