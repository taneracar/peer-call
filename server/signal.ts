import type { IncomingMessage, Server } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocketServer, type WebSocket } from "ws";
import { parseClientMessage, type ServerMessage } from "../shared/protocol.ts";
import { RoomRegistry, type Conn } from "./rooms.ts";

export interface SignalingOptions {
  path?: string;
  graceMs?: number;
  heartbeatMs?: number;
  /**
   * The only upgrade handler on this server: refuse other paths instead of leaving
   * the socket hanging. Off under Vite, whose HMR socket shares the server.
   */
  exclusive?: boolean;
}

/**
 * Attach the signaling WebSocket to an existing HTTP server on one path.
 * Other upgrade requests (Vite's HMR socket, for one) are left alone.
 */
export function attachSignaling(server: Server, opts: SignalingOptions = {}) {
  const path = opts.path ?? "/signal";
  const registry = new RoomRegistry({ graceMs: opts.graceMs ?? 5000 });
  const wss = new WebSocketServer({ noServer: true });
  const conns = new WeakMap<WebSocket, Conn>();
  const alive = new WeakMap<WebSocket, boolean>();

  const onUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (url.pathname !== path) {
      if (opts.exclusive) socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
  };
  server.on("upgrade", onUpgrade);

  wss.on("connection", (ws: WebSocket) => {
    const conn: Conn = {
      send(msg: ServerMessage) {
        if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
      },
    };
    conns.set(ws, conn);
    alive.set(ws, true);
    ws.on("pong", () => alive.set(ws, true));

    ws.on("message", (raw) => {
      const msg = parseClientMessage(raw.toString());
      if (!msg) return conn.send({ type: "error", code: "bad-message" });
      if (msg.type === "join") registry.join(conn, msg.room, msg.name, msg.sessionId);
      else if (msg.type === "signal") registry.signal(conn, msg.data);
      else registry.leave(conn);
    });
    ws.on("close", () => registry.disconnect(conn, Date.now()));
  });

  const sweep = setInterval(() => registry.sweep(Date.now()), 500);
  sweep.unref();

  // Sockets that die without a close frame (laptop lid, lost Wi-Fi) are found by ping/pong.
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!alive.get(ws)) {
        ws.terminate();
        continue;
      }
      alive.set(ws, false);
      ws.ping();
    }
  }, opts.heartbeatMs ?? 10_000);
  heartbeat.unref();

  return {
    registry,
    close() {
      clearInterval(sweep);
      clearInterval(heartbeat);
      server.off("upgrade", onUpgrade);
      for (const ws of wss.clients) ws.terminate();
      wss.close();
    },
  };
}
