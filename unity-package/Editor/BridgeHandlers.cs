using System;
using System.Collections.Generic;
using System.Globalization;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.SceneManagement;
using Object = UnityEngine.Object;

namespace MariachoDev.UnityUtilitiesForVSCode
{
    /// <summary>Request handlers. All of them run on the main thread.</summary>
    internal static class BridgeHandlers
    {
        private static readonly Dictionary<string, Func<Dictionary<string, object>, object>> Handlers =
            new Dictionary<string, Func<Dictionary<string, object>, object>>
            {
                { "hello", Hello },
                { "getState", p => BridgeServer.StateInfo() },
                { "play", p => { EditorApplication.isPlaying = !EditorApplication.isPlaying; return null; } },
                { "pause", p => { EditorApplication.isPaused = !EditorApplication.isPaused; return null; } },
                { "step", p => { EditorApplication.Step(); return null; } },
                { "refresh", p => { if (!EditorApplication.isPlaying) AssetDatabase.Refresh(); return null; } },
                { "findInstances", FindInstances },
                { "inspectorValues", InspectorValues },
                { "select", Select },
            };

        /// <summary>Objects handed out to the client by id, so it can select them later. Reset on domain reload.</summary>
        private static readonly Dictionary<int, Object> HandleTable = new Dictionary<int, Object>();
        private static readonly Dictionary<Object, int> HandleByObject = new Dictionary<Object, int>();
        private static int nextHandle = 1;

        public static object Invoke(string method, Dictionary<string, object> p)
        {
            if (method == null || !Handlers.TryGetValue(method, out var handler)) throw new ArgumentException("Unknown method: " + method);
            return handler(p);
        }

        private static object Hello(Dictionary<string, object> p)
        {
            var info = BridgeServer.StateInfo();
            info["unityVersion"] = Application.unityVersion;
            info["productName"] = Application.productName;
            info["projectPath"] = BridgeServer.ProjectRoot;
            return info;
        }

        // ---- Instances in open scenes ------------------------------------------------

        private static Type ScriptClass(Dictionary<string, object> p)
        {
            var path = Str(p, "scriptPath");
            var script = AssetDatabase.LoadAssetAtPath<MonoScript>(path);
            if (script == null) throw new ArgumentException("Script not found: " + path);
            var type = script.GetClass();
            if (type == null) throw new ArgumentException("Script has no compiled class matching its file name: " + path);
            return type;
        }

        /// <summary>Components of the script's class in all loaded scenes and the open prefab stage, unsaved changes included.</summary>
        private static List<Component> LiveComponents(Type type)
        {
            var result = new List<Component>();
            if (!typeof(Component).IsAssignableFrom(type)) return result;
            foreach (var obj in Resources.FindObjectsOfTypeAll(type))
            {
                var c = obj as Component;
                if (c == null || EditorUtility.IsPersistent(c)) continue;
                if ((c.gameObject.hideFlags & (HideFlags.HideInHierarchy | HideFlags.HideAndDontSave)) != 0) continue;
                if (!c.gameObject.scene.IsValid()) continue;
                result.Add(c);
            }
            return result;
        }

        private static object FindInstances(Dictionary<string, object> p)
        {
            var list = new List<object>();
            foreach (var c in LiveComponents(ScriptClass(p)))
            {
                var go = c.gameObject;
                list.Add(new Dictionary<string, object>
                {
                    { "handle", HandleOf(c) },
                    { "path", HierarchyPath(go.transform) },
                    { "scene", SceneLabel(go) },
                    { "active", go.activeInHierarchy },
                    { "enabled", !(c is Behaviour b) || b.enabled },
                });
            }
            return list;
        }

        // ---- Inspector values ---------------------------------------------------------

        private static object InspectorValues(Dictionary<string, object> p)
        {
            var type = ScriptClass(p);
            var owners = new List<KeyValuePair<Object, string>>();
            foreach (var c in LiveComponents(type)) owners.Add(new KeyValuePair<Object, string>(c, SceneLabel(c.gameObject)));

