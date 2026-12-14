/* GlassTab — instant wallpaper.
   Runs BEFORE the main script. Paints the wallpaper that was already
   downloaded by the previous tab, straight out of the local wallpaper
   cache, so the new tab never waits for the network. */
(function () {
  try {
    var theme = localStorage.getItem('glasstab-theme');
    if (theme) document.documentElement.setAttribute('data-theme', theme);

    var ready = JSON.parse(localStorage.getItem('glasstab-ready') || 'null');
    if (!ready) return;

    var layer = document.getElementById('bgImage');
    var root = document.getElementById('bgLayer');
    var data = '';

    // The full-size wallpaper lives in IndexedDB now; local storage keeps a
    // 480px preview, which is enough to paint the first frame. js/newtab.js
    // swaps in the full-size copy as soon as it reads it.
    if (ready.url) {
      try {
        var cache = JSON.parse(localStorage.getItem('glasstab-wallpaper-cache') || 'null');
        var map = (cache && (cache.previews || cache.entries)) || {};
        data = map[ready.url] || '';
      } catch (e) {}
    }

    if (data) {
      layer.style.backgroundImage = 'url("' + data + '")';
      root.style.background = '#111';
      // Paint the saved dim/blur too, so the tab never flashes a bright wallpaper.
      var bd = {};
      try { bd = JSON.parse(localStorage.getItem('glasstab-backdrop') || '{}') || {}; } catch (e) {}
      var dim = Math.min(80, Math.max(0, Number(bd.dim) || 0));
      var blur = Math.min(24, Math.max(0, Number(bd.blur) || 0));
      if (blur) {
        layer.style.filter = 'blur(' + blur + 'px)';
        layer.style.transform = 'scale(' + (1 + blur / 150).toFixed(3) + ')';
      }
      var overlay = document.querySelector('.bg-overlay');
      if (overlay && dim) overlay.style.setProperty('--bg-dim', String(dim / 100));
    } else if (ready.css) {
      root.style.background = ready.css;
    }
  } catch (e) {}
})();
