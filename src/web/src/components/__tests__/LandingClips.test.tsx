import {
  LANDING_CLIPS,
  LANDING_KEY_HOLD,
  LANDING_STILLS,
  type LandingClip,
} from "@nylon-impossible/shared/landing-media";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type Mock,
  vi,
} from "vitest";
import { FEATURES, LandingPage } from "../LandingPage";

/**
 * The landing page's clips (#968, slice 2): each loops, muted and inline,
 * over its still; loads only near the viewport; plays only while on screen;
 * never under reduced motion. Keyboard first's keycaps light in time.
 */

vi.mock("@clerk/tanstack-react-start", () => ({
  SignInButton: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  SignUpButton: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, children, ...props }: { to: string; children: ReactNode }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
}));

/** An IntersectionObserver the test moves things in and out of view for. */
class FakeObserver {
  static all: FakeObserver[] = [];
  targets = new Set<Element>();
  constructor(
    private callback: IntersectionObserverCallback,
    readonly options: IntersectionObserverInit = {},
  ) {
    FakeObserver.all.push(this);
  }
  observe(target: Element) {
    this.targets.add(target);
  }
  unobserve(target: Element) {
    this.targets.delete(target);
  }
  disconnect() {
    this.targets.clear();
  }
  takeRecords() {
    return [];
  }
  /** Near: the loading margin. On screen: the threshold. */
  static move(target: Element, where: "far" | "near" | "on") {
    for (const o of FakeObserver.all) {
      if (!o.targets.has(target)) continue;
      const isNearObserver = !!o.options.rootMargin;
      const isIntersecting = isNearObserver ? where !== "far" : where === "on";
      o.callback(
        [{ isIntersecting, target } as IntersectionObserverEntry],
        o as unknown as IntersectionObserver,
      );
    }
  }
}

let play: Mock<() => Promise<void>>;
let pause: Mock<() => void>;
let reduced = false;

beforeEach(() => {
  FakeObserver.all = [];
  reduced = false;
  vi.stubGlobal("IntersectionObserver", FakeObserver);
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("reduce") ? reduced : false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
  }));
  play = vi.fn(() => Promise.resolve());
  pause = vi.fn();
  vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(play);
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(pause);
  // jsdom doesn't load media: a video with a src has it as its currentSrc.
  vi.spyOn(HTMLMediaElement.prototype, "currentSrc", "get").mockImplementation(
    function (this: HTMLMediaElement) {
      return this.getAttribute("src") ?? "";
    },
  );
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const videos = (container: HTMLElement) => [
  ...container.querySelectorAll<HTMLVideoElement>("video"),
];