            // Prefabs and ScriptableObject assets that the client found in the YAML index.
            if (p.TryGetValue("assetPaths", out var raw) && raw is List<object> paths)
            {
                foreach (var item in paths)
                {
                    var assetPath = item as string;
                    if (string.IsNullOrEmpty(assetPath)) continue;
                    if (assetPath.EndsWith(".prefab", StringComparison.OrdinalIgnoreCase))
                    {
                        var root = AssetDatabase.LoadAssetAtPath<GameObject>(assetPath);
                        if (root == null || !typeof(Component).IsAssignableFrom(type)) continue;
                        foreach (var c in root.GetComponentsInChildren(type, true)) owners.Add(new KeyValuePair<Object, string>(c, assetPath));
                    }
                    else
                    {
                        foreach (var asset in AssetDatabase.LoadAllAssetsAtPath(assetPath))
                        {
                            if (asset != null && type.IsInstanceOfType(asset)) owners.Add(new KeyValuePair<Object, string>(asset, assetPath));
                        }
                    }
                }
            }

            var fields = new Dictionary<string, object>();
            foreach (var owner in owners)
            {
                var serialized = new SerializedObject(owner.Key);
                var it = serialized.GetIterator();
                var enter = true;
                while (it.NextVisible(enter))
                {
                    enter = false;
                    if (it.propertyPath == "m_Script") continue;
                    var name = FieldName(it.propertyPath);
                    if (!fields.TryGetValue(name, out var listObj)) fields[name] = listObj = new List<object>();
                    ((List<object>)listObj).Add(new Dictionary<string, object>
                    {
                        { "owner", owner.Key is Component c ? HierarchyPath(c.transform) : owner.Key.name },
                        { "source", owner.Value },
                        { "value", Format(it) },
                        { "handle", HandleOf(owner.Key) },
                    });
                }
            }
            return fields;
        }

        /// <summary>`&lt;Speed&gt;k__BackingField` (from [field: SerializeField]) -> `Speed`.</summary>
        private static string FieldName(string propertyPath)
        {
            if (propertyPath.StartsWith("<", StringComparison.Ordinal))
            {
                var end = propertyPath.IndexOf(">k__BackingField", StringComparison.Ordinal);
                if (end > 0) return propertyPath.Substring(1, end - 1);
            }
            return propertyPath;
        }

        private static string Format(SerializedProperty p)
        {
            var inv = CultureInfo.InvariantCulture;
            if (p.isArray && p.propertyType != SerializedPropertyType.String) return "[" + p.arraySize + "]";
            switch (p.propertyType)
            {
                case SerializedPropertyType.Integer: return p.longValue.ToString(inv);
                case SerializedPropertyType.Boolean: return p.boolValue ? "true" : "false";
                case SerializedPropertyType.Float: return p.doubleValue.ToString("0.###", inv);
                case SerializedPropertyType.String: return "\"" + p.stringValue + "\"";
                case SerializedPropertyType.Enum:
                    var names = p.enumDisplayNames;
                    return p.enumValueIndex >= 0 && p.enumValueIndex < names.Length ? names[p.enumValueIndex] : p.intValue.ToString(inv);
                case SerializedPropertyType.ObjectReference:
                    return p.objectReferenceValue != null ? p.objectReferenceValue.name : "None";
                case SerializedPropertyType.LayerMask: return p.intValue.ToString(inv);
                case SerializedPropertyType.Color: return "#" + ColorUtility.ToHtmlStringRGBA(p.colorValue);
                case SerializedPropertyType.Vector2: return p.vector2Value.ToString();
                case SerializedPropertyType.Vector3: return p.vector3Value.ToString();
                case SerializedPropertyType.Vector4: return p.vector4Value.ToString();
                case SerializedPropertyType.Vector2Int: return p.vector2IntValue.ToString();
                case SerializedPropertyType.Vector3Int: return p.vector3IntValue.ToString();
                case SerializedPropertyType.Quaternion: return p.quaternionValue.eulerAngles.ToString();
                case SerializedPropertyType.Rect: return p.rectValue.ToString();
                case SerializedPropertyType.Bounds: return p.boundsValue.ToString();
                case SerializedPropertyType.AnimationCurve: return "Curve";
                case SerializedPropertyType.Generic: return "{…}";
                default: return p.propertyType.ToString();
            }
        }

        // ---- Selection ----------------------------------------------------------------

        private static object Select(Dictionary<string, object> p)
        {
            Object target;
            if (p.TryGetValue("handle", out var h) && h != null)
            {
                if (!HandleTable.TryGetValue(Convert.ToInt32(h, CultureInfo.InvariantCulture), out target) || target == null)
                    throw new ArgumentException("The object no longer exists");
            }
            else
            {
                var assetPath = Str(p, "assetPath");
                var fileId = long.Parse(Str(p, "fileId"), CultureInfo.InvariantCulture);
                if (assetPath.EndsWith(".unity", StringComparison.OrdinalIgnoreCase)) target = FindInScene(assetPath, fileId);
                else if (assetPath.EndsWith(".prefab", StringComparison.OrdinalIgnoreCase)) target = FindInPrefab(assetPath, fileId);
                else target = AssetDatabase.LoadMainAssetAtPath(assetPath);
                if (target == null) throw new ArgumentException("Object not found in " + assetPath);
            }

