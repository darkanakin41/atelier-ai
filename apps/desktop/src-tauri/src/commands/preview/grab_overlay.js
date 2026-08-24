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
//
// #201: capture is best-effort DOM inspection running inside the untrusted guest page — every
// extractor below is defensive (try/catch, optional chaining) so one guest page's quirks (no
// document.body yet, exotic elements, no React) can never break the rest of the payload or crash
// the listener. Client-side length caps here are a rough safety net only; the authoritative
// GRAB_BUDGET caps + secret redaction are applied on the TS side (usePreviewGrabMode.ts) once the
// payload crosses into Rust and back, since redactSecretsInText is a TS function this script can't
// reach.
(function () {
  if (window.__atelierGrabInstalled) return;
  window.__atelierGrabInstalled = true;
  window.__atelierGrabArmed = window.__atelierGrabArmed ?? false;

  var CLIENT_MAX_HTML_SNIPPET = 4000;
  var CLIENT_MAX_TEXT_SNIPPET = 2000;
  var CLIENT_MAX_NEARBY_ENTRIES = 5;
  var CLIENT_MAX_NEARBY_ENTRY = 200;
  var CLIENT_MAX_PAGE_TITLE = 500;

  // Pragmatic implicit-role fallback for the handful of tags most likely to be
  // clicked in a dev preview — not a full ARIA implicit-role table.
  var IMPLICIT_ROLES = {
    a: "link",
    button: "button",
    input: "textbox",
    textarea: "textbox",
    select: "listbox",
    img: "img",
    nav: "navigation",
    main: "main",
    header: "banner",
    footer: "contentinfo",
  };

  var COMPUTED_STYLE_PROPS = [
    "display",
    "position",
    "width",
    "height",
    "margin",
    "padding",
    "color",
    "backgroundColor",
    "border",
    "borderRadius",
    "fontFamily",
    "fontSize",
    "fontWeight",
    "lineHeight",
    "textAlign",
    "zIndex",
  ];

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

  // Tag + nth-of-type path from the element up to (but excluding) <html>. Used as the
  // fallback selector and as domPath (the plain ancestor path, always this shape).
  function buildPath(el) {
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

  // Robust-ish unique selector: prefer #id (fast, stable, usually unique), else fall
  // back to the same nth-of-type path used for domPath.
  function buildSelector(el) {
    if (el.id) return "#" + el.id;
    return buildPath(el);
  }

  function getClasses(el) {
    try {
      return Array.from(el.classList);
    } catch (_e) {
      return [];
    }
  }

  function resolveLabelledBy(el) {
    try {
      var ids = (el.getAttribute("aria-labelledby") || "").split(/\s+/).filter(Boolean);
      if (ids.length === 0) return null;
      var text = ids
        .map(function (id) {
          var ref = document.getElementById(id);
          return ref ? ref.textContent : "";
        })
        .join(" ")
        .trim();
      return text.length > 0 ? text : null;
    } catch (_e) {
      return null;
    }
  }

  function getAccessibility(el) {
    try {
      var role = el.getAttribute("role") || IMPLICIT_ROLES[el.tagName.toLowerCase()] || null;

      var accessibleName =
        el.getAttribute("aria-label") ||
        resolveLabelledBy(el) ||
        (el.textContent ? el.textContent.trim() : "") ||
        el.getAttribute("alt") ||
        el.getAttribute("title") ||
        null;

      return { role: role, accessibleName: accessibleName || null };
    } catch (_e) {
      return { role: null, accessibleName: null };
    }
  }

  function getComputedStyles(el) {
    var result = {};
    try {
      var computed = window.getComputedStyle(el);
      COMPUTED_STYLE_PROPS.forEach(function (prop) {
        result[prop] = String(computed[prop] || "");
      });
    } catch (_e) {
      COMPUTED_STYLE_PROPS.forEach(function (prop) {
        result[prop] = "";
      });
    }
    return result;
  }

  function collapseWhitespace(text) {
    return (text || "").replace(/\s+/g, " ").trim();
  }

  // Pragmatic nearby-text heuristic: the clicked element's previous/next sibling text,
  // plus its parent's other direct children's text (excluding the element itself). Not
  // exhaustive — just enough surrounding context to disambiguate the target without
  // walking the whole document.
  function getNearbyText(el) {
    var entries = [];

    if (el.previousElementSibling) entries.push(collapseWhitespace(el.previousElementSibling.textContent));
    if (el.nextElementSibling) entries.push(collapseWhitespace(el.nextElementSibling.textContent));

    if (el.parentElement) {
      Array.from(el.parentElement.children).forEach(function (child) {
        if (child !== el && child !== el.previousElementSibling && child !== el.nextElementSibling) {
          entries.push(collapseWhitespace(child.textContent));
        }
      });
    }

    return entries
      .filter(function (entry) {
        return entry.length > 0;
      })
      .slice(0, CLIENT_MAX_NEARBY_ENTRIES)
      .map(function (entry) {
        return entry.slice(0, CLIENT_MAX_NEARBY_ENTRY);
      });
  }

  // Dev-mode-only, best-effort React fiber walk to find the nearest named component
  // above the clicked DOM node and its source file (from Babel/React DevTools
  // __source debug info, only present in dev builds). Must never throw and must
  // degrade to {name: null, sourceFile: null} in production builds or when React
  // isn't present — this is inherently fragile internals archaeology, not a stable API.
  function getReactInfo(el) {
    try {
      var fiberKey = Object.keys(el).find(function (key) {
        return key.startsWith("__reactFiber$") || key.startsWith("__reactInternalInstance$");
      });
      if (!fiberKey) return { name: null, sourceFile: null };

      var fiber = el[fiberKey];
      var depth = 0;
      while (fiber && depth < 30) {
        var type = fiber.type;
        var name = typeof type === "function" ? type.displayName || type.name : null;
        if (name) {
          var source = fiber._debugSource;
          var basename = source && source.fileName ? source.fileName.split(/[\\/]/).pop() : null;
          return {
            name: name,
            sourceFile: basename ? basename + (source.lineNumber ? ":" + source.lineNumber : "") : null,
          };
        }
        fiber = fiber.return;
        depth++;
      }
      return { name: null, sourceFile: null };
    } catch (_e) {
      return { name: null, sourceFile: null };
    }
  }

  function postSelection(type, el) {
    // The orange hover-highlight box must not appear in the screenshot (#202) captured
    // from this selection — hide it before posting so the guest page repaints without it
    // during the async round trip to Rust's CapturePreview call.
    hideOverlay();
    var rect = el.getBoundingClientRect();
    var react = getReactInfo(el);
    var outerHtml = "";
    try {
      outerHtml = el.outerHTML || "";
    } catch (_e) {
      outerHtml = "";
    }

    window.__atelierGrabPost(
      JSON.stringify({
        type: type,
        pageTitle: document.title.slice(0, CLIENT_MAX_PAGE_TITLE),
        selector: buildSelector(el),
        domPath: buildPath(el),
        classes: getClasses(el),
        accessibility: getAccessibility(el),
        computedStyles: getComputedStyles(el),
        htmlSnippet: outerHtml.slice(0, CLIENT_MAX_HTML_SNIPPET),
        textSnippet: collapseWhitespace(el.textContent).slice(0, CLIENT_MAX_TEXT_SNIPPET),
        nearbyText: getNearbyText(el),
        reactComponentName: react.name,
        reactSourceFile: react.sourceFile,
        x: rect.left,
        y: rect.top,
        width: rect.width,
        height: rect.height,
        devicePixelRatio: window.devicePixelRatio || 1,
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
