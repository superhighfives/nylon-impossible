import { SignInButton, SignUpButton } from "@clerk/tanstack-react-start";
import {
  LANDING_CLIPS,
  LANDING_MODES,
  LANDING_STILLS,
  type LandingClip,
  type LandingClipKey,
  type LandingMode,
  type LandingStill,
  type LandingStillKey,
  landingClipPath,
  landingStillPath,
  litKeyAt,
} from "@nylon-impossible/shared/landing-media";
import { Link } from "@tanstack/react-router";
import {
  type CSSProperties,
  Fragment,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { Button } from "./ui";
import { Keys } from "./ui/Keys";
import { commandById } from "./wide/commands";

/** The headline and subhead, kept together so they're easy to change. */
export const LANDING_COPY = {
  headline: "Today, this week, someday.",
  lead: "Nylon is a todo list shaped by time.",
  subhead:
    "Things you don't get to move along on their own, and done means gone. The same on the web, iPhone and Mac.",
};

/** The iPhone and Mac app: one App Store record (Universal Purchase). */
export const APP_STORE_URL = "https://apps.apple.com/app/id6759636150";

/** The three horizons, in the order todos move through them. */
const horizons = [
  {
    title: "Today",
    body: "What you're doing now. Anything still here tomorrow moves on to this week by itself.",
  },
  {
    title: "This week",
    body: "What's coming up. After seven days it settles into someday, without you sorting it.",
  },
  {
    title: "Someday",
    body: "Everything else, kept out of the way until you want it.",
  },
];

/**
 * What Nylon does, one row each (#968), with "Small on purpose" folded in.
 * Each row's clip and still come from the shared demo data, like every platform's
 * (principle 5).
 */
export const FEATURES: {
  id: string;
  title: string;
  body: string;
  /** The looping clip, recorded over the still's region. */
  clip: LandingClipKey;
  /**
   * The phone layout's iPhone clip, where the wide crop is too small to
   * read (#1081). Its still is the picture under it.
   */
  phoneClip?: LandingClipKey;
  alt: string;
}[] = [
  {
    id: "add",
    clip: "add",
    title: "Add in one motion",
    body: "Type “Call the dentist friday” and it's due Friday. Paste a link and it titles itself.",
    phoneClip: "addPhone",
    alt: "“Call the dentist friday” typed into this week's Add.",
  },
  {
    id: "done",
    clip: "done",
    title: "Done means gone",
    body: "Tick a todo and it leaves straight away, with Undo if you need it.",
    alt: "A todo marked done has left today, and a toast offers Undo.",
  },
  {
    id: "detail",
    clip: "detail",
    title: "The open todo",
    body: "Open a todo for its subtasks, links, notes and Repeat. Every edit saves as you make it.",
    phoneClip: "detailPhone",
    alt: "Plan Lisbon trip, open beside this week, with its subtasks, a link and notes.",
  },
  {
    id: "lists",
    clip: "lists",
    title: "Lists that stay put",
    body: "Groceries, a project, a trip. Your own lists sit beside the time lists and never age.",
    alt: "Groceries, a list that never ages, as a column beside someday.",
  },
  {
    id: "keyboard",
    clip: "keyboard",
    title: "Keyboard first",
    body: "On a wide screen or in the menu bar, everything you can click has a key.",
    alt: "A todo in today selected from the keyboard.",
  },
];

/**
 * Keyboard first's keys: each command its clip presses, once, in the order
 * it first presses them, from the board's own command list.
 */
export const KEYBOARD_COMMANDS = [
  ...new Set(LANDING_CLIPS.keyboard.keys.map((press) => press.command)),
].map(commandById);

/** Where Nylon runs, all synced as you type and fine offline. */
const platforms = [
  {
    title: "Web",
    body: "The full board in any desktop browser: three time columns and your lists.",
  },
  {
    title: "Web on your phone",
    body: "The same app in a mobile browser, with nothing to install.",
  },
  {
    title: "iPhone",
    body: "Swipe to mark done, and a today widget on your Home Screen.",
  },
  {
    title: "Mac",
    body: "Quick add and today's todos, from the menu bar.",
  },
];

const BOARD_ALT =
  "Nylon on the web: today, this week and someday side by side, with a sidebar of lists.";
const PHONE_ALT = "Nylon on iPhone, showing today.";
const COLUMNS_ALT =
  "Today, this week and someday as three columns, each with its own todos.";
export const MAC_TODAY_ALT = "Nylon in the Mac menu bar, showing today.";
export const MAC_QUICK_ADD_ALT =
  "Quick add in the Mac menu bar, with “Call the dentist friday” typed in.";

const linkClass =
  "rounded-sm transition-colors duration-(--n-duration-fast) active:text-n-ink pointer-fine:hover:text-n-ink n-focus";

const PHONE_FRAME = "overflow-clip rounded-[14%/6.5%] border border-n-hairline";
const WIDE_FRAME = "overflow-clip rounded-n-field border border-n-hairline";

function srcSet(still: LandingStill, mode: LandingMode): string {
  return `${landingStillPath(still, mode, 1)} 1x, ${landingStillPath(still, mode, 2)} 2x`;
}

/**
 * A still in each theme, at 1× and 2×; the app's class-based dark mode picks
 * which shows. Every one is lazy, the hero's too: a lazy image that's hidden
 * (the other theme's, or the board on a phone) is never fetched, and the
 * server can't know the visitor's theme on a first visit, before client
 * hints arrive, to load only the right one eagerly. `phone` swaps in an
 * iPhone still below `sm`.
 */
function Still({
  still: key,
  phone,
  alt,
  className = "",
}: {
  still: LandingStillKey;
  phone?: LandingStillKey;
  alt: string;
  className?: string;
}) {
  const still = LANDING_STILLS[key];
  const phoneStill = phone ? LANDING_STILLS[phone] : undefined;
  return (
    <>
      {LANDING_MODES.map((mode) => {
        return (
          <picture
            key={mode}
            className={
              mode === "light" ? "contents dark:hidden" : "hidden dark:contents"
            }
          >
            {phoneStill && (
              <source
                media="(max-width: 639px)"
                srcSet={srcSet(phoneStill, mode)}
                width={phoneStill.width}
                height={phoneStill.height}
              />
            )}
            <img
              src={landingStillPath(still, mode, 1)}
              srcSet={srcSet(still, mode)}
              width={still.width}
              height={still.height}
              alt={alt}
              decoding="async"
              loading="lazy"
              data-still={still.name}
              data-mode={mode}
              className={`block h-auto w-full ${className}`}
            />
          </picture>
        );
      })}
    </>
  );
}

function prefersReducedMotion(): boolean {
  return (
    document.documentElement.dataset.reducedMotion === "reduce" ||
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true
  );
}

/** How far ahead of the viewport a clip starts loading. */
const CLIP_NEAR = "50% 0px";
/** How much of a clip has to be on screen for it to play. */
const CLIP_ON_SCREEN = 0.25;

/**
 * One theme's clip, over its still. Nothing loads until it's near the
 * viewport, and it plays only while on screen; no `autoPlay`. A clip that's
 * hidden (the other theme's, the phone layout's, or any under reduced
 * motion, by CSS) never intersects, so it never loads or plays. `onTime`
 * hears the playhead while it plays, and `undefined` when it stops.
 */
function ClipVideo({
  clip,
  mode,
  className,
  onTime,
}: {
  clip: LandingClip;
  mode: LandingMode;
  className: string;
  onTime?: (time: number | undefined) => void;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const onScreen = useRef(false);
  const [density, setDensity] = useState<1 | 2>();
  const still = LANDING_STILLS[clip.still];

  useEffect(() => {
    const video = ref.current;
    if (!video || typeof IntersectionObserver === "undefined") return;
    if (prefersReducedMotion()) return;
    const near = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;
        setDensity(window.devicePixelRatio >= 1.5 ? 2 : 1);
        near.disconnect();
      },
      { rootMargin: CLIP_NEAR },
    );
    const visible = new IntersectionObserver(
      ([entry]) => {
        onScreen.current = !!entry?.isIntersecting;
        if (onScreen.current && video.currentSrc && !prefersReducedMotion()) {
          video.play().catch(() => {});
        } else {
          video.pause();
        }
      },
      { threshold: CLIP_ON_SCREEN },
    );
    near.observe(video);
    visible.observe(video);
    return () => {
      // A removed video pauses by itself.
      near.disconnect();
      visible.disconnect();
    };
  }, []);

  // Once its source is set, a clip that's already on screen starts.
  useEffect(() => {
    const video = ref.current;
    if (!video || !density || !onScreen.current) return;
    video.play().catch(() => {});
  }, [density]);

  useEffect(() => {
    const video = ref.current;
    if (!video || !onTime) return;
    let frame = 0;
    const tick = () => {
      onTime(video.currentTime);
      frame = requestAnimationFrame(tick);
    };
    const start = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(tick);
    };
    const stop = () => {
      cancelAnimationFrame(frame);
      onTime(undefined);
    };
    video.addEventListener("playing", start);
    video.addEventListener("pause", stop);
    return () => {
      video.removeEventListener("playing", start);
      video.removeEventListener("pause", stop);
      cancelAnimationFrame(frame);
    };
  }, [onTime]);

  return (
    <video
      ref={ref}
      muted
      loop
      playsInline
      preload={density ? "auto" : "none"}
      poster={density && landingClipPath(clip, mode, density, "poster")}
      src={density && landingClipPath(clip, mode, density)}
      width={still.width}
      height={still.height}
      aria-hidden="true"
      tabIndex={-1}
      data-clip={clip.name}
      data-mode={mode}
      className={`absolute inset-0 h-full w-full motion-reduce:hidden in-data-[reduced-motion=reduce]:hidden ${className}`}
    />
  );
}

