/**
 * iPhone Safari zooms the page on a pinch or a quick double tap even with `user-scalable=no`; the game then shows
 * magnified, with half of the HUD off screen. This blocks the gestures that start a zoom and, should the page end
 * up zoomed anyway, puts it back to 1×.
 */
export function installZoomGuard(): { resets: () => number; blocked: Record<string, number> } {
  /** how often each kind of event was cancelled (diagnostics) */
  const blocked: Record<string, number> = {};
  const stop = (e: Event): void => { if (e.cancelable) { e.preventDefault(); blocked[e.type] = (blocked[e.type] ?? 0) + 1; } };
  const opt: AddEventListenerOptions = { passive: false };
  // Safari's own pinch events
  for (const t of ["gesturestart", "gesturechange", "gestureend"]) document.addEventListener(t, stop, opt);
  // A second finger landing (stick + attack held together) is what Safari reads as the start of a pinch: reported
  // from an iPhone as the way the page got zoomed. Cancelling it here stops the gesture before it begins. Pointer
  // events, which the stick and the buttons use, are still delivered.
  document.addEventListener("touchstart", (e) => { if (e.touches.length > 1) stop(e); }, opt);
  // a second finger moving = pinch (the game's own controls use pointer events and are not affected)
  document.addEventListener("touchmove", (e) => { if (e.touches.length > 1) stop(e); }, opt);
  // double tap: the second tap within 350 ms would zoom. Text fields and scrollable panels keep their taps.
  let last = 0;
  document.addEventListener("touchend", (e) => {
    const now = performance.now(), quick = now - last < 350;
    last = now;
    const el = e.target as HTMLElement | null;
    if (!quick || el?.closest("input, textarea, select, a")) return;
    stop(e);
    // preventDefault on touchend also cancels the click; pass it on so fast taps on menus still work
    el?.click();
  }, opt);
  document.addEventListener("dblclick", stop, opt);

  // recovery: rewriting the viewport tag makes Safari return to 1×
  let resets = 0, lastReset = 0;
  const meta = document.querySelector('meta[name="viewport"]');
  const base = meta?.getAttribute("content") ?? "";
  const vv = window.visualViewport;
  const check = (): void => {
    if (!vv || !meta || vv.scale <= 1.02) return;
    const now = performance.now();
    if (now - lastReset < 400) return;
    lastReset = now; resets++;
    meta.setAttribute("content", "width=device-width, initial-scale=1, minimum-scale=1, maximum-scale=1, viewport-fit=cover, user-scalable=no");
    window.scrollTo(0, 0);
    setTimeout(() => { meta.setAttribute("content", base); window.scrollTo(0, 0); }, 300);
  };
  // Safari can keep the zoom across a reload: look again at start-up and once a second
  setTimeout(check, 500);
  setInterval(check, 1000);
  vv?.addEventListener("resize", check);
  vv?.addEventListener("scroll", check);
  window.addEventListener("orientationchange", () => setTimeout(check, 300));
  return { resets: () => resets, blocked };
}
