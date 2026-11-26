import * as fs from 'fs/promises';
import * as net from 'net';
import * as path from 'path';
import * as vscode from 'vscode';

/** Mirrors Library/VSCodeBridge/connection.json written by the Unity package. */
interface ConnectionInfo {
  port: number;
  token: string;
  pid: number;
  unityVersion: string;
}

export interface EditorState {
  isPlaying: boolean;
  isPaused: boolean;
  isCompiling: boolean;
}

export interface LiveInstance {
  handle: number;
  path: string;
  scene: string;
  active: boolean;
  enabled: boolean;
}

export interface InspectorValue {
  owner: string;
  /** Scene path, prefab path or asset path the value comes from. */
  source: string;
  value: string;
  handle: number;
}

export type InspectorValues = Record<string, InspectorValue[]>;

export interface UnityLog {
  type: 'Log' | 'Warning' | 'Error' | 'Assert' | 'Exception';
  message: string;
  stackTrace: string;
}

interface Pending {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

const POLL_INTERVAL_MS = 2000;
const DEFAULT_TIMEOUT_MS = 5000;

/**
 * Client for the Unity package's local TCP server. Reconnects automatically
 * (Unity restarts the server after every domain reload).
 */
export class UnityBridge implements vscode.Disposable {
  private socket?: net.Socket;
  private connecting = false;
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private buffer = '';
  private pollTimer?: NodeJS.Timeout;
  private disposed = false;
  private lastErrorLogged?: string;

  state?: EditorState;
  unityVersion?: string;

  private readonly connectionEmitter = new vscode.EventEmitter<boolean>();
  readonly onDidChangeConnection = this.connectionEmitter.event;
  private readonly stateEmitter = new vscode.EventEmitter<EditorState>();
  readonly onDidChangeState = this.stateEmitter.event;
  private readonly sceneEmitter = new vscode.EventEmitter<void>();
  /** Scenes, hierarchy or serialized values changed in the editor. */
  readonly onDidChangeScene = this.sceneEmitter.event;
  private readonly logEmitter = new vscode.EventEmitter<UnityLog>();
  readonly onLog = this.logEmitter.event;

  constructor(readonly projectRoot: string, private readonly log: vscode.OutputChannel) {}

  get connected(): boolean {
    return !!this.socket && !this.connecting;
  }

  start(): void {
    void this.tryConnect();
    this.pollTimer = setInterval(() => void this.tryConnect(), POLL_INTERVAL_MS);
  }

  request<T>(method: string, params: Record<string, unknown> = {}, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<T> {
    const socket = this.socket;
    if (!socket) return Promise.reject(new Error('Unity Editor is not connected'));
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Unity did not answer "${method}" in time`));
      }, timeoutMs);
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
      socket.write(JSON.stringify({ id, method, params }) + '\n');
    });
  }

  private async tryConnect(): Promise<void> {
    if (this.socket || this.connecting || this.disposed) return;
    let info: ConnectionInfo;
    try {
      info = JSON.parse(await fs.readFile(path.join(this.projectRoot, 'Library', 'VSCodeBridge', 'connection.json'), 'utf8'));
    } catch {
      return; // Unity is not running or the package is not installed.
    }
    if (!isProcessAlive(info.pid)) return;
    this.connecting = true;
    const socket = net.connect({ host: '127.0.0.1', port: info.port });
    socket.setEncoding('utf8');
    socket.setNoDelay(true);
    socket.on('data', (chunk: string) => this.onData(chunk));
    socket.on('close', () => this.onClose(socket));
    socket.on('error', (err) => {
      if (this.lastErrorLogged !== err.message) {
        this.lastErrorLogged = err.message;
        this.log.appendLine(`[bridge] ${err.message}`);
      }
    });
    socket.once('connect', async () => {
      this.socket = socket;
      try {
        const hello = await this.request<EditorState & { unityVersion: string }>('hello', { token: info.token });
        this.connecting = false;
        this.lastErrorLogged = undefined;
        this.unityVersion = hello.unityVersion;
        this.state = { isPlaying: hello.isPlaying, isPaused: hello.isPaused, isCompiling: hello.isCompiling };
        this.log.appendLine(`[bridge] connected to Unity ${hello.unityVersion} (port ${info.port})`);
        this.connectionEmitter.fire(true);
        this.stateEmitter.fire(this.state);
      } catch (err) {
        this.log.appendLine(`[bridge] handshake failed: ${err instanceof Error ? err.message : err}`);
        socket.destroy();
      }
    });
    // A refused connection closes the socket, which resets `connecting`.
  }

  private onData(chunk: string): void {
    this.buffer += chunk;
    let nl: number;
    while ((nl = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, nl).trim();
      this.buffer = this.buffer.slice(nl + 1);
      if (!line) continue;
      let msg: { id?: number; result?: unknown; error?: string; event?: string; data?: unknown };
      try {
        msg = JSON.parse(line);
      } catch {
        continue;
      }
      if (msg.event) {
        this.onEvent(msg.event, msg.data);
      } else if (typeof msg.id === 'number') {
        const p = this.pending.get(msg.id);
        if (!p) continue;
        this.pending.delete(msg.id);
        clearTimeout(p.timer);
        if (msg.error) p.reject(new Error(msg.error));
        else p.resolve(msg.result);
      }
    }
  }

  private onEvent(name: string, data: unknown): void {
    switch (name) {
      case 'log':
        this.logEmitter.fire(data as UnityLog);
        break;
      case 'playModeChanged':
        this.state = data as EditorState;
        this.stateEmitter.fire(this.state);
        this.sceneEmitter.fire();
        break;
      case 'sceneChanged':
        this.sceneEmitter.fire();
        break;
    }
  }

  private onClose(socket: net.Socket): void {
    const wasConnected = this.socket === socket && !this.connecting;
    if (this.socket === socket || !this.socket) {
      this.socket = undefined;
      this.connecting = false;
    }
    this.buffer = '';
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(new Error('Unity Editor disconnected'));
    }
    this.pending.clear();
    if (wasConnected) {
      this.state = undefined;
      this.log.appendLine('[bridge] disconnected (domain reload or editor closed)');
      this.connectionEmitter.fire(false);
    }
  }

  dispose(): void {
    this.disposed = true;
    clearInterval(this.pollTimer);
    this.socket?.destroy();
    this.connectionEmitter.dispose();
    this.stateEmitter.dispose();
    this.sceneEmitter.dispose();
    this.logEmitter.dispose();
  }
}

function isProcessAlive(pid: number): boolean {
  if (!pid) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}
