import { describe, expect, it } from "vitest";
import { isNetworkFailure } from "../sentry";

describe("isNetworkFailure", () => {
  it.each([
    "Failed to fetch",
    "Load failed",
    "NetworkError when attempting to fetch resource.",
  ])("drops the browser's %s", (message) => {
    expect(isNetworkFailure(new TypeError(message))).toBe(true);
  });

  it.each([
    "Failed to fetch (api.nylonimpossible.com)",
    "Load failed (api.nylonimpossible.com)",
    "NetworkError when attempting to fetch resource. (localhost:8787)",
  ])(
    "drops %s, with the host Sentry's fetch instrumentation adds",
    (message) => {
      expect(isNetworkFailure(new TypeError(message))).toBe(true);
    },
  );

  it("keeps a TypeError that only starts with the same words", () => {
    expect(isNetworkFailure(new TypeError("Failed to fetch user"))).toBe(false);
  });

  it("keeps other TypeErrors", () => {
    expect(
      isNetworkFailure(new TypeError("Cannot read properties of undefined")),
    ).toBe(false);
  });

  it("keeps a server error that happens to say the same words", () => {
    expect(isNetworkFailure(new Error("Failed to fetch"))).toBe(false);
  });

  it("keeps anything that isn't an error", () => {
    expect(isNetworkFailure("Failed to fetch")).toBe(false);
    expect(isNetworkFailure(undefined)).toBe(false);
  });
});
