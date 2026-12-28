// Home page scenes: each demo video plays (looped) only while it is on screen and pauses off screen, so only
// the visible scene loads and decodes. With reduced motion nothing autoplays: the poster shows with controls.
// While the tab is hidden no video keeps downloading: one still loading is detached and picks up at the same
// time when the tab returns. The desktop app opens its sign-in page on this host in a new tab, and same-host
// tabs share one HTTP/2 connection, so a demo video left streaming here held every sign-in answer behind it on a
// slow link (a 1.75 MB video at about 16 KB/s held a code send's answer for 16 s).
// Also wires the copy buttons of the install command boxes.
(() => {
  const videos = [...document.querySelectorAll('video.scene-video')];
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const shown = new Set();
  const loaded = (v) => v.buffered.length > 0 && v.buffered.end(v.buffered.length - 1) >= v.duration - 0.5;
  const hide = () => {
    for (const v of videos) {
      v.pause();
      if (!v.getAttribute('src') || v.networkState !== 2 || loaded(v)) continue;
      v.dataset.src = v.getAttribute('src');
      v.dataset.at = String(v.currentTime);
      v.removeAttribute('src');
      v.load();
    }
  };
  const show = () => {
    for (const v of videos) {
      if (v.dataset.src) {
        const at = Number(v.dataset.at) || 0;
        v.addEventListener('loadedmetadata', () => { v.currentTime = at; }, { once: true });
        v.setAttribute('src', v.dataset.src);
        delete v.dataset.src;
        delete v.dataset.at;
        v.load();
      }
      if (shown.has(v) && !still) v.play().catch(() => {});
    }
  };
  document.addEventListener('visibilitychange', () => (document.hidden ? hide() : show()));
  if (still || !('IntersectionObserver' in window)) {
    videos.forEach((v) => { v.controls = true; });
  } else {
    const io = new IntersectionObserver((entries) => {
      for (const { target: v, isIntersecting } of entries) {
        if (isIntersecting) {
          shown.add(v);
          if (v.preload === 'none') v.preload = 'auto';
          v.play().catch(() => {});
        } else {
          shown.delete(v);
          v.pause();
        }
      }
    }, { threshold: 0.35 });
    videos.forEach((v) => io.observe(v));
  }

  for (const btn of document.querySelectorAll('.cmd-copy')) {
    const label = btn.textContent;
    const done = btn.closest('.cmd')?.dataset.copied || label;
    btn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(btn.dataset.copy);
        btn.textContent = done;
        btn.classList.add('is-done');
        setTimeout(() => { btn.textContent = label; btn.classList.remove('is-done'); }, 1600);
      } catch (e) {
        // Clipboard refused (insecure context or permission): select the command so the visitor can copy it.
        const code = btn.parentElement.querySelector('code');
        getSelection().selectAllChildren(code);
      }
    });
  }
})();
