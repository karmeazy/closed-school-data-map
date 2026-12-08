(() => {
  async function initNavigation() {
    const header = document.getElementById('project-header');
    if (!header) return;
    const page = document.body.dataset.projectPage || 'main';
    const toolbar = document.querySelector('.project-map-toolbar, .project-stat-toolbar');
    let lastTop = -1;
    let ready = false;

    function syncOffsets() {
      if (!toolbar) return;
      const toolbarBottom = toolbar.getBoundingClientRect().bottom;
      const emblemBottom = header.querySelector('.project-emblem').getBoundingClientRect().bottom;
      const next = Math.ceil(Math.max(
        toolbarBottom + 24,
        page === 'statistic' ? emblemBottom + 24 : 150
      ));
      if (next === lastTop) return;
      lastTop = next;
      document.documentElement.style.setProperty('--project-content-top', next + 'px');
      // 他のページまで再描画する人工的な resize は発生させません。
      if (ready) window.dispatchEvent(new Event('project-layout-change'));
    }

    // メニューはフォントが揃ってから最終サイズで表示します。
    if (document.fonts) {
      try { await document.fonts.load('400 20px ProjectAfacad'); } catch (_) {}
    }
    syncOffsets();
    ready = true;
    window.projectLayoutReady = true;
    document.documentElement.classList.add('project-layout-ready');
    window.dispatchEvent(new Event('project-layout-ready'));

    window.addEventListener('resize', syncOffsets);
    if (toolbar && window.ResizeObserver) new ResizeObserver(syncOffsets).observe(toolbar);
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initNavigation, { once: true });
  } else {
    initNavigation();
  }
})();
