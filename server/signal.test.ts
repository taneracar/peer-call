// @vitest-environment node
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import type { ServerMessage } from "../shared/protocol.ts";
import { attachSignaling } from "./signal.ts";

let server: Server;
let sig: ReturnType<typeof attachSignaling>;
let port: number;

beforeEach(async () => {
  server = createServer((_, res) => res.end("ok"));
  sig = attachSignaling(server, { graceMs: 200 });
  await new Promise<void>((r) => server.listen(0, r));
  port = (server.address() as AddressInfo).port;
});

afterEach(async () => {
  sig.close();
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
});

function client(path = "/signal") {
  const ws = new WebSocket(`ws://localhost:${port}${path}`);
  const inbox: ServerMessage[] = [];
  const waiters: (() => void)[] = [];
  ws.on("message", (d) => {
    inbox.push(JSON.parse(d.toString()) as ServerMessage);
    waiters.splice(0).forEach((w) => w());
  });
  const opened = new Promise<void>((res, rej) => {
    ws.once("open", () => res());
    ws.once("error", rej);
  });
  async function next(type: ServerMessage["type"]): Promise<ServerMessage> {
    for (;;) {
      const i = inbox.findIndex((m) => m.type === type);
      if (i >= 0) return inbox.splice(i, 1)[0]!;
      await new Promise<void>((r) => waiters.push(r));
    }
  }
  return { ws, opened, next, send: (m: unknown) => ws.send(typeof m === "string" ? m : JSON.stringify(m)) };
}

describe("signaling over a real socket", () => {
  it("pairs two clients and relays an offer", async () => {
    const a = client();
    const b = client();
    await Promise.all([a.opened, b.opened]);
    a.send({ type: "join", room: "room-1", name: "Ada", sessionId: "session-a1" });
    expect(await a.next("joined")).toMatchObject({ polite: false, peer: null });
    b.send({ type: "join", room: "room-1", name: "Grace", sessionId: "session-b1" });
    expect(await b.next("joined")).toMatchObject({ polite: true });
    await a.next("peer-joined");

    const data = { kind: "description", description: { type: "offer", sdp: "v=0" } };
    a.send({ type: "signal", data });
    expect(await b.next("signal")).toMatchObject({ data });
    a.ws.close();
    b.ws.close();
  });

  it("answers malformed frames with bad-message and keeps the socket open", async () => {
    const a = client();
    await a.opened;
    a.send("not json");
    expect(await a.next("error")).toEqual({ type: "error", code: "bad-message" });
    a.send({ type: "signal", data: { kind: "description", description: { type: "nonsense" } } });
    expect(await a.next("error")).toEqual({ type: "error", code: "bad-message" });
    expect(a.ws.readyState).toBe(WebSocket.OPEN);
    a.ws.close();
  });

  it("tells the peer when a dropped client does not come back within the grace window", async () => {
    const a = client();
    const b = client();
    await Promise.all([a.opened, b.opened]);
    a.send({ type: "join", room: "room-2", name: "Ada", sessionId: "session-a2" });
    await a.next("joined");
    b.send({ type: "join", room: "room-2", name: "Grace", sessionId: "session-b2" });
    await b.next("joined");
    a.ws.terminate();
    expect(await b.next("peer-left")).toMatchObject({ type: "peer-left" });
    b.ws.close();
  });

  it("refuses other upgrade paths when it is the server's only socket handler", async () => {
    sig.close();
    sig = attachSignaling(server, { exclusive: true });
    const other = client("/not-signal");
    await expect(other.opened).rejects.toThrow();
  });

  it("leaves other upgrade paths to other handlers (Vite HMR) by default", async () => {
    const seen: string[] = [];
    server.on("upgrade", (req, socket) => {
      if (req.url === "/not-signal") {
        seen.push(req.url);
        socket.destroy(); // the "other handler" refuses it
      }
    });
    const other = client("/not-signal");
    await expect(other.opened).rejects.toThrow();
    expect(seen).toEqual(["/not-signal"]);
  });
});
