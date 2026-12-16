"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useRef, useState, type ReactNode } from "react";

import { signOutAction } from "@/app/actions";
import BatchesIconSvg from "@/components/batches-icon";
import {
  useDrawerCloseThenNavigate,
  useDrawerDismissAndLock,
  useDrawerDragToClose,
} from "@/components/templates/app-shell.hooks";

/** A single navigation entry driving a `<Link>`; active state is derived from the pathname. */
interface NavItem {
  href: string;
  label: string;
  icon: ReactNode;
}

const HomeIcon = (
  <svg
    aria-hidden="true"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={2}
    strokeLinecap="round"
    strokeLinejoin="round"
    className="h-5 w-5 shrink-0"
  >
    <path d="M3 10.5 12 3l9 7.5" />
    <path d="M5 9.5V21h14V9.5" />
  </svg>
);

const SignOutIcon = (
  <svg
    aria-hidden="true"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={2}
    strokeLinecap="round"
    strokeLinejoin="round"
    className="h-5 w-5 shrink-0"
  >
    <path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3" />
    <path d="M10 17l-5-5 5-5" />
    <path d="M5 12h12" />
  </svg>
);

const MenuIcon = (
  <svg
    aria-hidden="true"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={2}
    strokeLinecap="round"
    strokeLinejoin="round"
    className="h-6 w-6"
  >
    <path d="M4 6h16M4 12h16M4 18h16" />
  </svg>
);

// Shared with the home Batches card; the drawer uses the default `h-5 w-5`.
const BatchesIcon = <BatchesIconSvg />;

const SettingsIcon = (
  <svg
    aria-hidden="true"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={2}
    strokeLinecap="round"
    strokeLinejoin="round"
    className="h-5 w-5 shrink-0"
  >
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
  </svg>
);

const AboutIcon = (
  <svg
    aria-hidden="true"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={2}
    strokeLinecap="round"
    strokeLinejoin="round"
    className="h-5 w-5 shrink-0"
  >
    <circle cx="12" cy="12" r="9" />
    <path d="M12 16v-4" />
    <path d="M12 8h.01" />
  </svg>
);

/** Primary destinations — the core product surface, at the top of the drawer. */
const PRIMARY_NAV_ITEMS: NavItem[] = [
  { href: "/", label: "Home", icon: HomeIcon },
  { href: "/batches", label: "Batches", icon: BatchesIcon },
];

/** Secondary/"meta" destinations — below the primary links, above sign-out. Same rendering, different grouping. */
const SECONDARY_NAV_ITEMS: NavItem[] = [
  { href: "/settings", label: "Settings", icon: SettingsIcon },
  { href: "/about", label: "About", icon: AboutIcon },
];

interface AppShellProps {
  /**
   * The page title in the header `<h1>`. Any node, so a page can stream a
   * session-dependent title behind its own Suspense boundary (e.g. the home
   * page's "Hello, {name}" greeting).
   */
  title: ReactNode;
  /**
   * Session-dependent header content (the user's label), rendered on the server
   * and passed in so this Client Component never reads the session itself.
   * Optional.
   */
  userLabel?: ReactNode;
  /** The page's own content, in the scrollable main region. */
  children: ReactNode;
}

/**
 * The interactive application shell for logged-in pages: a fixed top bar, a
 * scrollable main region, and a responsive nav drawer (static column on large
 * screens, slide-over on mobile).
 *
 * The one Client Component in the logged-in chrome — it owns the only
 * browser-side state (mobile drawer open, main-region scrolled). The server
 * shell (`LoggedInTemplate`) passes session-derived bits in as props, so
 * interactivity here doesn't pull the session read or page content onto the client.
 */
