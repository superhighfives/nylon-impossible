import { createFileRoute } from "@tanstack/react-router";
import { LegalPage, LegalSection } from "@/components/LegalPage";

export const Route = createFileRoute("/privacy")({
  component: PrivacyPage,
  head: () => ({ meta: [{ title: "Privacy policy — Nylon Impossible" }] }),
});

const CONTACT_EMAIL = "hi@charliegleason.com";
const USER_DATA_POLICY =
  "https://developers.google.com/terms/api-services-user-data-policy";
const LINK = "rounded-sm text-n-ink underline hover:no-underline n-focus";

function PrivacyPage() {
  return (
    <LegalPage title="Privacy policy" lastUpdated="December 4, 2026">
      <p>
        This is the privacy policy for Nylon Impossible ("the app"). It explains
        what information the app collects, why, and what happens to it. The
        short version: the app only collects what it needs to work, doesn't sell
        your data, and lets you delete everything whenever you want.
      </p>

      <LegalSection heading="Information the app collects">
        <ul className="list-disc pl-5 space-y-1">
          <li>
            <strong>Account details.</strong> When you sign up, authentication
            is handled by Clerk. This includes your email address and, if you
            sign in with a provider like Google, your basic profile information.
          </li>
          <li>
            <strong>Your todos.</strong> The todos you create in the app, with
            their notes and when they're due, and your lists.
          </li>
        </ul>
      </LegalSection>

      <LegalSection heading="How the app uses your information">
        <p>
          Your information is used to run the app: to sign you in, store and
          sync your todos across your devices. That's it. Your data isn't sold,
          and it isn't used for advertising.
        </p>
      </LegalSection>

      <LegalSection heading="Services the app relies on">
        <p>
          The app uses a few third-party services to function. Your data may
          pass through them for the purposes described above:
        </p>
        <ul className="list-disc pl-5 space-y-1">
          <li>
            <strong>Clerk</strong> — accounts and sign-in.
          </li>
          <li>
            <strong>Cloudflare</strong> — hosting and database.
          </li>
          <li>
            <strong>Google</strong> — only if you use the Gmail add-on.
          </li>
          <li>
            <strong>Sentry</strong> — error monitoring so bugs can be fixed.
          </li>
        </ul>
      </LegalSection>

      <LegalSection heading="Gmail add-on">
        <p>
          The Gmail add-on is optional. When you open an email with it, it reads
          that email's subject, sender and date from Google. It never reads the
          body of an email or any other email. When you connect it, the app
          stores your Google account's ID and email address, to know which Nylon
          account it belongs to. When you add an email as a todo, its subject
          becomes the todo's title and a link to the email is saved with it.
          Nothing else from Gmail is stored.
        </p>
        <p>
          {/* copy-lint-ignore: names the Settings screen and its Disconnect Gmail button */}
          To remove this data, choose Disconnect Gmail in Settings, or delete
          your Nylon account. Disconnecting removes the link to your Google
          account; todos you added from Gmail stay until you delete them.
        </p>
        {/* Google's verification looks for this sentence and these names as
            Google writes them, so the case check skips them. */}
        <p>
          {/* copy-lint-ignore: Google's wording */}
          The app's use and transfer of information received from Google APIs
          adheres to the{" "}
          <a href={USER_DATA_POLICY} className={LINK}>
            {/* copy-lint-ignore: the policy's title */}
            Google API Services User Data Policy
          </a>
          {/* copy-lint-ignore: Google's term */}, including the Limited Use
          requirements.
        </p>
      </LegalSection>

      <LegalSection heading="Keeping and deleting your data">
        <p>
          Your data is kept for as long as your account exists. You can
          permanently delete your account and all of its data at any time from
          the settings menu. Once deleted, it can't be recovered.
        </p>
      </LegalSection>

      <LegalSection heading="Children">
        <p>
          The app isn't intended for children under 13, and doesn't knowingly
          collect information from them.
        </p>
      </LegalSection>

      <LegalSection heading="Changes to this policy">
        <p>
          This policy may be updated from time to time. When it changes, the
          "last updated" date at the top will change too.
        </p>
      </LegalSection>

      <LegalSection heading="Contact">
        <p>
          Questions about privacy? Email{" "}
          <a href={`mailto:${CONTACT_EMAIL}`} className={LINK}>
            {CONTACT_EMAIL}
          </a>
          .
        </p>
      </LegalSection>
    </LegalPage>
  );
}
