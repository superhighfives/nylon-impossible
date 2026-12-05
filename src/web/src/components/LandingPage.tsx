import { SignInButton, SignUpButton } from "@clerk/tanstack-react-start";
import { Link } from "@tanstack/react-router";
import { Fragment } from "react";
import { Button } from "./ui";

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

const features = [
  {
    title: "Done means gone",
    body: "Tick a todo and it leaves straight away, with Undo if you need it.",
  },
  {
    title: "Add in one motion",
    body: "Type “Call Sam tomorrow” and it's due tomorrow. Paste a link and it titles itself.",
  },
  {
    title: "Lists that stay put",
    body: "Groceries, a project, a trip. Your own lists never age.",
  },
  {
    title: "Keyboard first",
    body: "On a wide screen or in the menu bar, everything you can click has a key.",
  },
];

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
  {
    title: "Gmail",
    body: "Turn an email into a todo without leaving your inbox.",
  },
];

const linkClass =
  "rounded-sm transition-colors duration-(--n-duration-fast) active:text-n-ink pointer-fine:hover:text-n-ink n-focus";

/** One product shot in each theme; the app's class-based dark mode picks. */
function Shot({
  name,
  alt,
  width,
  height,
  className,
  priority = false,
}: {
  name: string;
  alt: string;
  width: number;
  height: number;
  className: string;
  priority?: boolean;
}) {
  const common = {
    width,
    height,
    decoding: "async" as const,
    loading: priority ? ("eager" as const) : ("lazy" as const),
  };
  return (
    <>
      <img
        {...common}
        src={`/images/landing/${name}-light.webp`}
        alt={alt}
        className={`${className} dark:hidden`}
      />
      <img
        {...common}
        src={`/images/landing/${name}-dark.webp`}
        alt={alt}
        className={`${className} hidden dark:block`}
      />
    </>
  );
}

export function LandingPage() {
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
            <div className="hidden overflow-clip rounded-n-field border border-n-hairline sm:block">
              <Shot
                name="board"
                alt="Nylon on the web: today, this week and someday side by side, with a sidebar of lists."
                width={1600}
                height={1000}
                className="block h-auto w-full"
                priority
              />
            </div>
            <div className="mx-auto w-[72%] max-w-72 overflow-clip rounded-[14%/6.5%] border border-n-hairline bg-n-canvas sm:absolute sm:right-8 sm:bottom-6 sm:w-[30%] sm:max-w-64">
              <Shot
                name="phone"
                alt="Nylon on iPhone, showing today."
                width={660}
                height={1434}
                className="block h-auto w-full"
              />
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
            <ul className="mt-8 grid sm:grid-cols-2 sm:gap-x-10 lg:grid-cols-3">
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
            <ul className="mt-8 grid sm:grid-cols-2 sm:gap-x-10">
              {features.map((feature) => (
                <li
                  key={feature.title}
                  className="border-t border-n-hairline py-5"
                >
                  <h3 className="font-medium">{feature.title}</h3>
                  <p className="mt-1 text-n-landing-body text-n-ink-muted">
                    {feature.body}
                  </p>
                </li>
              ))}
            </ul>
          </section>
        </main>

        <footer className="flex flex-wrap items-center justify-between gap-4 border-t border-n-hairline py-8 text-n-landing-caption text-n-ink-muted">
          <span className="font-n-display font-bold text-n-ink">Nylon</span>
          <nav aria-label="Footer" className="flex gap-5">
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
