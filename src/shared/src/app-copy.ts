/**
 * Lines worded the same on the web and (in Swift, `AppCopy`) the apps, so
 * they can't drift apart (#1071).
 */
export const APP_COPY = {
  /** A page or column before its lists have arrived. */
  loading: "Getting your lists…",
  /** The Send feedback field's prompt: it asks for ideas as well as faults. */
  feedbackPrompt: "What’s wrong, or what could be better?",
  /** Under Settings' Appearance choices. */
  appearanceHint: "System follows your device’s light or dark setting.",
} as const;
