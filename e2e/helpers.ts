import { expect, type Browser, type BrowserContext, type Page, type TestInfo } from "@playwright/test";

let n = 0;
/** A room per test (and per project), so parallel tests never share one. */
export function freshRoom(info: TestInfo): string {
  return `e2e-${info.project.name}-${info.workerIndex}-${Date.now().toString(36)}-${++n}`.slice(0, 32);
}

/** A second person needs a second browser context: separate session, separate media. */
export async function person(browser: Browser, info: TestInfo): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({ ...info.project.use, baseURL: "http://localhost:5212" });
  return { ctx, page: await ctx.newPage() };
}

export async function join(page: Page, room: string, name: string): Promise<void> {
  await page.goto(`/?room=${room}`);
  await page.getByLabel("Your name").fill(name);
  await page.getByRole("button", { name: "Join with camera and mic" }).click();
}

export function phase(page: Page) {
  return page.getByTestId("phase");
}

export async function expectConnected(page: Page): Promise<void> {
  await expect(phase(page)).toHaveAttribute("data-phase", "connected", { timeout: 15_000 });
}

/** The remote <video> has decoded at least one real frame. */
export async function expectRemoteVideo(page: Page): Promise<void> {
  await expect
    .poll(() => page.getByTestId("remote-video").evaluate((v: HTMLVideoElement) => v.videoWidth), { timeout: 15_000 })
    .toBeGreaterThan(0);
}

export function debug(page: Page) {
  return page.evaluate(() => window.__peerCall!.debug());
}

export async function bytesIn(page: Page): Promise<number> {
  return page.evaluate(async () => {
    const pc = (window.__peerCall as unknown as { pc: RTCPeerConnection | null }).pc;
    if (!pc) return 0;
    let total = 0;
    (await pc.getStats()).forEach((s: { type: string; bytesReceived?: number }) => {
      if (s.type === "inbound-rtp") total += s.bytesReceived ?? 0;
    });
    return total;
  });
}
