import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { bytesIn, debug, expectConnected, expectRemoteVideo, freshRoom, join, person, phase } from "./helpers.ts";

test("two people connect and see each other's video", async ({ page, browser }, info) => {
  const room = freshRoom(info);
  await join(page, room, "Ada");
  await expect(phase(page)).toHaveAttribute("data-phase", "waiting");

  const b = await person(browser, info);
  await join(b.page, room, "Grace");

  await expectConnected(page);
  await expectConnected(b.page);
  await expect(phase(page)).toContainText("Grace");
  await expect(phase(b.page)).toContainText("Ada");
  await expectRemoteVideo(page);
  await expectRemoteVideo(b.page);

  // Live stats from getStats(): bitrate above zero and a host-to-host route on localhost.
  await expect(page.getByTestId("stat-kbps")).not.toHaveText(/^(–|0 kbps)$/, { timeout: 10_000 });
  await expect(page.getByTestId("stat-route")).toHaveText("host → host");

  // The self-view sits inside the remote video (picture in picture), on phones too.
  const outer = (await page.getByTestId("remote-video").boundingBox())!;
  const inner = (await page.getByTestId("local-video").boundingBox())!;
  expect(inner.x).toBeGreaterThanOrEqual(outer.x);
  expect(inner.y).toBeGreaterThanOrEqual(outer.y);
  expect(inner.x + inner.width).toBeLessThanOrEqual(outer.x + outer.width);
  expect(inner.y + inner.height).toBeLessThanOrEqual(outer.y + outer.height);

  // Exactly one side is polite.
  const [da, db] = [await debug(page), await debug(b.page)];
  expect(da.polite).not.toBe(db.polite);
  await b.ctx.close();
});

test("chat and mute state travel over the data channel", async ({ page, browser }, info) => {
  const room = freshRoom(info);
  const b = await person(browser, info);
  await join(page, room, "Ada");
  await join(b.page, room, "Grace");
  await expectConnected(page);
  await expectConnected(b.page);

  await page.getByLabel("Message").fill("hello from Ada");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(b.page.getByTestId("chat-log")).toContainText("hello from Ada");
  await b.page.getByLabel("Message").fill("hi Ada");
  await b.page.getByLabel("Message").press("Enter");
  await expect(page.getByTestId("chat-log")).toContainText("hi Ada");

  await page.getByRole("button", { name: "Mute" }).click();
  await page.getByRole("button", { name: "Stop camera" }).click();
  await expect(b.page.getByTestId("remote-video-muted")).toBeVisible();
  await expect(b.page.getByTestId("remote-video-off")).toHaveText("Camera off");

  await page.getByRole("button", { name: "Unmute" }).click();
  await expect(b.page.getByTestId("remote-video-muted")).toBeHidden();
  await b.ctx.close();
});

test("a third person is turned away when the room is full", async ({ page, browser }, info) => {
  const room = freshRoom(info);
  const b = await person(browser, info);
  const c = await person(browser, info);
  await join(page, room, "Ada");
  await join(b.page, room, "Grace");
  await expectConnected(page);

  await join(c.page, room, "Linus");
  await expect(c.page.getByRole("alert")).toHaveText("This room already has two people in it.");
  // The two already in the call are untouched.
  await expect(phase(page)).toHaveAttribute("data-phase", "connected");
  await b.ctx.close();
  await c.ctx.close();
});

test("when a peer leaves, the room reopens and a new peer can connect", async ({ page, browser }, info) => {
  const room = freshRoom(info);
  const b = await person(browser, info);
  await join(page, room, "Ada");
  await join(b.page, room, "Grace");
  await expectConnected(page);

  await b.page.getByRole("button", { name: "Leave" }).click();
  await expect(phase(page)).toHaveAttribute("data-phase", "waiting");
  await expect(b.page.getByRole("button", { name: "Join with camera and mic" })).toBeVisible();

  const c = await person(browser, info);
  await join(c.page, room, "Linus");
  await expectConnected(page);
  await expectConnected(c.page);
  await expectRemoteVideo(page);
  // The newcomer took the role opposite to Ada's, whatever Ada's was.
  expect((await debug(page)).polite).not.toBe((await debug(c.page)).polite);
  await b.ctx.close();
  await c.ctx.close();
});

