// Injected into the preview's guest page via ICoreWebView2::AddScriptToExecuteOnDocumentCreated
// (see inject_grab_mode in preview.rs). Runs on every document in the preview webview, including
// reloads and same-webview navigations, so it only needs to be registered once per webview.
//
// State machine (spike scope — mirrors orca's useGrabMode idle/armed/awaiting/confirming, but only
// idle/armed are implemented here; "awaiting"/"confirming" belong to the confirmation-sheet UI in #203):
//   idle  -> window.__atelierGrabArmed is false: listeners are attached but no-op.
//   armed -> window.__atelierGrabArmed is true: hover highlights, click/right-click capture and post.
//
// The armed flag is toggled from Rust via webview.eval() (see preview_grab_set_armed) rather than a
// second message channel — one direction (Rust -> JS) is a plain eval, the other (JS -> Rust) is
// postMessage; no need for a round trip on every arm/disarm.
(function () {
  if (window.__atelierGrabInstalled) return;
  window.__atelierGrabInstalled = true;
  window.__atelierGrabArmed = window.__atelierGrabArmed ?? false;

  var overlay = document.createElement("div");
  overlay.style.position = "fixed";
  overlay.style.pointerEvents = "none";
  overlay.style.zIndex = "2147483647";
  overlay.style.border = "2px solid #f97316";
  overlay.style.background = "rgba(249, 115, 22, 0.15)";
  overlay.style.display = "none";
  overlay.style.boxSizing = "border-box";

  function ensureOverlayMounted() {
    if (!overlay.isConnected && document.body) document.body.appendChild(overlay);
  }

  function showOverlay(rect) {
    ensureOverlayMounted();
    overlay.style.display = "block";
    overlay.style.left = rect.left + "px";
    overlay.style.top = rect.top + "px";
    overlay.style.width = rect.width + "px";
    overlay.style.height = rect.height + "px";
  }

  function hideOverlay() {
    overlay.style.display = "none";
  }

  // Simple tag + nth-of-type path from the element up to (but excluding) <html>.
  // Not a robust unique selector (that's orca's job) — good enough for a spike PoC.
  function buildSelector(el) {
    var parts = [];
    var node = el;
    var depth = 0;
    while (node && node.nodeType === 1 && node !== document.documentElement) {
      if (depth >= 20) {
        parts.unshift("…");
        break;
      }
      var tag = node.tagName.toLowerCase();
      var sibling = node;
      var index = 1;
      while ((sibling = sibling.previousElementSibling)) {
        if (sibling.tagName === node.tagName) index++;
      }
      parts.unshift(tag + ":nth-of-type(" + index + ")");
      node = node.parentElement;
      depth++;
    }
    return parts.join(" > ");
  }

  function postSelection(type, el) {
    var rect = el.getBoundingClientRect();
    window.chrome.webview.postMessage(
      JSON.stringify({
        type: type,
        selector: buildSelector(el),
        x: rect.left,
        y: rect.top,
        width: rect.width,
        height: rect.height,
      }),
    );
  }

  document.addEventListener(
    "mouseover",
    function (e) {
      if (!window.__atelierGrabArmed) return;
      showOverlay(e.target.getBoundingClientRect());
    },
    true,
  );

  document.addEventListener(
    "mouseout",
    function () {
      if (!window.__atelierGrabArmed) return;
      hideOverlay();
    },
    true,
  );

  document.addEventListener(
    "click",
    function (e) {
      if (!window.__atelierGrabArmed) return;
      e.preventDefault();
      e.stopPropagation();
      postSelection("select", e.target);
    },
    true,
  );

  document.addEventListener(
    "contextmenu",
    function (e) {
      if (!window.__atelierGrabArmed) return;
      e.preventDefault();
      e.stopPropagation();
      postSelection("context", e.target);
    },
    true,
  );
})();
