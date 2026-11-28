export type UnityFileTemplate = 'MonoBehaviour' | 'ScriptableObject' | 'EditorWindow';

const keywords = new Set(('abstract as base bool break byte case catch char checked class const continue decimal default delegate do double else enum event explicit extern false finally fixed float for foreach goto if implicit in int interface internal is lock long namespace new null object operator out override params private protected public readonly ref return sbyte sealed short sizeof stackalloc static string struct switch this throw true try typeof uint ulong unchecked unsafe ushort using virtual void volatile while').split(' '));

export function validateClassName(value: string, template?: UnityFileTemplate): string | undefined {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(value) || keywords.has(value)) {
    return 'Enter a valid C# class name (letters, digits and underscores; no keywords).';
  }
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(value)) {
    return 'This name is reserved on Windows.';
  }
  if (template === 'MonoBehaviour' && value === 'MonoBehaviour') {
    return 'The class name cannot match its MonoBehaviour base type.';
  }
  return undefined;
}

export function validateNamespace(value: string): string | undefined {
  if (value && value.split('.').some((part) => !/^[A-Za-z_][A-Za-z0-9_]*$/.test(part) || keywords.has(part))) {
    return 'Enter a valid C# namespace, such as MyCompany.MyProject.';
  }
  return undefined;
}

export function unityFileContents(template: UnityFileTemplate, name: string, namespace = ''): string {
  let header: string;
  let body: string;
  let footer = '';
  switch (template) {
    case 'MonoBehaviour':
      header = 'using UnityEngine;\n\n';
      body = `public class ${name} : MonoBehaviour\n{\n}\n`;
      break;
    case 'ScriptableObject':
      header = 'using UnityEngine;\n\n';
      body = `[CreateAssetMenu(fileName = "${name}", menuName = "ScriptableObjects/${name}")]\npublic class ${name} : global::UnityEngine.ScriptableObject\n{\n}\n`;
      break;
    case 'EditorWindow':
      header = '#if UNITY_EDITOR\nusing UnityEditor;\n\n';
      body = `public class ${name} : global::UnityEditor.EditorWindow\n{\n    [MenuItem("Window/${name}")]\n    public static void ShowWindow()\n    {\n        GetWindow<${name}>("${name}");\n    }\n}\n`;
      footer = '#endif\n';
      break;
  }
  if (namespace) body = `namespace ${namespace}\n{\n${body.trimEnd().split('\n').map((line) => line ? `    ${line}` : '').join('\n')}\n}\n`;
  return header + body + footer;
}