test("dropping the signaling socket does not end the call", async ({ page, browser }, info) => {
  const room = freshRoom(info);
  const b = await person(browser, info);
  await join(page, room, "Ada");
  await join(b.page, room, "Grace");
  await expectConnected(page);
  await expectRemoteVideo(page);

  await page.getByRole("button", { name: "Drop signaling" }).click();
  await expect(page.getByTestId("event-log")).toContainText("signaling lost");
  await expect(page.getByTestId("signal")).toHaveAttribute("data-signal", "online");
  await expect(page.getByTestId("event-log")).toContainText("signaling resumed");

  // Media kept flowing peer to peer, and Grace never saw Ada leave.
  const before = await bytesIn(page);
  await expect.poll(() => bytesIn(page), { timeout: 5000 }).toBeGreaterThan(before);
  await expect(phase(page)).toHaveAttribute("data-phase", "connected");
  await expect(phase(b.page)).toHaveAttribute("data-phase", "connected");
  await expect(b.page.getByTestId("event-log")).not.toContainText("peer left");

  // Signaling still works after the resume: an ICE restart needs a fresh offer/answer.
  await page.getByRole("button", { name: "Restart ICE" }).click();
  await expect.poll(async () => (await debug(b.page)).counts.answers + (await debug(page)).counts.answers).toBeGreaterThan(1);
  await expectConnected(page);
  await b.ctx.close();
});

test("ICE restart and simultaneous renegotiation leave both sides stable", async ({ page, browser }, info) => {
  const room = freshRoom(info);
  const b = await person(browser, info);
  await join(page, room, "Ada");
  await join(b.page, room, "Grace");
  await expectConnected(page);
  await expectConnected(b.page);

  await page.getByRole("button", { name: "Restart ICE" }).click();
  await expect(page.getByTestId("negotiation")).toContainText("ICE restarts 1");

  // Both sides start an offer in the same instant. Whoever loses the race must yield.
  for (let i = 0; i < 3; i++) {
    await Promise.all([
      page.evaluate(() => window.__peerCall!.renegotiate()),
      b.page.evaluate(() => window.__peerCall!.renegotiate()),
    ]);
  }
  await expect.poll(async () => (await debug(page)).signalingState, { timeout: 10_000 }).toBe("stable");
  await expect.poll(async () => (await debug(b.page)).signalingState, { timeout: 10_000 }).toBe("stable");
  await expectConnected(page);
  await expectConnected(b.page);
  const before = await bytesIn(b.page);
  await expect.poll(() => bytesIn(b.page), { timeout: 5000 }).toBeGreaterThan(before);
  await expect(page.getByTestId("event-log")).not.toContainText("negotiation error");
  await expect(b.page.getByTestId("event-log")).not.toContainText("negotiation error");
  await b.ctx.close();
});

test("blocked camera shows a clear message on the join form", async ({ page }) => {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException("denied", "NotAllowedError"));
  });
  await page.goto("/?room=blocked-cam");
  await page.getByLabel("Your name").fill("Ada");
  await page.getByRole("button", { name: "Join with camera and mic" }).click();
  await expect(page.getByRole("alert")).toContainText("Camera and microphone access was blocked");
});

test("join form and call screen have no axe violations", async ({ page, browser }, info) => {
  await page.goto("/");
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  const room = freshRoom(info);
  const b = await person(browser, info);
  await join(page, room, "Ada");
  await join(b.page, room, "Grace");
  await expectConnected(page);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await b.ctx.close();
});
