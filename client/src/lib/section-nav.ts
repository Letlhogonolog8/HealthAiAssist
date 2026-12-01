/**
 * Links to a section of the homepage ("AI Performance", "Coverage").
 *
 * The navigation and the footer used to call
 * `document.getElementById(id)?.scrollIntoView()` directly. That only works on
 * the homepage: from /about or /genomics the element does not exist, the
 * optional chain swallows the miss, and the click does nothing at all.
 *
 * Now: on the homepage, scroll. Anywhere else, navigate to `/#id` and let the
 * homepage scroll once it has mounted (`useScrollToHash`).
 */
import { useEffect } from "react";

export function scrollToSection(id: string, behavior: ScrollBehavior = "smooth"): boolean {
  const el = document.getElementById(id);
  if (!el) return false;
  el.scrollIntoView({ behavior, block: "start" });
  return true;
}

/**
 * Go to a homepage section from wherever we are.
 *
 * `navigate` is wouter's setter. Its location excludes the hash, so the
 * homepage check is on the pathname alone.
 */
export function goToSection(id: string, location: string, navigate: (to: string) => void) {
  if (location === "/") {
    if (scrollToSection(id)) {
      // Keep the URL shareable and the back button meaningful.
      history.replaceState(null, "", `/#${id}`);
      return;
    }
  }
  navigate(`/#${id}`);
  // Already on "/" with a stale element lookup, or a lazy chunk still loading:
  // the hook on the homepage picks the hash up after navigation.
  window.dispatchEvent(new HashChangeEvent("hashchange"));
}

/**
 * On mount (and on hash change), scroll to `location.hash` once the target
 * exists. The sections render before their data arrives, and the cards above
 * "Coverage" grow when it does, so the scroll is corrected once after the
 * layout settles — unless the reader has started scrolling themselves.
 */
export function useScrollToHash() {
  useEffect(() => {
    let cancelled = false;
    const timers: number[] = [];
    let userScrolled = false;
    const markUser = () => {
      userScrolled = true;
    };
    window.addEventListener("wheel", markUser, { passive: true });
    window.addEventListener("touchmove", markUser, { passive: true });
    window.addEventListener("keydown", markUser);

    const run = () => {
      const id = decodeURIComponent(window.location.hash.replace(/^#/, ""));
      if (!id) return;
      userScrolled = false;
      let attempts = 0;
      const tryScroll = () => {
        if (cancelled) return;
        if (scrollToSection(id, "auto")) {
          timers.push(
            window.setTimeout(() => {
              if (!cancelled && !userScrolled) scrollToSection(id, "auto");
            }, 900),
          );
          return;
        }
        if (attempts++ < 40) timers.push(window.setTimeout(tryScroll, 50));
      };
      tryScroll();
    };

    run();
    window.addEventListener("hashchange", run);
    return () => {
      cancelled = true;
      timers.forEach(clearTimeout);
      window.removeEventListener("hashchange", run);
      window.removeEventListener("wheel", markUser);
      window.removeEventListener("touchmove", markUser);
      window.removeEventListener("keydown", markUser);
    };
  }, []);
}
