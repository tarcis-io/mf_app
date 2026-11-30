import { useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";

/** Fraction of the drawer's width a leftward drag must cross to dismiss it; a shorter drag snaps back open. */
const DRAG_CLOSE_FRACTION = 1 / 3;

/**
 * How far (px) the pointer must move horizontally before a press becomes a drag.
 * Below this it's a tap: no pointer capture, no offset tracked, so the `click`
 * reaches the link the user pressed. Capturing on the initial `pointerdown` (an
 * earlier version did) retargets the follow-up `click` to the drawer, so taps on
 * nav links never navigate on touch — this threshold is what prevents that.
 */
const DRAG_START_THRESHOLD_PX = 6;

/** Pointer handlers the drawer element binds to wire up drag-to-close. */
interface DrawerDragHandlers {
  onPointerDown: (event: ReactPointerEvent) => void;
  onPointerMove: (event: ReactPointerEvent) => void;
  onPointerUp: (event: ReactPointerEvent) => void;
  onPointerCancel: (event: ReactPointerEvent) => void;
}

interface DrawerDrag {
  /**
   * How far (px) the drawer is dragged left, or `null` when not dragging. While
   * non-null the drawer follows the finger with no transition; on release it
   * returns to `null` so the class-based transform animates the snap-back/close.
   */
  dragOffset: number | null;
  handlers: DrawerDragHandlers;
}

/**
 * Drag-to-close for the mobile navigation drawer: dismisses (via `onClose`) if a
 * leftward drag crosses `DRAG_CLOSE_FRACTION` of the drawer's width, else snaps
 * back.
 *
 * Uses pointer events (not touch) so it works with any input that gets the
 * slide-over — a finger on a phone and a mouse in a narrow window are the same
 * layout, and a mouse fires no touch events. Gated to the slide-over only: on
 * `lg`+ the drawer is a static column and must not be draggable.
 *
 * @param navRef   drawer element (its `offsetWidth` sets the threshold)
 * @param onClose  called when a drag passes the dismissal threshold
 */
export function useDrawerDragToClose(
  navRef: RefObject<HTMLElement | null>,
  onClose: () => void,
): DrawerDrag {
  const [dragOffset, setDragOffset] = useState<number | null>(null);
  // Where the press started, or `null` when none is being tracked.
  const pressStartXRef = useRef<number | null>(null);
  // Whether the press has crossed the threshold into a real drag. Until then we
  // take no pointer capture, so a tap's `click` still reaches the link.
  const draggingRef = useRef(false);

  const onPointerDown = useCallback((event: ReactPointerEvent) => {
    // Primary pointer/button only, and only while the drawer is a slide-over
    // (below `lg`). `matchMedia` is guarded for DOMs that lack it (older tests).
    if (!event.isPrimary || event.button !== 0) return;
    const isDesktop =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(min-width: 1024px)").matches;
    if (isDesktop) return;

    // Record the start only — do NOT capture the pointer or start the drag yet.
    // Capturing here retargets the follow-up `click` to the drawer, so a tap on
    // a nav link wouldn't navigate. Capture begins in `onPointerMove`, once the
    // pointer moves past the threshold.
    pressStartXRef.current = event.clientX;
    draggingRef.current = false;
  }, []);

  const onPointerMove = useCallback((event: ReactPointerEvent) => {
    if (pressStartXRef.current === null) return;
    const rawDelta = event.clientX - pressStartXRef.current;

    // Still a tap until the pointer passes the threshold; then promote to a drag
    // and take pointer capture (so move/up keep coming if the finger leaves the
    // drawer).
    if (!draggingRef.current) {
      if (Math.abs(rawDelta) < DRAG_START_THRESHOLD_PX) return;
      draggingRef.current = true;
      event.currentTarget.setPointerCapture?.(event.pointerId);
    }

    // Clamp to ≤ 0: draggable left (toward closed), not right past open.
    setDragOffset(Math.min(0, rawDelta));
  }, []);

  const onPointerEnd = useCallback(() => {
    // A tap (never became a drag) leaves everything untouched so the click
    // proceeds to the link.
    const wasDragging = draggingRef.current;
    const delta = dragOffset ?? 0;
    pressStartXRef.current = null;
    draggingRef.current = false;
    if (!wasDragging) return;

    const width = navRef.current?.offsetWidth ?? 0;
    // Hand back to the class-based transform, which animates the result.
    setDragOffset(null);
    if (width > 0 && delta <= -width * DRAG_CLOSE_FRACTION) {
      onClose();
    }
  }, [dragOffset, navRef, onClose]);

  return {
    dragOffset,
    handlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp: onPointerEnd,
      onPointerCancel: onPointerEnd,
    },
  };
}

