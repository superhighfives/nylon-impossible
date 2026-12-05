import { createFileRoute, Link } from "@tanstack/react-router";
import { LegalPage } from "@/components/LegalPage";

// The support URL for the Gmail add-on's Workspace Marketplace listing and
// Google's OAuth consent screen (#924). Signed out, like privacy and terms.
export const Route = createFileRoute("/support")({
  component: SupportPage,
  head: () => ({ meta: [{ title: "Support — Nylon Impossible" }] }),
});

const CONTACT_EMAIL = "hi@charliegleason.com";
const LINK = "rounded-sm text-n-ink underline hover:no-underline n-focus";

function SupportPage() {
  return (
    <LegalPage title="Support">
      <p>
        Need help with Nylon, on the web, iPhone, Mac or in Gmail? Email{" "}
        <a href={`mailto:${CONTACT_EMAIL}`} className={LINK}>
          {CONTACT_EMAIL}
        </a>{" "}
        and you'll get a reply. How the app handles your data is in the{" "}
        <Link to="/privacy" className={LINK}>
          privacy policy
        </Link>
        , and the rules for using it are in the{" "}
        <Link to="/terms" className={LINK}>
          terms of service
        </Link>
        .
      </p>
    </LegalPage>
  );
}