const THEME_CLASS: Record<LandingMode, string> = {
  light: "dark:hidden",
  dark: "not-dark:hidden",
};

/**
 * A clip in each theme over its still (#968). The still is the picture
 * until the clip is near and under reduced motion. Below `sm`, a feature
 * with an iPhone clip (`phone`, #1081) shows that and its still instead.
 * Each layout's clips are hidden in the other, so they never load there.
 */
function Clip({
  clip: key,
  phone: phoneKey,
  alt,
  onTime,
}: {
  clip: LandingClipKey;
  phone?: LandingClipKey;
  alt: string;
  onTime?: (time: number | undefined) => void;
}) {
  const clip: LandingClip = LANDING_CLIPS[key];
  const phone: LandingClip | undefined = phoneKey
    ? LANDING_CLIPS[phoneKey]
    : undefined;
  return (
    <div className="relative">
      <Still still={clip.still} phone={phone?.still} alt={alt} />
      {LANDING_MODES.map((mode) => (
        <ClipVideo
          key={mode}
          clip={clip}
          mode={mode}
          onTime={onTime}
          className={`${THEME_CLASS[mode]} ${phone ? "max-sm:hidden" : ""}`}
        />
      ))}
      {phone &&
        LANDING_MODES.map((mode) => (
          <ClipVideo
            key={`phone-${mode}`}
            clip={phone}
            mode={mode}
            className={`${THEME_CLASS[mode]} sm:hidden`}
          />
        ))}
    </div>
  );
}

