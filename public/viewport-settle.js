// iPhone keyboard cleanup. When the keyboard closes (often because Send redraws the chat while its box has focus), iOS
// can leave the page scrolled past its own end: the side rail slides up and an empty strip as tall as the keyboard stays
// below. Once the full height is back, put the page back inside its real range. Never moves a page that is in range.
(function (root) {
  "use strict";
  const TEXT = /^(?:text|search|number|tel|email|password|url|date|time|datetime-local|month|week)$/i;
  const typing = el => !!el && (el.isContentEditable === true || el.tagName === "TEXTAREA" || (el.tagName === "INPUT" && TEXT.test(el.type || "text")));
  // How far down the page may sit. null = leave it alone.
  function settledTop({top, offset = 0, height, viewport}) {
    if (![top, height, viewport].every(Number.isFinite) || viewport <= 0) return null;
    const max = Math.max(0, height - viewport), at = Math.max(top, 0) + Math.max(offset, 0);
    return at > max + 1 ? max : null;
  }
  function install(win) {
    const doc = win.document, vv = win.visualViewport; let timers = [], tall = vv?.height || win.innerHeight, wide = win.innerWidth;
    function settle() {
      const now = vv?.height || win.innerHeight;
      if (win.innerWidth !== wide) { wide = win.innerWidth; tall = now; }   // folded, unfolded or turned
      tall = Math.max(tall, now);
      if (typing(doc.activeElement) || (vv && vv.scale > 1.01) || now < tall - 80) return;   // keyboard still up, or zoomed in
      const page = doc.scrollingElement || doc.documentElement;
      const top = settledTop({top:win.scrollY, offset:vv?.offsetTop || 0, height:page.scrollHeight, viewport:win.innerHeight});
      if (top === null) return;
      // A one-point step first: iOS ignores a scroll to where it already believes it is.
      win.scrollTo(0, Math.max(0, top - 1)); win.scrollTo(0, top);
    }
    const later = () => { timers.forEach(win.clearTimeout.bind(win)); timers = [60, 350, 800].map(ms => win.setTimeout(settle, ms)); };
    vv?.addEventListener("resize", later);
    doc.addEventListener("focusout", later);
    win.addEventListener("orientationchange", later);
    return {settle, later};
  }
  const api = {settledTop, install};
  if (typeof module === "object" && module.exports) module.exports = api;
  else { root.RWViewportSettle = api; api.active = install(root); }
})(typeof window === "undefined" ? globalThis : window);
