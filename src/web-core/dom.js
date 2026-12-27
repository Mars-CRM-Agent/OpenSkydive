// Serialized into the target page. Keep every helper inside this function.
export function inspectPage(want, point, scroll, checkPaint = false) {
  const norm = s => String(s || "").replace(/\s+/g, " ").trim().toLowerCase();
  const name = e => e.getAttribute("aria-label") || e.getAttribute("placeholder") || e.title ||
    e.alt || e.labels?.[0]?.innerText || e.innerText || (e.type !== "password" && !e.autocomplete?.includes?.("password") && e.value) || "";
  const controls = "a,button,input,textarea,select,[role=button],[role=link],[role=textbox],[role=tab]," +
    "[role=menuitem],[role=option],[role=checkbox],[contenteditable=true],[tabindex],summary,label";
  const parent = e => e.parentElement || e.getRootNode().host;
  const visible = e => {
    if (!e.getClientRects().length) return false;
    if (e.checkVisibility && !e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
    const r = e.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && e.ownerDocument.defaultView.getComputedStyle(e).visibility === "visible";
  };
  const frameBox = f => {
    const r = f.getBoundingClientRect(), style = f.ownerDocument.defaultView.getComputedStyle(f);
    const sx = r.width / f.offsetWidth, sy = r.height / f.offsetHeight;
    return { left: r.left + sx * (f.clientLeft + parseFloat(style.paddingLeft)),
      top: r.top + sy * (f.clientTop + parseFloat(style.paddingTop)), sx, sy };
  };
  function info(e, frames, label = name(e)) {
    let { x, y, width, height } = e.getBoundingClientRect();
    for (const f of frames.slice().reverse()) {
      const { left, top, sx, sy } = frameBox(f);
      x = left + x * sx; y = top + y * sy; width *= sx; height *= sy;
    }
    return { rect: [x, y, width, height], label: String(label).replace(/\s+/g, " ").trim().slice(0, 80), tag: e.localName };
  }
  function at(root, x, y, frames) {
    const e = root.elementFromPoint(x, y);
    if (!e || e === root.host) return null;
    if (e.shadowRoot) {
      const inner = at(e.shadowRoot, x, y, frames);
      if (inner) return inner;
    }
    if (e.localName === "iframe" && e.contentDocument) {
      const b = frameBox(e);
      const inner = at(e.contentDocument, (x - b.left) / b.sx, (y - b.top) / b.sy, [...frames, e]);
      if (inner) return inner;
    }
    return { e, frames };
  }
  const inside = (e, ancestor) => {
    for (let n = e; n; n = parent(n)) if (n === ancestor) return true;
    return false;
  };
  if (point) {
    const hit = at(document, ...point, []);
    if (!hit) return null;
    return info(hit.e.closest(controls + ",[role],img,video,canvas,label,li,td,th,h1,h2,h3,p") || hit.e, hit.frames);
  }

  const needle = norm(want);
  let best, restricted = false;
  function visit(doc, frames, preferred = false) {
    const all = [];
    function collect(root) {
      for (const e of root.querySelectorAll("*")) {
        if (e.matches(controls + ",iframe,dialog,[aria-modal=true]")) all.push(e);
        if (e.shadowRoot) collect(e.shadowRoot);
      }
    }
    collect(doc);
    // Only a painted dialog can constrain a search. A native modal captures backdrop hits too.
    const modals = all.filter(e => e.matches("dialog:modal,[aria-modal=true]") &&
      !e.matches("dialog:not([open]),[aria-hidden=true],[inert]") && visible(e));
    const zIndex = e => Number(doc.defaultView.getComputedStyle(e).zIndex) || 0;
    let modal;
    for (const m of modals) {
      const r = m.getBoundingClientRect();
      const front = at(doc, r.x + r.width / 2, r.y + r.height / 2, []);
      if (!front || !inside(front.frames[0] || front.e, m)) continue;
      if (!modal || m.matches(":modal") || inside(m, modal) ||
        (!modal.matches(":modal") && zIndex(m) >= zIndex(modal))) modal = m;
    }
    const strict = modal?.matches("dialog:modal");
    if (strict) restricted = true;
    for (const e of all) {
      const within = !!modal && inside(e, modal);
      if (strict && !within) continue;
      const priority = Number(preferred || within);
      if (e.localName === "iframe" && e.contentDocument && visible(e)) visit(e.contentDocument, [...frames, e], priority);
      if (!e.matches(controls) || e.closest('[aria-hidden="true"]')) continue;
      const l = norm(name(e));
      const score = l === needle ? 3 : l.startsWith(needle) ? 2 : l.includes(needle) ? 1 : 0;
      if (!score || (best && (score < best.score || (score === best.score &&
        (priority < best.priority || (priority === best.priority && l.length >= best.l.length)))))) continue;
      let target = e;
      if (!visible(e)) {
        if (!e.matches('input[type=checkbox],input[type=radio]')) continue;
        target = Array.from(e.labels || []).find(visible);
        if (!target) continue;
      }
      best = { e, target, l, score, frames, priority };
    }
  }
  visit(document, []);
  if (!best) return restricted ? { blocked: "modal" } : null;
  const { e, target, l, frames } = best;
  for (let n = e.control || e; n; n = parent(n)) {
    if (n.matches(":disabled,[aria-disabled=true],[inert]")) return { blocked: "disabled" };
  }
  if (scroll) {
    const options = { behavior: "instant", block: "center", inline: "center" };
    target.scrollIntoView(options);
    for (const frame of frames.slice().reverse()) frame.scrollIntoView(options);
  }
  const hit = info(target, frames, l);
  const [x, y, w, h] = hit.rect;
  hit.x = x + w / 2;
  hit.y = y + h / 2;
  const front = at(document, hit.x, hit.y, []);
  // A floating label and an explicitly named overlay can receive the click on behalf of a control.
  const receiver = front?.e.closest("label,a[href],input[type=file]");
  const related = receiver && (receiver.control === e || receiver === e.control ||
    (e.id && receiver.getRootNode() === e.getRootNode() &&
      receiver.matches("a[href],input[type=file]") && receiver.getAttribute("aria-labelledby")?.split(/\s+/).includes(e.id)));
  hit.covered = !front || (!inside(front.e, target) && !related);
  if (checkPaint && scroll && document.hidden && !performance.getEntriesByType("paint").length) hit.needsPaint = true;
  if (related && receiver.matches(":disabled,[aria-disabled=true],[inert]")) return { blocked: "disabled" };
  return hit;
}