/** A key as a keycap, the way Keyboard first shows the board's keys. */
function Keycap({ children, lit }: { children: string; lit: boolean }) {
  return (
    <kbd
      className={`inline-flex h-7 min-w-7 items-center justify-center rounded-n-chip border border-b-2 px-1.5 font-n-text text-n-landing-caption transition-colors duration-(--n-duration-fast) ${
        lit
          ? "border-n-ink bg-n-ink text-n-canvas"
          : "border-n-hairline bg-n-surface text-n-ink"
      }`}
    >
      <Keys keys={children} />
    </kbd>
  );
}

/**
 * Keyboard first's keys, each lit while its clip presses it
 * (LANDING_CLIPS.keyboard), and none while the clip isn't playing.
 */
function KeyboardKeys({ lit }: { lit: string | undefined }) {
  return (
    <ul
      aria-label="Keys"
      className="mt-6 grid gap-3 text-n-landing-caption text-n-ink-muted"
    >
      {KEYBOARD_COMMANDS.map((command) => (
        <li
          key={command.id}
          data-command={command.id}
          data-lit={lit === command.id ? "" : undefined}
          className={`flex items-center gap-3 transition-colors duration-(--n-duration-fast) ${
            lit === command.id ? "text-n-ink" : ""
          }`}
        >
          <span className="flex gap-1">
            {command.keys[0].map((key) => (
              <Keycap key={key} lit={lit === command.id}>
                {key}
              </Keycap>
            ))}
          </span>
          {command.label}
        </li>
      ))}
    </ul>
  );
}

