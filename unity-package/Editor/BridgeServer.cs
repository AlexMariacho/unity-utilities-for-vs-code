using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Threading;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;

namespace MariachoDev.UnityUtilitiesForVSCode
{
    /// <summary>
    /// Local TCP server the VS Code extension connects to. Protocol: one JSON object per line.
    /// Requests {id, method, params} get {id, result} or {id, error}; events are {event, data}.
    /// The port and an auth token are written to Library/VSCodeBridge/connection.json.
    /// </summary>
    [InitializeOnLoad]
    internal static class BridgeServer
    {
        private const int ProtocolVersion = 1;
        private const string TokenKey = "VSCodeBridge.Token";
        private const string PortKey = "VSCodeBridge.Port";
        private const double ChangeDebounceSeconds = 0.5;

        private static TcpListener listener;
        private static readonly List<Client> Clients = new List<Client>();
        private static readonly ConcurrentQueue<Action> MainThreadQueue = new ConcurrentQueue<Action>();
        private static string token;
        private static double changeDueTime = -1;

        internal static string ProjectRoot => Path.GetDirectoryName(Application.dataPath);
        private static string ConnectionFile => Path.Combine(ProjectRoot, "Library", "VSCodeBridge", "connection.json");

        static BridgeServer()
        {
            if (Application.isBatchMode && Environment.GetEnvironmentVariable("VSCODE_BRIDGE_BATCHMODE") != "1") return;

            Start();
            EditorApplication.update += Pump;
            AssemblyReloadEvents.beforeAssemblyReload += Stop;
            EditorApplication.quitting += () =>
            {
                Stop();
                try { File.Delete(ConnectionFile); } catch (IOException) { }
            };
            Application.logMessageReceivedThreaded += OnLog;
            EditorApplication.playModeStateChanged += state => Broadcast("playModeChanged", StateInfo());
            EditorApplication.pauseStateChanged += state => Broadcast("playModeChanged", StateInfo());
            EditorApplication.hierarchyChanged += ScheduleChanged;
            EditorSceneManager.sceneOpened += (scene, mode) => ScheduleChanged();
            EditorSceneManager.sceneClosed += scene => ScheduleChanged();
            ObjectChangeEvents.changesPublished += (ref ObjectChangeEventStream stream) => ScheduleChanged();
        }

        internal static Dictionary<string, object> StateInfo()
        {
            return new Dictionary<string, object>
            {
                { "isPlaying", EditorApplication.isPlaying },
                { "isPaused", EditorApplication.isPaused },
                { "isCompiling", EditorApplication.isCompiling },
            };
        }

        private static void Start()
        {
            token = SessionState.GetString(TokenKey, "");
            if (string.IsNullOrEmpty(token))
            {
                token = Guid.NewGuid().ToString("N");
                SessionState.SetString(TokenKey, token);
            }

            // Reuse the port across domain reloads so the client reconnects to the same address.
            var preferred = SessionState.GetInt(PortKey, 0);
            listener = TryListen(preferred) ?? TryListen(0);
            if (listener == null)
            {
                Debug.LogWarning("[VS Code Bridge] Could not open a local port.");
                return;
            }
            var port = ((IPEndPoint)listener.LocalEndpoint).Port;
            SessionState.SetInt(PortKey, port);
            WriteConnectionFile(port);

            var thread = new Thread(AcceptLoop) { IsBackground = true, Name = "VSCodeBridge.Accept" };
            thread.Start(listener);
        }

        private static TcpListener TryListen(int port)
        {
            try
            {
                var l = new TcpListener(IPAddress.Loopback, port);
                l.Start();
                return l;
            }
            catch (SocketException)
            {
                return null;
            }
        }

        private static void WriteConnectionFile(int port)
        {
            Directory.CreateDirectory(Path.GetDirectoryName(ConnectionFile));
            File.WriteAllText(ConnectionFile, Json.Serialize(new Dictionary<string, object>
            {
                { "port", port },
                { "token", token },
                { "pid", System.Diagnostics.Process.GetCurrentProcess().Id },
                { "unityVersion", Application.unityVersion },
                { "protocol", ProtocolVersion },
            }));
        }