            var selectable = target is Component comp ? comp.gameObject : target;
            Selection.activeObject = selectable;
            EditorGUIUtility.PingObject(selectable);
            if (selectable is GameObject && SceneView.lastActiveSceneView != null) SceneView.lastActiveSceneView.FrameSelected();
            return new Dictionary<string, object> { { "name", selectable.name } };
        }

        private static Object FindInScene(string scenePath, long fileId)
        {
            var scene = SceneManager.GetSceneByPath(scenePath);
            if (!scene.IsValid() || !scene.isLoaded)
            {
                if (EditorApplication.isPlaying) throw new InvalidOperationException("Exit Play Mode to open " + scenePath);
                if (!EditorSceneManager.SaveCurrentModifiedScenesIfUserWantsTo()) throw new OperationCanceledException("Cancelled");
                scene = EditorSceneManager.OpenScene(scenePath, OpenSceneMode.Single);
            }
            var sceneGuid = AssetDatabase.AssetPathToGUID(scenePath);
            var targetId = unchecked((ulong)fileId);
            if (GlobalObjectId.TryParse("GlobalObjectId_V1-2-" + sceneGuid + "-" + targetId + "-0", out var gid))
            {
                var obj = GlobalObjectId.GlobalObjectIdentifierToObjectSlow(gid);
                if (obj is Component || obj is GameObject) return obj;
            }
            // The id may belong to a PrefabInstance: find the instance root whose handle has this id.
            foreach (var root in scene.GetRootGameObjects())
            {
                foreach (var t in root.GetComponentsInChildren<Transform>(true))
                {
                    if (!PrefabUtility.IsAnyPrefabInstanceRoot(t.gameObject)) continue;
                    var handle = PrefabUtility.GetPrefabInstanceHandle(t.gameObject);
                    if (handle != null && GlobalObjectId.GetGlobalObjectIdSlow(handle).targetObjectId == targetId) return t.gameObject;
                }
            }
            return null;
        }

        private static Object FindInPrefab(string prefabPath, long fileId)
        {
            var root = AssetDatabase.LoadAssetAtPath<GameObject>(prefabPath);
            if (root == null) return null;
            string relativePath = null;
            foreach (var obj in AssetDatabase.LoadAllAssetsAtPath(prefabPath))
            {
                if (obj == null || !AssetDatabase.TryGetGUIDAndLocalFileIdentifier(obj, out _, out long localId) || localId != fileId) continue;
                var t = obj is Component c ? c.transform : (obj as GameObject)?.transform;
                if (t != null) relativePath = RelativePath(root.transform, t);
                break;
            }
            var stage = PrefabStageUtility.OpenPrefab(prefabPath);
            if (stage == null) return root;
            var contents = stage.prefabContentsRoot.transform;
            var found = string.IsNullOrEmpty(relativePath) ? contents : contents.Find(relativePath);
            return found != null ? found.gameObject : contents.gameObject;
        }

        // ---- Helpers ------------------------------------------------------------------

        private static int HandleOf(Object obj)
        {
            if (HandleByObject.TryGetValue(obj, out var existing)) return existing;
            var handle = nextHandle++;
            HandleTable[handle] = obj;
            HandleByObject[obj] = handle;
            return handle;
        }

        private static string SceneLabel(GameObject go)
        {
            var stage = PrefabStageUtility.GetPrefabStage(go);
            if (stage != null) return stage.assetPath;
            return string.IsNullOrEmpty(go.scene.path) ? go.scene.name : go.scene.path;
        }

        private static string HierarchyPath(Transform t)
        {
            var parts = new List<string>();
            for (; t != null; t = t.parent) parts.Add(t.name);
            parts.Reverse();
            return string.Join("/", parts);
        }

        private static string RelativePath(Transform root, Transform t)
        {
            var parts = new List<string>();
            for (; t != null && t != root; t = t.parent) parts.Add(t.name);
            parts.Reverse();
            return string.Join("/", parts);
        }

        private static string Str(Dictionary<string, object> p, string key)
        {
            if (!p.TryGetValue(key, out var v) || !(v is string s) || s.Length == 0) throw new ArgumentException("Missing parameter: " + key);
            return s.Replace('\\', '/');
        }
    }
}
