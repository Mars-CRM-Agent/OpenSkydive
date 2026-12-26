// Home page scenes: each demo video plays (looped) only while it is on screen and pauses off screen, so only
// the visible scene loads and decodes. With reduced motion nothing autoplays: the poster shows with controls.
// Also wires the copy buttons of the install command boxes.
(() => {
  const videos = [...document.querySelectorAll('video.scene-video')];
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (still || !('IntersectionObserver' in window)) {
    videos.forEach((v) => { v.controls = true; });
  } else {
    const io = new IntersectionObserver((entries) => {
      for (const { target: v, isIntersecting } of entries) {
        if (isIntersecting) {
          if (v.preload === 'none') v.preload = 'auto';
          v.play().catch(() => {});
        } else {
          v.pause();
        }
      }
    }, { threshold: 0.35 });
    videos.forEach((v) => io.observe(v));
  }

  for (const list of document.querySelectorAll('.stage-tabs')) {
    const tabs = [...list.querySelectorAll('button[role="tab"]')];
    tabs.forEach((tab) => {
      tab.addEventListener('click', () => {
        const panelId = tab.getAttribute('aria-controls');
        tabs.forEach((other) => {
          const active = other === tab;
          other.setAttribute('aria-selected', active ? 'true' : 'false');
          const panel = document.getElementById(other.getAttribute('aria-controls'));
          if (!panel) return;
          panel.hidden = !active;
          const v = panel.querySelector('video.scene-video');
          if (!v) return;
          if (active) {
            if (v.preload === 'none') v.preload = 'auto';
            if (!still) { v.currentTime = 0; v.play().catch(() => {}); }
          } else {
            v.pause();
          }
        });
      });
    });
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