/** Which of Keyboard first's commands is lit, from its clip's playhead. */
function useLitCommand() {
  const [lit, setLit] = useState<string>();
  const onTime = useCallback((time: number | undefined) => {
    const keys = LANDING_CLIPS.keyboard.keys;
    const index = time === undefined ? undefined : litKeyAt(keys, time);
    setLit(index === undefined ? undefined : keys[index].command);
  }, []);
  return { lit, onTime };
}

export function LandingPage() {
  const keyboard = useLitCommand();
  return (
    <div className="min-h-dvh bg-n-canvas text-n-ink">
      <div className="mx-auto max-w-6xl pr-[max(1rem,env(safe-area-inset-right,0px))] pl-[max(1rem,env(safe-area-inset-left,0px))] sm:pr-[max(2rem,env(safe-area-inset-right,0px))] sm:pl-[max(2rem,env(safe-area-inset-left,0px))]">
        <header className="flex h-16 items-center justify-between border-b border-n-hairline">
          <span className="font-n-display text-n-landing-wordmark">Nylon</span>
          <SignInButton mode="modal">
            <Button variant="outline">Sign in</Button>
          </SignInButton>
        </header>

        <main>
          <section
            aria-labelledby="landing-headline"
            className="grid gap-8 pt-12 pb-14 sm:pt-20 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:items-end lg:gap-16"
          >
            <h1
              id="landing-headline"
              className="font-n-display text-n-landing-hero sm:text-n-landing-hero-medium lg:text-n-landing-hero-large"
            >
              {/* One horizon per line: the order todos move in. */}
              {LANDING_COPY.headline.split(/(?<=,) /).map((line, index) => (
                <Fragment key={line}>
                  {index > 0 && " "}
                  <span className="block">{line}</span>
                </Fragment>
              ))}
            </h1>
            <div className="space-y-6 lg:pb-3">
              <p className="text-n-landing-lede text-n-ink-muted text-pretty">
                <strong className="font-semibold text-n-ink">
                  {LANDING_COPY.lead}
                </strong>{" "}
                {LANDING_COPY.subhead}
              </p>
              <div className="flex flex-col gap-3 sm:flex-row">
                <SignUpButton mode="modal">
                  <Button variant="primary" size="lg" className="sm:w-auto">
                    Create account
                  </Button>
                </SignUpButton>
                <Button
                  render={<a href={APP_STORE_URL} />}
                  variant="outline"
                  size="lg"
                  className="sm:w-auto"
                >
                  Download on the App Store
                </Button>
              </div>
            </div>
          </section>

          {/* Phone width shows the iPhone alone, large enough to read; wider
              screens put it over the desktop board. */}
          <figure className="relative mb-10 pb-4 sm:mb-0 sm:pb-16">
            <div className={`hidden sm:block ${WIDE_FRAME}`}>
              <Clip clip="hero" alt={BOARD_ALT} />
            </div>
            <div
              className={`mx-auto w-[72%] max-w-72 bg-n-canvas sm:absolute sm:right-8 sm:bottom-6 sm:w-[30%] sm:max-w-64 ${PHONE_FRAME}`}
            >
              <Still still="phone" alt={PHONE_ALT} />
            </div>
          </figure>

          <section
            aria-labelledby="landing-horizons"
            className="border-t border-n-hairline py-14 sm:py-20"
          >
            <h2
              id="landing-horizons"
              className="font-n-display text-n-landing-section"
            >
              Time is the structure
            </h2>
            <ol className="mt-8 grid gap-8 sm:grid-cols-3 sm:gap-10">
              {horizons.map((horizon, index) => (
                <li key={horizon.title} className="border-t border-n-ink pt-4">
                  <p className="text-n-landing-caption text-n-ink-muted tabular-nums">
                    {String(index + 1).padStart(2, "0")}
                  </p>
                  <h3 className="mt-1 font-n-display text-n-landing-figure">
                    {horizon.title}
                  </h3>
                  <p className="mt-2 text-n-landing-body text-n-ink-muted">
                    {horizon.body}
                  </p>
                </li>
              ))}
            </ol>
            <figure className={`mt-10 sm:mt-14 ${WIDE_FRAME}`}>
              <Still still="columns" alt={COLUMNS_ALT} />
            </figure>
          </section>

          <section
            aria-labelledby="landing-features"
            className="border-t border-n-hairline py-14 sm:py-20"
          >
            <h2
              id="landing-features"
              className="font-n-display text-n-landing-section"
            >
              Small on purpose
            </h2>
            <ul className="mt-8">
              {FEATURES.map((feature, index) => (
                <li
                  key={feature.id}
                  aria-labelledby={`landing-feature-${feature.id}`}
                  data-feature={feature.id}
                  className="grid gap-6 border-t border-n-hairline py-10 sm:py-14 lg:grid-cols-12 lg:items-center lg:gap-16"
                >
                  <div className="lg:col-span-5">
                    <h3
                      id={`landing-feature-${feature.id}`}
                      className="font-n-display text-n-landing-card-title"
                    >
                      {feature.title}
                    </h3>
                    <p className="mt-2 text-n-landing-body text-n-ink-muted text-pretty">
                      {feature.body}
                    </p>
                    {feature.id === "keyboard" && (
                      <KeyboardKeys lit={keyboard.lit} />
                    )}
                  </div>
                  {/* Sides alternate on wide screens; on a phone the text is
                      always above its picture. */}
                  <figure
                    style={
                      {
                        "--n-still-max": `${LANDING_STILLS[LANDING_CLIPS[feature.clip].still].width}px`,
                      } as CSSProperties
                    }
                    className={`w-full max-w-(--n-still-max) lg:col-span-7 ${
                      index % 2 === 1 ? "lg:order-first" : ""
                    } ${
                      feature.phoneClip
                        ? `max-sm:mx-auto max-sm:max-w-72 max-sm:rounded-[14%/6.5%] ${WIDE_FRAME}`
                        : WIDE_FRAME
                    }`}
                  >
                    <Clip
                      clip={feature.clip}
                      phone={feature.phoneClip}
                      alt={feature.alt}
                      onTime={
                        feature.id === "keyboard" ? keyboard.onTime : undefined
                      }
                    />
                  </figure>
                </li>
              ))}
            </ul>
          </section>

          <section
            aria-labelledby="landing-platforms"
            className="border-t border-n-hairline py-14 sm:py-20"
          >
            <h2
              id="landing-platforms"
              className="font-n-display text-n-landing-section"
            >
              Everywhere you are
            </h2>
            <p className="mt-2 text-n-landing-body text-n-ink-muted">
              Synced as you type, and fine offline.
            </p>
            <div className="mt-8 grid gap-6">
              <figure className={WIDE_FRAME}>
                <Still still="board" alt={BOARD_ALT} />
              </figure>
              <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,5fr)] items-start gap-4 sm:gap-6">
                <figure className={PHONE_FRAME}>
                  <Still still="phone" alt={PHONE_ALT} />
                </figure>
                <div className="grid grid-cols-2 gap-4 sm:gap-6">
                  <figure className={WIDE_FRAME}>
                    <Still still="macToday" alt={MAC_TODAY_ALT} />
                  </figure>
                  <figure className={WIDE_FRAME}>
                    <Still still="macQuickAdd" alt={MAC_QUICK_ADD_ALT} />
                  </figure>
                </div>
              </div>
            </div>
            <ul className="mt-8 grid sm:grid-cols-2 sm:gap-x-10">
              {platforms.map((platform) => (
                <li
                  key={platform.title}
                  className="border-t border-n-hairline py-5"
                >
                  <h3 className="font-n-display text-n-landing-card-title">
                    {platform.title}
                  </h3>
                  <p className="mt-1 text-n-landing-body text-n-ink-muted">
                    {platform.body}
                  </p>
                </li>
              ))}
            </ul>
          </section>
        </main>

        <footer className="flex flex-wrap items-center justify-between gap-4 border-t border-n-hairline py-8 text-n-landing-caption text-n-ink-muted">
          <span className="font-n-display font-bold text-n-ink">Nylon</span>
          <nav aria-label="Footer" className="flex gap-5">
            <Link to="/docs" className={linkClass}>
              Guide
            </Link>
            <Link to="/docs/api" className={linkClass}>
              API
            </Link>
            <Link to="/privacy" className={linkClass}>
              Privacy
            </Link>
            <Link to="/terms" className={linkClass}>
              Terms
            </Link>
          </nav>
        </footer>
      </div>
    </div>
  );
}
