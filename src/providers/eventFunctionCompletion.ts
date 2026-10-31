import * as vscode from 'vscode';
import { getMemberContext, namespaceAt, scanCSharp } from '../core/csharpSource';
import { UNITY_MESSAGES, formatMessageSignature, messagesForBases } from '../core/unityMessages';
import { UnityProject } from '../services/unityProject';

/** Modifiers/return type that may precede the method name the user is typing. */
const MEMBER_PREFIX = /^(\s*)((?:(?:public|private|protected|internal|static|void)\s+)*)([A-Za-z_]\w*)?$/;

/** Suggests Unity event functions (Update, OnTriggerEnter, ...) at member-declaration positions. */
export class EventFunctionCompletionProvider implements vscode.CompletionItemProvider {
  constructor(private readonly projectFor: (uri: vscode.Uri) => UnityProject | undefined) {}

  provideCompletionItems(document: vscode.TextDocument, position: vscode.Position): vscode.CompletionItem[] | undefined {
    const config = vscode.workspace.getConfiguration('unityForVSCode', document);
    if (!config.get<boolean>('eventFunctions.enabled', true)) return undefined;
    const project = this.projectFor(document.uri);
    if (!project) return undefined;

    const linePrefix = document.lineAt(position).text.slice(0, position.character);
    const m = MEMBER_PREFIX.exec(linePrefix);
    if (!m) return undefined;

    const text = document.getText();
    const offset = document.offsetAt(position);
    const info = scanCSharp(text);
    const ctx = getMemberContext(info, offset);
    if (!ctx || ctx.type.kind !== 'class' || !ctx.type.baseTypes.length) return undefined;

    const bases = project.types.unityBasesOf(ctx.type.baseTypes[0], info.usings, namespaceAt(info, offset));
    const messages = messagesForBases(bases).filter((msg) => !ctx.type.methods.has(msg.name));
    if (!messages.length) return undefined;

    const access = config.get<string>('eventFunctions.accessModifier', 'private');
    const typedModifiers = m[2];
    const range = new vscode.Range(position.line, m[1].length, position.line, position.character);
    return messages.map((msg) => {
      const signature = formatMessageSignature(msg, access);
      const item = new vscode.CompletionItem(
        { label: msg.name, detail: `(${msg.parameters ?? ''})`, description: 'Unity event function' },
        vscode.CompletionItemKind.Method,
      );
      item.insertText = new vscode.SnippetString(`${signature.replace(/\$/g, '\\$')}\n{\n\t$0\n}`);
      item.range = range;
      item.filterText = typedModifiers + msg.name;
      item.sortText = `0_${msg.name}`;
      item.detail = signature;
      const owner = bases.find((b) => UNITY_MESSAGES[b].some((x) => x.name === msg.name)) ?? bases[0];
      item.documentation = new vscode.MarkdownString(
        `${msg.description}\n\n[Unity documentation](https://docs.unity3d.com/ScriptReference/${owner.split('.').pop()}.${msg.name}.html)`,
      );
      return item;
    });
  }
}
