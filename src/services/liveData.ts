import * as vscode from 'vscode';
import { InspectorValues, LiveInstance, UnityBridge } from './unityBridge';

/**
 * Caches per-script answers from the Unity Editor until something changes there,
 * so CodeLens refreshes do not flood the editor with requests.
 */
export class LiveData implements vscode.Disposable {
  private readonly instances = new Map<string, Promise<LiveInstance[] | undefined>>();
  private readonly values = new Map<string, Promise<InspectorValues | undefined>>();
  private readonly emitter = new vscode.EventEmitter<void>();
  readonly onDidChange = this.emitter.event;
  private readonly subscriptions: vscode.Disposable[];

  constructor(readonly bridge: UnityBridge) {
    const invalidate = () => {
      this.instances.clear();
      this.values.clear();
      this.emitter.fire();
    };
    this.subscriptions = [bridge.onDidChangeScene(invalidate), bridge.onDidChangeConnection(invalidate), this.emitter];
  }

  /** Live instances of a script in open scenes; undefined when Unity is not connected or the script is unknown. */
  findInstances(scriptPath: string): Promise<LiveInstance[] | undefined> {
    return this.cached(this.instances, scriptPath, () => this.bridge.request<LiveInstance[]>('findInstances', { scriptPath }));
  }

  /** Inspector values of a script's serialized fields in open scenes plus the given prefabs/assets. */
  inspectorValues(scriptPath: string, assetPaths: string[]): Promise<InspectorValues | undefined> {
    const key = `${scriptPath}|${assetPaths.join('|')}`;
    return this.cached(this.values, key, () => this.bridge.request<InspectorValues>('inspectorValues', { scriptPath, assetPaths }, 15000));
  }

  private cached<T>(map: Map<string, Promise<T | undefined>>, key: string, fetch: () => Promise<T>): Promise<T | undefined> {
    if (!this.bridge.connected) return Promise.resolve(undefined);
    let p = map.get(key);
    if (!p) {
      p = fetch().catch(() => undefined);
      map.set(key, p);
    }
    return p;
  }

  dispose(): void {
    for (const s of this.subscriptions) s.dispose();
  }
}
