# peer-call

A two-person WebRTC video call with its own signaling server: camera and mic, a peer-to-peer chat over a data channel, live connection stats from `getStats()`, and a "fault lab" that breaks the call on purpose so you can watch it recover.

React 19 + TypeScript + Vite + Tailwind on the front, XState for the call phase, Nano Stores for the state around it, and a small Node `ws` server for signaling. No SFU, no third-party service, no API keys.

```
browser A ──ws /signal──┐                ┌──ws /signal── browser B
                        └─ signaling ────┘
                           server (rooms, roles, relay)
browser A ════════ RTCPeerConnection: audio, video, data channel ════════ browser B
```

## Run it

```bash
npm install
npm run dev          # http://localhost:5212, signaling runs inside the Vite server
```

Open the same room link in two tabs (or two devices on the same network). For a production-style run: `npm run build && npm start` (serves `dist/` and `/signal` on `PORT`, default 8080).

## Design decisions

- **Perfect negotiation, with roles assigned by the server.** Both sides run the same negotiation code (`src/rtc/negotiator.ts`, the W3C pattern). When offers cross (glare), the impolite peer ignores the incoming offer and the polite peer rolls back and answers. The server gives the first joiner the impolite role and a newcomer always the *opposite* of whoever is already there, so roles stay distinct after the original first joiner leaves. The collision rule is a pure function with a table test.
- **The newcomer makes the first offer.** Both peers offering at the very first negotiation is legal under perfect negotiation, and I built it that way first. In Chromium it stalled: when the polite side's implicit rollback landed while its *first* `setLocalDescription` was still running, ICE gathering never produced a candidate and the call sat in "connecting" forever. A standalone two-PC repro in one page did not stall, so this looks timing-dependent. The fix: the person already in the room waits for the newcomer's offer, and adds its tracks and data channel after applying it (`addTrack` then reuses the offered transceivers, so the answer is sendrecv). Later glare (ICE restarts, renegotiation) still goes through the collision rules, and an e2e test forces it. Undoing the fix makes four e2e tests fail.
- **Manual offers are guarded.** `negotiationneeded` only fires in `stable`, but the fault lab can call `makeOffer()` by hand. The e2e glare test caught a real bug here: two offers in flight produced two answers, and the second failed with "Called in wrong state: stable". `makeOffer` now skips when an offer is already pending or the state is not stable.
- **A signaling drop does not end the call.** Media is peer to peer, so losing the WebSocket should not hang up. The client reconnects with backoff (250 ms doubling to 4 s, with jitter) and rejoins with the same `sessionId`. The server keeps the seat for 5 s after a socket closes; a rejoin inside that window is a resume, and the peer is never told anyone left. After the window, the seat is freed and the peer gets `peer-left`. Room logic is pure (`server/rooms.ts`, the caller passes `now`) so the grace period is tested without timers.
- **Dead sockets are found by ping/pong**, not just by close frames, since a closed laptop lid sends no close frame.
- **ICE recovery.** `failed` triggers `restartIce()` at once; `disconnected` gets two seconds to heal by itself first.
- **Mute and camera-off do not renegotiate.** They set `track.enabled = false` and tell the peer over the data channel, which shows a "muted" badge and "Camera off".
- **The data channel is negotiated (`id: 0`)** on both sides, so nobody waits on `ondatachannel`.
- **Stats people can act on.** `src/rtc/stats.ts` turns a raw `RTCStatsReport` into incoming kbps, packet loss, round trip, jitter, resolution/fps and the candidate route (host, srflx, relay). Rates come from the delta between two samples, not totals since the call began, and counters that go backwards after renegotiation count as no data. Quality thresholds loosely follow ITU-T G.114 for delay and common WebRTC guidance for loss.
- **XState for the phase, Nano Stores for everything else.** The machine (`idle → media → joining → waiting → connecting → connected ⇄ reconnecting`, plus `failed` and `ended`) never touches WebRTC. The session feeds it facts. Stats, chat, mic/cam and the log are small atoms that only the components that read them re-render for.
- **One server for dev and prod.** The signaling socket attaches to any `http.Server` on `/signal`: a Vite plugin in dev, `server/main.ts` in production. With `exclusive: true` (production) other upgrade paths are refused instead of left hanging. Under Vite they are left alone for the HMR socket.
- **Wire validation.** Client frames are capped at 64 KB and checked shape by shape. The server relays SDP and candidates without reading them.

## How it was tested

- **66 unit tests (Vitest):** protocol parsing (10), room registry: roles, room full, relay isolation, leave, resume inside the grace window, expiry, validation (11), signaling over a real HTTP server and `ws` clients (5), the negotiator against a fake peer connection that follows the signaling state machine: glare on both roles, candidate errors, skipped manual offers, the `beforeAnswer` hook (12), stats snapshot/summary/grade (12), the reconnecting signal client with a fake socket and fake timers (5), the call machine (7), and the join form, stats panel and room-id helper (4).
- **16 end-to-end tests (Playwright, 8 scenarios × desktop Chrome and Pixel 7):** two real Chromium contexts connect through real `RTCPeerConnection`s, using Chromium's fake capture devices (a synthetic test pattern and beep). Covered: both sides decode remote video frames, bitrate above zero, `host → host` route, exactly one polite side, and the self-view sits inside the remote video; chat both ways and mute/camera-off on the other side; a third person turned away; a peer leaves and a new one connects with the opposite role; dropping the signaling socket keeps the call up with bytes still flowing, the peer never sees a leave, and an ICE restart works over the resumed socket; ICE restart plus three rounds of simultaneous renegotiation from both sides end `stable` and connected with no negotiation errors; a blocked camera shows a clear message; axe finds no violations on the join form or the call screen.
- CI runs lint, typecheck, unit tests and build on Node 22 and 24, then the e2e suite twice: against the Vite dev server and against the production server (`npm run e2e:prod`).
- **Breaking it on purpose.** Each of these was made, seen to fail, and reverted:
  1. polite side also ignores colliding offers → negotiator unit test fails
  2. newcomer always polite → room registry role test fails
  3. packet loss computed from totals instead of the interval → stats test fails
  4. no grace period on socket drop → resume unit test and the "dropping signaling" e2e test fail
  5. both peers offering at the first negotiation (the Chromium stall above) → e2e tests time out in "connecting"
  6. self-view tile not positioned over the remote video → the layout assertion in the first e2e test fails (this one was a real bug, found in a screenshot)

All media in tests is Chromium's synthetic fake device; no real camera or network conditions were measured.

## Honest limits

- **No TURN server.** It works on localhost and on most LANs with host candidates. Across the internet, many NATs need STUN at least and some need TURN. `VITE_ICE_SERVERS` takes a JSON `RTCIceServer[]`, but nothing was tested through one.
- **Two people only, mesh-free by design.** Group calls want an SFU (LiveKit, mediasoup); this project is about the browser side of WebRTC, not media servers.
- **Signals sent while the peer is mid-reconnect are dropped**, not queued. ICE restart recovers from that, but a resume does not replay missed messages.
- **Rooms live in one server's memory.** Several instances would need shared state (Redis or similar) and sticky WebSockets.
- **No auth.** Anyone with the room link can take the second seat.
- **Only Chromium is tested.** Safari and Firefox implement perfect negotiation too, but neither is in CI.
- The Chromium stall is described as observed, not root-caused; the workaround avoids it rather than proving why it happens.
- The `window.__peerCall` hook exists for the e2e tests and would be stripped in a real product.
