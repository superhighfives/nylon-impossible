import { APP_COPY } from "@nylon-impossible/shared";
import { describe, expect, it } from "vitest";

// Mirrored in the Apple app's AppCopyTests.
describe("APP_COPY", () => {
  it("words loading, the feedback prompt and the Appearance hint as the apps do", () => {
    expect(APP_COPY).toEqual({
      loading: "Getting your lists…",
      feedbackPrompt: "What’s wrong, or what could be better?",
      appearanceHint: "System follows your device’s light or dark setting.",
    });
  });
});
