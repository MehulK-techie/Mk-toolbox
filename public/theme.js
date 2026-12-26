// Runs before the first paint so the window never flashes the wrong theme.
// A separate file, not inline: the CSP allows no inline scripts.
(function () {
  var p = null;
  try {
    p = localStorage.getItem('mk.theme');
  } catch (e) {}
  var light = p === 'light' || (p === 'system' && window.matchMedia('(prefers-color-scheme: light)').matches);
  document.documentElement.dataset.theme = light ? 'light' : 'dark';
})();
