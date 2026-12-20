import { createFileRoute } from "@tanstack/react-router";
import { GuideDocsPage } from "@/components/GuideDocsPage";

export const Route = createFileRoute("/docs/")({
  component: GuideDocsPage,
  head: () => ({ meta: [{ title: "Guide — Nylon Impossible" }] }),
});
