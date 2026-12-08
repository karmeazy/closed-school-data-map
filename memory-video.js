(() => {
  const video = document.querySelector('#school-memory');
  if (!video) return;
  let frame = 0, generation = 0, active = false;
  let opacity = 0;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  function stop() {
    generation++;
    active = false;
    cancelAnimationFrame(frame);
    video.pause();
    video.style.opacity = '0';
    video.currentTime = 0;
    video.volume = 0;
    opacity = 0;
  }
  function tick() {
    if (!active) return;
    const t = video.currentTime;
    const duration = Number.isFinite(video.duration) ? video.duration : 7.93;
    const remaining = Math.max(0, duration - t);
    const visual = Math.min(1, t / .65, remaining / 1.8);
    opacity = visual * .6;
    video.style.opacity = String(opacity);
    // The soundtrack is normalized and its final fade is encoded in main.mp4.
    // Native video audio also works for local file:// pages without Web Audio CORS.
    frame = requestAnimationFrame(tick);
  }
  function play(terrain) {
    stop();
    const token = generation;
    // Keep audio on the native media element; do not reroute local files to Web Audio.
    video.muted = false;
    video.volume = .25;
    active = true;
    const start = video.play();
    Promise.resolve(start).then(() => {
      if (token !== generation || !active) return;
      // Avoid abrupt flashing when the viewer requests reduced motion.
      if (reduced.matches) video.style.transition = 'opacity .2s linear';
      frame = requestAnimationFrame(tick);
    }).catch(() => {
      if (token !== generation) return;
      stop();
      const status = document.querySelector('#status');
      if (status) status.textContent = '추억 영상을 재생하지 못했습니다. main.mp4 파일을 확인해 주세요.';
    });
  }
  video.addEventListener('ended', stop);
  video.addEventListener('error', () => { if (active) stop(); });
  window.addEventListener('pagehide', stop);
  window.schoolMemory = {play, stop, getState:()=>({active,opacity})};
})();
