// Allowlist HTML sanitizer used everywhere we render sender-authored
// block content (vaults.html, recorder.html, inbox.html preview).
//
// `composer.js` stores block content as `el.innerHTML` from a
// contentEditable region. Paste into that element preserves arbitrary
// markup; browsers ignore `<script>` injected via innerHTML, but every
// other event handler (`<img onerror=…>`, `<a onclick=…>`, etc.) still
// fires. Even though the author is "rendering their own content," any
// hostile paste persists into IndexedDB / Supabase, and the moment that
// content is rendered for a recipient (in the future inbox release-flow
// or any preview) it executes in their browser.
//
// Strategy: DOMParser → element walk → allowlist tags + allowlist
// attributes + URL-scheme gate. ~50 lines, no dependency.
//
// Exposed on window as `LeafSanitize.html(s)`.
(function () {
  if (typeof window === 'undefined') return;

  const ALLOWED_TAGS = new Set([
    'p', 'br', 'b', 'i', 'em', 'strong', 'u', 's', 'span', 'div',
    'blockquote', 'code', 'pre',
    'ul', 'ol', 'li',
    'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
    'a', 'hr',
  ]);
  const GLOBAL_ATTRS = new Set(['style']);
  const PER_TAG_ATTRS = { a: new Set(['href', 'target', 'rel']) };

  function html(input) {
    if (input == null) return '';
    const doc = new DOMParser().parseFromString(
      '<div id="__r">' + String(input) + '</div>',
      'text/html'
    );
    const root = doc.getElementById('__r');
    if (!root) return '';
    walk(root);
    return root.innerHTML;
  }

  function walk(node) {
    // Snapshot childNodes before iterating — we mutate during the walk.
    [...node.childNodes].forEach(walk);
    if (node.nodeType !== 1) return; // Element only

    const tag = node.tagName.toLowerCase();
    if (!ALLOWED_TAGS.has(tag)) {
      // Replace the element with its (already-sanitized) children
      const parent = node.parentNode;
      if (!parent) return;
      while (node.firstChild) parent.insertBefore(node.firstChild, node);
      parent.removeChild(node);
      return;
    }

    const perTag = PER_TAG_ATTRS[tag] || new Set();
    for (const attr of [...node.attributes]) {
      const name = attr.name.toLowerCase();
      if (!GLOBAL_ATTRS.has(name) && !perTag.has(name)) {
        node.removeAttribute(attr.name);
        continue;
      }
      if (name === 'href') {
        // Block javascript:/data:/vbscript: URLs; allow http(s), mailto,
        // tel, and relative paths.
        const v = String(attr.value).trim().toLowerCase();
        if (/^(javascript:|data:|vbscript:)/i.test(v)) node.removeAttribute(attr.name);
      }
      if (name === 'style') {
        // Conservative: drop CSS that could resolve external URLs or
        // escape the attribute. The use case here is preserving a stray
        // `text-align:center` etc., not arbitrary CSS.
        if (/expression\(|url\s*\(|javascript:|<|>/i.test(attr.value)) {
          node.removeAttribute(attr.name);
        }
      }
    }

    // Force safer link defaults so navigating away can't leak referrer
    // and a `target=_blank` link can't talk back via `window.opener`.
    if (tag === 'a' && node.getAttribute('href')) {
      node.setAttribute('target', '_blank');
      node.setAttribute('rel', 'noopener noreferrer');
    }
  }

  window.LeafSanitize = { html };
})();
