import Image from "next/image";
import { unstable_rethrow } from "next/navigation";
import { Suspense, type ReactNode } from "react";

import Card from "@/components/card";
import InfoRow from "@/components/info-row";
import LoggedInTemplate from "@/components/templates/logged-in-template";
import {
  APP_NAME,
  APP_URL,
  APP_VERSION,
  DEVELOPER_EMAIL,
  REPOSITORY_URLS,
} from "@/lib/app-info";
import { getServiceInfo, type ServiceInfo } from "@/lib/mf-service";

export default function About() {
  return (
    <LoggedInTemplate title="About">
      {/* Three stacked cards: the app itself, then the two backend components
          (mf_service and the mf_engine it wraps), each with version + repo. */}
      <div className="flex flex-col gap-6">
        {/* The app's own identity + links. Version is from package.json via
            app-info — no runtime fetch. */}
        <Card id="about-application" title="Application" icon={<LogoIcon />}>
          <dl className="flex flex-col gap-3 text-sm">
            <InfoRow label="Name">
              <span className="font-medium text-foreground/80">{APP_NAME}</span>
            </InfoRow>
            <InfoRow label="Version">
              <Version value={APP_VERSION} />
            </InfoRow>
            <InfoRow label="Developed by">
              <a
                href={`mailto:${DEVELOPER_EMAIL}`}
                className="font-medium text-foreground/80 underline-offset-4 outline-none transition-colors hover:text-primary hover:underline focus-visible:ring-2 focus-visible:ring-primary"
              >
                {DEVELOPER_EMAIL}
              </a>
            </InfoRow>
            <InfoRow label="Website">
              <ExternalLink href={APP_URL}>
                {APP_URL.replace(/^https?:\/\//, "")}
              </ExternalLink>
            </InfoRow>
            <InfoRow label="Repository">
              <RepoLink url={REPOSITORY_URLS.mf_app} />
            </InfoRow>
          </dl>
        </Card>

        {/* The two backend components. Both versions come from one mf_service
            /version fetch (per-request, uncached), so they stream in behind a
            single Suspense boundary to keep the page prerenderable under PPR. */}
        <Suspense fallback={<ServiceCardsFallback />}>
          <ServiceCards />
        </Suspense>
      </div>
    </LoggedInTemplate>
  );
}

/**
 * The mf_service and mf_engine cards, fed by one `GET /version` call (server-side,
 * so `MF_SERVICE_URL` stays off the browser). On failure both versions show
 * "unavailable" rather than throwing, so a backend hiccup degrades just these two
 * cards. Exported for direct unit testing (see the note on `UserLabelSlot`).
 */
export async function ServiceCards() {
  // Only the fetch is in the try/catch; JSX is built afterwards. A try/catch
  // can't catch a child's render-time errors (react-hooks/error-boundaries), and
  // the fetch is the only thing that throws. On failure `info` stays null → both
  // cards show "unavailable".
  let info: ServiceInfo | null = null;
  try {
    info = await getServiceInfo();
  } catch (error) {
    // Re-throw Next's control-flow errors first: under PPR a still-in-flight
    // `fetch()` is rejected with an internal signal when the prerender completes
    // (`HANGING_PROMISE_REJECTION`), and this try/catch would otherwise swallow
    // it (mislabelling + an unhandled rejection logged in prod). A real failure
    // falls through to the null-`info` fallback below.
    unstable_rethrow(error);
    // Log server-side for diagnosability; null `info` drives the fallback below.
    console.error("About: failed to load mf_service version", error);
  }

  const serviceVersion = info ? <Version value={info.version} /> : <Unavailable />;
  const engineVersion = info ? (
    <Version value={info.engine_version} />
  ) : (
    <Unavailable />
  );

  return (
    <>
      <ComponentCard
        id="about-mf-service"
        title="Service"
        name="mf_service"
        version={serviceVersion}
        repoUrl={REPOSITORY_URLS.mf_service}
      />
      <ComponentCard
        id="about-mf-engine"
        title="Engine"
        name="mf_engine"
        version={engineVersion}
        repoUrl={REPOSITORY_URLS.mf_engine}
      />
    </>
  );
}

/** Placeholder: both component cards with a skeleton where the version will go. */
function ServiceCardsFallback() {
  const skeleton = (
    <span
      className="inline-block h-4 w-10 animate-pulse rounded-full bg-foreground/[.06] align-middle"
      aria-hidden="true"
    />
  );
  return (
    <>
      <ComponentCard
        id="about-mf-service"
        title="Service"
        name="mf_service"
        version={skeleton}
        repoUrl={REPOSITORY_URLS.mf_service}
      />
      <ComponentCard
        id="about-mf-engine"
        title="Engine"
        name="mf_engine"
        version={skeleton}
        repoUrl={REPOSITORY_URLS.mf_engine}
      />
    </>
  );
}

/** A backend component card (mf_service / mf_engine): name, version, and repository as rows. */
function ComponentCard({
  id,
  title,
  name,
  version,
  repoUrl,
}: {
  id: string;
  title: string;
  name: string;
  version: ReactNode;
  repoUrl: string;
}) {
  return (
    <Card id={id} title={title} icon={<ServerIcon />}>
      <dl className="flex flex-col gap-3 text-sm">
        <InfoRow label="Name">
          <span className="font-medium text-foreground/80">{name}</span>
        </InfoRow>
        <InfoRow label="Version">{version}</InfoRow>
        <InfoRow label="Repository">
          <RepoLink url={repoUrl} />
        </InfoRow>
      </dl>
    </Card>
  );
}

/** An external link, opening in a new tab with the app's standard link styling. */
function ExternalLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="font-medium text-foreground/80 underline-offset-4 outline-none transition-colors hover:text-primary hover:underline focus-visible:ring-2 focus-visible:ring-primary"
    >
      {children}
    </a>
  );
}

/** A repository link showing the "owner/repo" slug, derived from the GitHub URL. */
function RepoLink({ url }: { url: string }) {
  return <ExternalLink href={url}>{url.replace(/^https?:\/\/github\.com\//, "")}</ExternalLink>;
}

/** A version value, e.g. `v0.1.0`. */
function Version({ value }: { value: string }) {
  return (
    <span className="font-medium tabular-nums text-foreground/80">
      v{value}
    </span>
  );
}

/** Shown for a version that couldn't be fetched. */
function Unavailable() {
  return <span className="text-foreground/40">unavailable</span>;
}

/** The app's brand mark as the Application card's title icon. Decorative (the title names the card). */
function LogoIcon() {
  return (
    <Image
      src="/logo.svg"
      alt=""
      aria-hidden="true"
      width={16}
      height={16}
      className="h-4 w-4 rounded-[3px]"
    />
  );
}

/** Stacked-servers glyph for the backend component cards. Decorative; inherits `text-primary`. */
function ServerIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className="h-4 w-4"
    >
      <rect x="3" y="4" width="18" height="7" rx="1.5" />
      <rect x="3" y="13" width="18" height="7" rx="1.5" />
      <path d="M7 7.5h.01" />
      <path d="M7 16.5h.01" />
    </svg>
  );
}
