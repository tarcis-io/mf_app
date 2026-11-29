import { useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";

/**
 * Fraction of the drawer's width a leftward drag must cross to dismiss it on
 * release; a shorter drag snaps back open. Keeps an accidental nudge from
 * closing the menu while still feeling responsive to a deliberate swipe.
 */
const DRAG_CLOSE_FRACTION = 1 / 3;

/**
 * How far (px) the pointer must move horizontally before a press is treated as a
 * drag. Below this, the press is a tap: no pointer capture is taken and no
 * offset is tracked, so the `click` reaches the link/button the user pressed.
 * Capturing on the initial `pointerdown` (as an earlier version did) retargeted
 * the follow-up `click` to the drawer itself, so taps on nav links never
 * navigated on touch devices — this threshold is what prevents that.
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
   * How far (px) the drawer is currently dragged left, or `null` when not being
   * dragged. While non-null the drawer should follow the finger with no
   * transition; on release it returns to `null` so the class-based transform
   * animates the snap-back or the close.
   */
  dragOffset: number | null;
  handlers: DrawerDragHandlers;
}

/**
 * Drag-to-close for the mobile navigation drawer. The drawer tracks a leftward
 * drag and dismisses (via `onClose`) if the pointer crosses
 * `DRAG_CLOSE_FRACTION` of its width; a shorter drag snaps back.
 *
 * Pointer events (not touch) so this works with any input that gets the
 * slide-over: a finger on a phone *and* a mouse in a narrow window — those are
 * the same layout, and a mouse fires no touch events. It's gated to the
 * slide-over state only: on `lg`+ the drawer is a static column and must not be
 * draggable. A press with no movement never crosses the threshold, so clicks on
 * the links/sign-out still fire.
 *
 * @param navRef   ref to the drawer element (its `offsetWidth` sets the threshold)
 * @param onClose  called when a drag passes the dismissal threshold
 */
