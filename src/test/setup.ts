import "@testing-library/jest-dom/vitest";
import { afterEach } from "vitest";

// Server tests run in the node environment, where there is no DOM to set up.
if (typeof window !== "undefined") {
  // jsdom has no layout APIs; stub the ones components touch.
  Element.prototype.scrollTo ??= function () {};
  const { cleanup } = await import("@testing-library/react");
  afterEach(() => cleanup());
}