        private static void Stop()
        {
            try { listener?.Stop(); } catch (SocketException) { }
            listener = null;
            lock (Clients)
            {
                foreach (var c in Clients) c.Close();
                Clients.Clear();
            }
        }

        private static void AcceptLoop(object state)
        {
            var l = (TcpListener)state;
            while (true)
            {
                TcpClient tcp;
                try { tcp = l.AcceptTcpClient(); }
                catch (Exception) { return; } // listener stopped
                var client = new Client(tcp);
                lock (Clients) Clients.Add(client);
                var reader = new Thread(() => ReadLoop(client)) { IsBackground = true, Name = "VSCodeBridge.Client" };
                reader.Start();
            }
        }

        private static void ReadLoop(Client client)
        {
            try
            {
                string line;
                while ((line = client.Reader.ReadLine()) != null)
                {
                    var request = line;
                    MainThreadQueue.Enqueue(() => Handle(client, request));
                }
            }
            catch (Exception)
            {
                // Connection dropped.
            }
            finally
            {
                lock (Clients) Clients.Remove(client);
                client.Close();
            }
        }

        private static void Pump()
        {
            while (MainThreadQueue.TryDequeue(out var action))
            {
                try { action(); }
                catch (Exception e) { Debug.LogException(e); }
            }
            if (changeDueTime > 0 && EditorApplication.timeSinceStartup >= changeDueTime)
            {
                changeDueTime = -1;
                Broadcast("sceneChanged", null);
            }
        }

        private static void ScheduleChanged()
        {
            changeDueTime = EditorApplication.timeSinceStartup + ChangeDebounceSeconds;
        }

        private static void Handle(Client client, string line)
        {
            object id = null;
            try
            {
                var message = Json.Parse(line) as Dictionary<string, object>;
                if (message == null) throw new FormatException("Request must be an object");
                message.TryGetValue("id", out id);
                var method = message.TryGetValue("method", out var m) ? m as string : null;
                var parameters = message.TryGetValue("params", out var p) ? p as Dictionary<string, object> : null;
                parameters = parameters ?? new Dictionary<string, object>();

                if (!client.Authenticated)
                {
                    if (method != "hello" || !Equals(parameters.TryGetValue("token", out var t) ? t : null, token))
                    {
                        client.Send(Json.Serialize(new Dictionary<string, object> { { "id", id }, { "error", "Unauthorized" } }));
                        client.Close();
                        return;
                    }
                    client.Authenticated = true;
                }

                var result = BridgeHandlers.Invoke(method, parameters);
                client.Send(Json.Serialize(new Dictionary<string, object> { { "id", id }, { "result", result } }));
            }
            catch (Exception e)
            {
                client.Send(Json.Serialize(new Dictionary<string, object> { { "id", id }, { "error", e.Message } }));
            }
        }

        internal static void Broadcast(string eventName, object data)
        {
            var json = Json.Serialize(new Dictionary<string, object> { { "event", eventName }, { "data", data } });
            Client[] snapshot;
            lock (Clients) snapshot = Clients.ToArray();
            foreach (var c in snapshot)
            {
                if (c.Authenticated) c.Send(json);
            }
        }

        private static void OnLog(string condition, string stackTrace, LogType type)
        {
            if (listener == null) return;
            Broadcast("log", new Dictionary<string, object>
            {
                { "type", type.ToString() },
                { "message", condition },
                { "stackTrace", stackTrace },
            });
        }

        private sealed class Client
        {
            private readonly TcpClient tcp;
            private readonly StreamWriter writer;
            public readonly StreamReader Reader;
            public volatile bool Authenticated;

            public Client(TcpClient tcp)
            {
                this.tcp = tcp;
                tcp.NoDelay = true;
                var stream = tcp.GetStream();
                Reader = new StreamReader(stream, new UTF8Encoding(false));
                writer = new StreamWriter(stream, new UTF8Encoding(false)) { AutoFlush = true, NewLine = "\n" };
            }

            public void Send(string json)
            {
                lock (writer)
                {
                    try { writer.WriteLine(json); }
                    catch (Exception) { Close(); }
                }
            }

            public void Close()
            {
                try { tcp.Close(); } catch (Exception) { }
            }
        }
    }
}