export default function AppShell({ title, userLabel, children }: AppShellProps) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const navRef = useRef<HTMLElement>(null);

  const closeDrawer = useCallback(() => setMobileOpen(false), []);
  // Navigate so the drawer animates closed before the route changes (mobile
  // only; desktop/reduced-motion go immediately). See the hook.
  const navigateWithClose = useDrawerCloseThenNavigate(navRef, closeDrawer);

  // Drawer link click handler, shared by the nav items and brand link: intercept
  // a plain activation to defer navigation until the drawer has animated closed,
  // but leave new-tab intents (modifier held / non-left click) to the browser.
  const onNavLinkClick = useCallback(
    (href: string, event: React.MouseEvent<HTMLAnchorElement>) => {
      if (
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey ||
        event.button !== 0
      ) {
        return;
      }
      event.preventDefault();
      navigateWithClose(href);
    },
    [navigateWithClose],
  );

  // Render one nav entry (shared by both lists, so the active-link rule lives in
  // one place). A link is active on its own route and any nested route beneath
  // it (`/batches` stays active on `/batches/123`). Root (`/`) is special-cased
  // to an exact match, else a prefix test would mark Home active everywhere.
  const renderNavItem = (item: NavItem) => {
    const active =
      item.href === "/"
        ? pathname === "/"
        : pathname === item.href || pathname.startsWith(`${item.href}/`);
    return (
      <li key={item.href}>
        <Link
          href={item.href}
          onClick={(event) => onNavLinkClick(item.href, event)}
          aria-current={active ? "page" : undefined}
          className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary motion-reduce:transition-none ${
            active
              ? "bg-primary text-background"
              : "text-sidebar-foreground/80 hover:bg-sidebar-hover hover:text-sidebar-foreground"
          }`}
        >
          {item.icon}
          {item.label}
        </Link>
      </li>
    );
  };

  // Drag-to-close (slide-over only) and open-drawer behaviors (Escape, focus,
  // scroll lock) live in dedicated hooks; the shell just wires them up.
  const { dragOffset, handlers: dragHandlers } = useDrawerDragToClose(
    navRef,
    closeDrawer,
  );
  useDrawerDismissAndLock(mobileOpen, navRef, closeDrawer);

  // Raise a shadow under the fixed header once the main region scrolls. `main`
  // is the scroll container (not the window), so the signal is its `scrollTop`.
  const handleMainScroll = useCallback(
    (event: React.UIEvent<HTMLElement>) => {
      setScrolled(event.currentTarget.scrollTop > 0);
    },
    [],
  );

  return (
    <div className="flex h-dvh overflow-hidden bg-background">
      {/* Backdrop: mobile only, while open; click closes. Hidden from assistive
          tech (the drawer is the dialog). Fixed dark scrim, not
          `--foreground`-tinted — in dark mode foreground is near-white, so a
          foreground wash would lighten the page instead of dimming it. */}
      {mobileOpen ? (
        <div
          data-testid="drawer-backdrop"
          className="fixed inset-0 z-40 bg-black/50 lg:hidden motion-reduce:transition-none"
          aria-hidden="true"
          onClick={closeDrawer}
        />
      ) : null}

      {/* Navigation drawer: static column on lg+, drag-to-dismiss slide-over below. */}
      <nav
        ref={navRef}
        tabIndex={-1}
        aria-label="Primary"
        // On mobile the drawer is a modal slide-over, so announce it as a dialog;
        // on lg+ it's a static column, so keep the plain `nav` landmark (no role).
        role={mobileOpen ? "dialog" : undefined}
        aria-modal={mobileOpen ? true : undefined}
        {...dragHandlers}
        // While dragging, follow the finger with no transition. Both `transform`
        // and `translate` are set inline so this wins over the Tailwind translate
        // utility whichever property it compiles to; on release the inline style
        // is cleared and the class-based transform animates the result.
        style={
          dragOffset !== null
            ? {
                transform: `translateX(${dragOffset}px)`,
                translate: "none",
                transition: "none",
              }
            : undefined
        }
        className={`fixed inset-y-0 left-0 z-50 flex w-64 touch-pan-y flex-col bg-sidebar text-sidebar-foreground outline-none transition-transform duration-200 ease-out motion-reduce:transition-none lg:static lg:z-auto lg:translate-x-0 ${
          mobileOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="flex h-16 items-center gap-2.5 border-b border-sidebar-border px-5">
          <Link
            href="/"
            onClick={(event) => onNavLinkClick("/", event)}
            className="flex items-center gap-2.5 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <Image
              src="/logo.svg"
              alt=""
              width={32}
              height={32}
              className="shrink-0"
            />
            <span className="text-base font-semibold tracking-tight">
              MassFlow <span className="text-sidebar-muted">AI</span>
            </span>
          </Link>
        </div>

        {/* Primary destinations. `flex-1` pushes the secondary group toward the
            bottom (but above the sign-out block). */}
        <ul className="flex flex-1 flex-col gap-1 px-3 py-2">
          {PRIMARY_NAV_ITEMS.map(renderNavItem)}
        </ul>

        <hr className="border-t border-sidebar-border" />

        {/* Secondary destinations (Settings, About). */}
        <ul className="flex flex-col gap-1 px-3 py-2">
          {SECONDARY_NAV_ITEMS.map(renderNavItem)}
        </ul>

        {/* Sign out, pinned to the bottom — an action, not a destination. A
            Server Action form, so it works without client JS. */}
        <div className="border-t border-sidebar-border p-3">
          <form action={signOutAction}>
            <button
              type="submit"
              className="flex w-full cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium text-sidebar-foreground/80 outline-none transition-colors hover:bg-sidebar-hover hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-primary motion-reduce:transition-none"
            >
              {SignOutIcon}
              Sign out
            </button>
          </form>
        </div>
      </nav>

      {/* Right column: fixed header + scrollable main. */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header
          // `data-elevated` mirrors the scrolled state as a stable test/style
          // hook, so tests needn't assert on the renameable `shadow-sm` class.
          data-elevated={scrolled || undefined}
          className={`flex h-16 shrink-0 items-center gap-3 border-b border-foreground/[.08] bg-background px-4 transition-shadow sm:px-6 motion-reduce:transition-none ${
            scrolled ? "shadow-sm" : ""
          }`}
        >
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            aria-label="Open menu"
            aria-expanded={mobileOpen}
            className="-ml-1 cursor-pointer rounded-md p-1 text-foreground outline-none hover:bg-foreground/[.04] focus-visible:ring-2 focus-visible:ring-primary lg:hidden"
          >
            {MenuIcon}
          </button>
          <h1 className="min-w-0 flex-1 truncate text-lg font-semibold tracking-tight text-foreground">
            {title}
          </h1>
          {userLabel ? (
            <div className="shrink-0 text-sm text-foreground/60">
              {userLabel}
            </div>
          ) : null}
        </header>

        <main
          onScroll={handleMainScroll}
          className="flex-1 overflow-y-auto px-4 py-8 sm:px-6 lg:px-8"
        >
          <div className="text-lg leading-8 text-foreground/70">{children}</div>
        </main>
      </div>
    </div>
  );
}
