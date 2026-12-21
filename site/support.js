// Support chat on the homepages: the Intercom launcher, as a visitor only (the app signs a user in, never this
// page). Loaded after the page so it never delays first paint; its colour is the theme's --orange, its language
// the page's <html lang>, and it follows the theme switch (nav.js sends themechange with system, dark or light).
addEventListener('load', () => {
  const root = document.documentElement;
  const zh = /^zh/i.test(root.lang);
  const settings = {
    api_base: 'https://api-iam.intercom.io', app_id: 'ehh8276t',
    theme_mode: root.dataset.theme || 'system',
    action_color: getComputedStyle(root).getPropertyValue('--orange').trim() || undefined,
  };
  if (zh) settings.language_override = root.lang;
  window.intercomSettings = settings;
  const stub = function () { stub.c(arguments); }; stub.q = []; stub.c = args => stub.q.push(args);
  window.Intercom = stub;
  Intercom('boot', settings);
  const script = document.createElement('script');
  script.async = true;
  script.src = 'https://widget.intercom.io/widget/ehh8276t';
  document.head.appendChild(script);
  document.addEventListener('themechange', (e) => Intercom('update', { theme_mode: e.detail }));
  // The workspace brand and its team's avatars (shared with Mars CRM, not editable per domain) show in the
  // messenger; a text node that is exactly that name becomes this product's label, and a workspace avatar picture
  // becomes this product's own (assets/support-avatar.jpg). Message text is never touched. The frame is same-origin.
  const label = zh ? 'OpenSkydive 客服' : 'OpenSkydive Support';
  const relabel = node => {
    const walk = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    for (let t = node.nodeType === 3 ? node : walk.nextNode(); t; t = walk.nextNode()) {
      if (t.nodeValue.trim() === 'MarsdataAI') t.nodeValue = t.nodeValue.replace('MarsdataAI', label);
    }
  };
  const avatar = new URL('/assets/support-avatar.jpg', location.origin).href;
  const reface = node => {
    const imgs = node.nodeType === 1 ? [...(node.matches('img') ? [node] : []), ...node.querySelectorAll('img')] : [];
    for (const img of imgs) {
      if (!img.src.includes('intercomassets.com/avatars/')) continue;
      img.removeAttribute('srcset');
      img.src = avatar;
    }
  };
  const watched = new WeakSet();
  setInterval(() => {
    const doc = document.querySelector('iframe[name^="intercom-messenger-frame"]')?.contentDocument;
    if (!doc?.body || watched.has(doc)) return;
    watched.add(doc);
    relabel(doc.body); reface(doc.body);
    new MutationObserver(records => records.forEach(r => {
      if (r.type === 'characterData') relabel(r.target);
      else if (r.type === 'attributes') reface(r.target);
      else r.addedNodes.forEach(n => { relabel(n); reface(n); });
    })).observe(doc.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['src'] });
  }, 250);
});