export function useDrawerDragToClose(
  navRef: RefObject<HTMLElement | null>,
  onClose: () => void,
): DrawerDrag {
  const [dragOffset, setDragOffset] = useState<number | null>(null);
  // Where the press started, or `null` when no press is being tracked.
  const pressStartXRef = useRef<number | null>(null);
  // Whether the press has crossed the threshold and become a real drag. Until
  // then we take no pointer capture, so a tap's `click` still reaches the link.
  const draggingRef = useRef(false);

  const onPointerDown = useCallback((event: ReactPointerEvent) => {
    // Primary button / primary pointer only, and only while the drawer is a
    // slide-over (below Tailwind's `lg`). `matchMedia` is guarded for
    // environments (e.g. older test DOMs) that don't implement it.
    if (!event.isPrimary || event.button !== 0) return;
    const isDesktop =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(min-width: 1024px)").matches;
    if (isDesktop) return;

    // Record the start only — do NOT capture the pointer or start the drag yet.
    // Capturing here would retarget the follow-up `click` to the drawer, so a
    // tap on a nav link wouldn't navigate. The drag (and capture) begins in
    // `onPointerMove`, once the pointer actually moves past the threshold.
    pressStartXRef.current = event.clientX;
    draggingRef.current = false;
  }, []);

  const onPointerMove = useCallback((event: ReactPointerEvent) => {
    if (pressStartXRef.current === null) return;
    const rawDelta = event.clientX - pressStartXRef.current;

    // Still a tap until the pointer moves past the threshold. Once it does,
    // promote to a drag: now take pointer capture (so move/up keep coming even
    // if the finger leaves the drawer) and begin tracking the offset.
    if (!draggingRef.current) {
      if (Math.abs(rawDelta) < DRAG_START_THRESHOLD_PX) return;
      draggingRef.current = true;
      event.currentTarget.setPointerCapture?.(event.pointerId);
    }

    // Clamp to ≤ 0: the drawer can be pulled left (toward closed) but not
    // dragged right past its open position.
    setDragOffset(Math.min(0, rawDelta));
  }, []);

  const onPointerEnd = useCallback(() => {
    // A tap (press that never became a drag) leaves everything untouched so the
    // click proceeds to the link.
    const wasDragging = draggingRef.current;
    const delta = dragOffset ?? 0;
    pressStartXRef.current = null;
    draggingRef.current = false;
    if (!wasDragging) return;

    const width = navRef.current?.offsetWidth ?? 0;
    // Return control to the class-based transform (which animates the result).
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

/**
 * Selector for the elements that can hold keyboard focus inside the drawer. The
 * drawer's own content is links and buttons, so this stays deliberately simple;
 * `:not([disabled])` drops the disabled ones, which can't be focused.
 */
const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Behavior that applies only while the mobile drawer is open: close on Escape,
 * move focus into the drawer, trap Tab focus within it, lock scrolling on the
 * page behind it, and return focus to whatever was focused before (the menu
 * button) on close. None of this runs when `open` is false — on desktop the
 * drawer is a static column, so the shell leaves `open` false there.
 *
 * Moving focus in on open and restoring it on close is what makes the drawer
 * usable with a keyboard/screen reader: opening it drops the user into the nav,
 * and closing it (link click, Escape, backdrop, swipe) puts them back on the
 * trigger instead of at the top of the document. The Tab trap keeps focus
 * inside the slide-over while it's open, which is what the drawer's
 * `aria-modal="true"` promises — Tab past the last item wraps to the first, and
 * Shift+Tab past the first wraps to the last, so focus can't escape to the
 * (inert, scroll-locked) page behind it.
 *
 * @param open     whether the mobile drawer is currently open
 * @param navRef   ref to the drawer element (receives focus on open)
 * @param onClose  called when Escape is pressed
 */
export function useDrawerDismissAndLock(
  open: boolean,
  navRef: RefObject<HTMLElement | null>,
  onClose: () => void,
): void {
  useEffect(() => {
    if (!open) return;

    // Remember the element focused before the drawer opened (the "Open menu"
    // button), so focus can be returned to it on close.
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
      // correct if the drawer's contents change while it's open.
      const focusables = Array.from(
        drawer.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
      );
      if (focusables.length === 0) {
        // Nothing focusable inside: keep focus on the drawer itself rather than
        // letting Tab move it out to the page behind.
        event.preventDefault();
        drawer.focus();
        return;
      }

      const first = focusables[0]!;
      const last = focusables[focusables.length - 1]!;
      const active = document.activeElement;

      // Wrap at the boundaries. Treat focus on the drawer container itself (it's
      // `tabIndex=-1` and gets focus on open) as "before the first" so the first
      // Tab lands on the first item and Shift+Tab lands on the last.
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
      // and focus hasn't already moved elsewhere (e.g. the user tabbed away
      // or the element was unmounted).
      if (previouslyFocused?.isConnected) {
        previouslyFocused.focus();
      }
    };
  }, [open, navRef, onClose]);
}

/**
 * Safety cap (ms) for waiting on the drawer's slide-out `transitionend` before
 * navigating anyway. Comfortably above the 200ms close transition, so a missed
 * or interrupted `transitionend` (an edge case in some engines) can never strand
 * the navigation.
 */
const CLOSE_NAV_FALLBACK_MS = 250;

/** Whether the user has asked for reduced motion (so we skip the close delay). */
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
 * Navigate from a drawer link so the drawer's slide-out animation plays *first*,
 * then the route changes — which reads as cleaner than swapping the page out
 * from under an open drawer. Returns `navigateWithClose(href)` for a link's
 * `onClick` to call (after `preventDefault()`).
 *
 * Only the mobile slide-over defers: on `lg`+ the drawer is a static column with
 * nothing to animate, and when the user prefers reduced motion there's no
 * transition to wait for — both navigate immediately. Otherwise it triggers the
 * close (via `onClose`) and waits for the drawer's `transform` `transitionend`
 * before pushing the route, with {@link CLOSE_NAV_FALLBACK_MS} as a backstop so
 * a missed event can't strand the navigation. Navigation happens exactly once,
 * whichever fires first.
 *
 * @param navRef   ref to the drawer element (whose transition we await)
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

      // No animation to wait for → go now. (Desktop static column, reduced
      // motion, or the drawer element somehow missing.)
      if (!drawer || isDesktopViewport() || prefersReducedMotion()) {
        onClose();
        router.push(href);
        return;
      }

      // Start the close, then navigate when the slide-out finishes — once,
      // whether that's the real `transitionend` or the fallback timer.
      let navigated = false;
      const go = () => {
        if (navigated) return;
        navigated = true;
        drawer.removeEventListener("transitionend", onTransitionEnd);
        clearTimeout(timer);
        router.push(href);
      };
      // Only the drawer's own transform transition counts — not a bubbled
      // transition from a child, nor the opacity/other properties.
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