describe("landing clips", () => {
  it("gives the hero and each feature a muted, looping, inline clip with a poster, in both themes", async () => {
    const { container } = render(<LandingPage />);
    const sections = [
      {
        root: container.querySelector("figure") as HTMLElement,
        clips: [LANDING_CLIPS.hero],
      },
      ...FEATURES.map((feature) => ({
        root: container.querySelector(
          `[data-feature="${feature.id}"]`,
        ) as HTMLElement,
        clips: [
          LANDING_CLIPS[feature.clip],
          ...(feature.phoneClip ? [LANDING_CLIPS[feature.phoneClip]] : []),
        ],
      })),
    ];
    expect(sections).toHaveLength(6);
    for (const { root, clips } of sections) {
      const all = [...root.querySelectorAll("video")];
      expect(all.map((v) => `${v.dataset.clip}-${v.dataset.mode}`)).toEqual(
        clips.flatMap((clip) => [`${clip.name}-light`, `${clip.name}-dark`]),
      );
      await act(async () => {
        for (const video of all) FakeObserver.move(video, "near");
      });
      for (const video of all) {
        const clip = clips.find((c) => c.name === video.dataset.clip);
        if (!clip) throw new Error(`No clip ${video.dataset.clip}`);
        const still = LANDING_STILLS[clip.still];
        expect(video.muted).toBe(true);
        expect(video.loop).toBe(true);
        expect(video).toHaveAttribute("playsinline");
        expect(video).not.toHaveAttribute("autoplay");
        // Sized like its still, so nothing shifts when it loads.
        expect(video).toHaveAttribute("width", String(still.width));
        expect(video).toHaveAttribute("height", String(still.height));
        expect(video).toHaveAttribute(
          "poster",
          `/images/landing/${clip.name}-${video.dataset.mode}.webp`,
        );
        expect(video).toHaveAttribute(
          "src",
          `/images/landing/${clip.name}-${video.dataset.mode}.mp4`,
        );
        // The still under it carries the alt text.
        expect(video).toHaveAttribute("aria-hidden", "true");
      }
    }
  });

  it("loads nothing until a clip is near the viewport, and the 2× file on a 2× screen", async () => {
    vi.stubGlobal("devicePixelRatio", 2);
    const { container } = render(<LandingPage />);
    const [video] = videos(container);
    expect(video).not.toHaveAttribute("src");
    expect(video).not.toHaveAttribute("poster");
    expect(video).toHaveAttribute("preload", "none");
    await act(async () => FakeObserver.move(video, "near"));
    expect(video.getAttribute("src")).toMatch(/@2x\.mp4$/);
    expect(video.getAttribute("poster")).toMatch(/@2x\.webp$/);
    expect(play).not.toHaveBeenCalled();
  });

  it("plays a clip only while it's on screen", async () => {
    const { container } = render(<LandingPage />);
    const [video] = videos(container);
    await act(async () => FakeObserver.move(video, "on"));
    expect(play).toHaveBeenCalledTimes(1);
    pause.mockClear();
    await act(async () => FakeObserver.move(video, "near"));
    expect(pause).toHaveBeenCalled();
    expect(play).toHaveBeenCalledTimes(1);
  });

  it("under reduced motion, loads and plays no clip, and hides them for the stills", async () => {
    reduced = true;
    const { container } = render(<LandingPage />);
    for (const video of videos(container)) {
      await act(async () => FakeObserver.move(video, "on"));
      expect(video).not.toHaveAttribute("src");
      expect(video).not.toHaveAttribute("autoplay");
      expect(video.className).toContain("motion-reduce:hidden");
    }
    expect(play).not.toHaveBeenCalled();
    // Each section's still is still there to show.
    for (const feature of FEATURES) {
      expect(screen.getAllByAltText(feature.alt)).toHaveLength(2);
    }
  });

  it("also honours the site's reduced-motion hint", async () => {
    document.documentElement.dataset.reducedMotion = "reduce";
    try {
      const { container } = render(<LandingPage />);
      for (const video of videos(container)) {
        await act(async () => FakeObserver.move(video, "on"));
      }
      expect(play).not.toHaveBeenCalled();
    } finally {
      delete document.documentElement.dataset.reducedMotion;
    }
  });

  it("lights Keyboard first's keycaps in time with its clip", async () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      frames.push(cb);
      return frames.length;
    });
    vi.stubGlobal("cancelAnimationFrame", () => {});
    const { container } = render(<LandingPage />);
    const row = container.querySelector(
      '[data-feature="keyboard"]',
    ) as HTMLElement;
    const keys = within(row).getByRole("list", { name: "Keys" });
    const lit = () =>
      [...keys.querySelectorAll("[data-lit]")].map(
        (li) => (li as HTMLElement).dataset.command,
      );
    const [video] = videos(row);
    let time = 0;
    vi.spyOn(video, "currentTime", "get").mockImplementation(() => time);
    const at = async (t: number) => {
      time = t;
      await act(async () => frames.shift()?.(0));
    };

    expect(lit()).toEqual([]);
    await act(async () => video.dispatchEvent(new Event("playing")));
    for (const press of LANDING_CLIPS.keyboard.keys) {
      await at(press.at + LANDING_KEY_HOLD / 2);
      expect(lit(), `${press.at}s`).toEqual([press.command]);
      // The keycap itself is drawn lit.
      const li = keys.querySelector(`[data-command="${press.command}"]`);
      expect(li?.querySelector("kbd")?.className).toContain("bg-n-ink");
    }
    // Between presses, and once it stops, nothing is lit.
    await at(LANDING_CLIPS.keyboard.keys[0].at - 0.1);
    expect(lit()).toEqual([]);
    await at(LANDING_CLIPS.keyboard.keys[2].at);
    expect(lit()).toEqual(["open"]);
    await act(async () => video.dispatchEvent(new Event("pause")));
    expect(lit()).toEqual([]);
  });

  // #1081: below 640px (Tailwind's `sm`), adding and the open todo play an
  // iPhone clip over the iPhone still. A video that's display: none never
  // intersects, so it never loads: each layout hides the other's.
  it("plays an iPhone clip for adding and the open todo below 640px, and the wide clip only above", () => {
    const { container } = render(<LandingPage />);
    expect(
      FEATURES.filter((feature) => feature.phoneClip).map((f) => f.id),
    ).toEqual(["add", "detail"]);
    for (const feature of FEATURES) {
      const row = container.querySelector(
        `[data-feature="${feature.id}"]`,
      ) as HTMLElement;
      const wide = videos(row).filter(
        (v) => v.dataset.clip === LANDING_CLIPS[feature.clip].name,
      );
      expect(wide).toHaveLength(2);
      if (!feature.phoneClip) {
        expect(videos(row)).toHaveLength(2);
        for (const video of wide)
          expect(video.className).not.toMatch(/sm:hidden/);
        continue;
      }
      const clip: LandingClip = LANDING_CLIPS[feature.phoneClip];
      expect(clip.iphoneTest).toBeTruthy();
      expect(clip.still).toBe(
        feature.id === "add" ? "addPhone" : "detailPhone",
      );
      const phone = videos(row).filter((v) => v.dataset.clip === clip.name);
      expect(phone.map((v) => v.dataset.mode)).toEqual(["light", "dark"]);
      // A phone never shows (so never loads) the wide clip…
      for (const video of wide)
        expect(video.className).toContain("max-sm:hidden");
      // …and a wide screen never the iPhone's.
      for (const video of phone) {
        expect(video.className.split(" ")).toContain("sm:hidden");
        expect(video.className).not.toContain("max-sm:hidden");
      }
    }
  });

  it("loads the iPhone clip it comes near on a phone, and not the wide one", async () => {
    const { container } = render(<LandingPage />);
    const row = container.querySelector('[data-feature="add"]') as HTMLElement;
    const phone = videos(row).filter(
      (v) => v.dataset.clip === LANDING_CLIPS.addPhone.name,
    );
    const wide = videos(row).filter(
      (v) => v.dataset.clip === LANDING_CLIPS.add.name,
    );
    // On a phone only the iPhone clip is displayed, so only it intersects.
    await act(async () => {
      for (const video of phone) FakeObserver.move(video, "on");
    });
    for (const video of phone)
      expect(video.getAttribute("src")).toMatch(
        /clip-add-phone-(light|dark)\.mp4$/,
      );
    for (const video of wide) expect(video).not.toHaveAttribute("src");
    expect(play).toHaveBeenCalledTimes(2);
  });
});