/** Focusable elements inside the drawer (links/buttons); `:not([disabled])` drops the unfocusable ones. */
const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Behavior that applies only while the mobile drawer is open: close on Escape,
 * move focus in, trap Tab within it, lock background scroll, and restore focus
 * to the trigger (menu button) on close. None runs when `open` is false — on
 * desktop the drawer is a static column, so the shell keeps `open` false there.
 *
 * Moving focus in on open and restoring it on close is what makes the drawer
 * keyboard/screen-reader usable: opening drops the user into the nav, closing
 * puts them back on the trigger rather than the top of the document. The Tab
 * trap is what `aria-modal="true"` promises — it wraps at both ends so focus
 * can't escape to the inert, scroll-locked page behind it.
 *
 * @param navRef   drawer element (receives focus on open)
 * @param onClose  called when Escape is pressed
 */
export function useDrawerDismissAndLock(
  open: boolean,
  navRef: RefObject<HTMLElement | null>,
  onClose: () => void,
): void {
  useEffect(() => {
    if (!open) return;

    // Remember the element focused before open (the "Open menu" button) to
    // restore it on close.
    const previouslyFocused =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;

    navRef.current?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
        return;
      }

      if (event.key !== "Tab") return;
      const drawer = navRef.current;
      if (!drawer) return;

      // Resolve focusables at keydown time (not on open) so the trap stays
      // correct if the drawer's contents change while open.
      const focusables = Array.from(
        drawer.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
      );
      if (focusables.length === 0) {
        // Nothing focusable inside: keep focus on the drawer rather than let Tab
        // move it to the page behind.
        event.preventDefault();
        drawer.focus();
        return;
      }

      const first = focusables[0]!;
      const last = focusables[focusables.length - 1]!;
      const active = document.activeElement;

      // Wrap at the boundaries. Treat focus on the drawer container (`tabIndex=-1`,
      // focused on open) as "before the first" so the first Tab lands on the
      // first item and Shift+Tab on the last.
      if (event.shiftKey) {
        if (active === first || active === drawer) {
          event.preventDefault();
          last.focus();
        }
      } else if (active === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);

    const { overflow } = document.body.style;
    document.body.style.overflow = "hidden";

    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = overflow;
      // Restore focus to the trigger, but only if it's still in the document
      // (the user may have tabbed away or it was unmounted).
      if (previouslyFocused?.isConnected) {
        previouslyFocused.focus();
      }
    };
  }, [open, navRef, onClose]);
}

/**
 * Safety cap (ms) for waiting on the drawer's slide-out `transitionend` before
 * navigating anyway — above the 200ms close transition, so a missed or
 * interrupted `transitionend` (an edge case in some engines) can't strand the nav.
 */
const CLOSE_NAV_FALLBACK_MS = 250;

/** Whether the user prefers reduced motion (so we skip the close delay). */
function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/** Whether the drawer is a static desktop column (lg+), where there's no close animation. */
function isDesktopViewport(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(min-width: 1024px)").matches
  );
}

/**
 * Navigate from a drawer link so the slide-out animation plays *first*, then the
 * route changes — cleaner than swapping the page out from under an open drawer.
 * Returns `navigateWithClose(href)` for a link's `onClick` (after `preventDefault()`).
 *
 * Only the mobile slide-over defers; on `lg`+ (static column) or under reduced
 * motion there's no transition, so both navigate immediately. Otherwise it closes
 * and waits for the drawer's `transform` `transitionend` before pushing, with
 * {@link CLOSE_NAV_FALLBACK_MS} as a backstop. Navigation happens exactly once.
 *
 * @param navRef   drawer element (whose transition we await)
 * @param onClose  closes the drawer (flips the shell's `mobileOpen` to false)
 */
export function useDrawerCloseThenNavigate(
  navRef: RefObject<HTMLElement | null>,
  onClose: () => void,
): (href: string) => void {
  const router = useRouter();

  return useCallback(
    (href: string) => {
      const drawer = navRef.current;

      // No animation to wait for → go now (desktop static column, reduced
      // motion, or the drawer element missing).
      if (!drawer || isDesktopViewport() || prefersReducedMotion()) {
        onClose();
        router.push(href);
        return;
      }

      // Start the close, then navigate once — whichever of the real
      // `transitionend` or the fallback timer fires first.
      let navigated = false;
      const go = () => {
        if (navigated) return;
        navigated = true;
        drawer.removeEventListener("transitionend", onTransitionEnd);
        clearTimeout(timer);
        router.push(href);
      };
      // Only the drawer's own transform transition counts — not one bubbled
      // from a child, nor other properties.
      const onTransitionEnd = (event: TransitionEvent) => {
        if (event.target === drawer && event.propertyName === "transform") go();
      };

      drawer.addEventListener("transitionend", onTransitionEnd);
      const timer = setTimeout(go, CLOSE_NAV_FALLBACK_MS);
      onClose();
    },
    [navRef, onClose, router],
  );
}
