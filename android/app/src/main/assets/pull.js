// Pull down at the top of a page to reload it (the Static-Cuts app only).
// Not while a pop-up is open or inside something scrolled down.
(function () {
  if (window.__scPull) return;
  window.__scPull = 1;
  var y0 = null, d = 0;
  var el = document.createElement('div');
  el.setAttribute('aria-hidden', 'true');
  el.style.cssText = 'position:fixed;top:0;left:50%;z-index:2147483647;width:38px;height:38px;margin-left:-19px;border-radius:50%;' +
    'background:#151517;border:1px solid #3e3e3e;color:#ededed;display:flex;align-items:center;justify-content:center;' +
    'font:20px/1 sans-serif;transform:translateY(-52px);opacity:0;pointer-events:none;transition:transform .18s,opacity .18s';
  el.textContent = '↻';
  document.documentElement.appendChild(el);
  function scrolledInside(t) {
    for (var n = t; n && n !== document.body && n !== document.documentElement; n = n.parentElement) {
      if (n.scrollTop > 0) return true;
    }
    return false;
  }
  function locked() {
    var b = getComputedStyle(document.body).overflow, h = getComputedStyle(document.documentElement).overflow;
    return b === 'hidden' || h === 'hidden';
  }
  function hide() { el.style.transition = 'transform .18s,opacity .18s'; el.style.transform = 'translateY(-52px)'; el.style.opacity = '0'; }
  addEventListener('touchstart', function (e) {
    y0 = (window.scrollY <= 0 && e.touches.length === 1 && !locked() && !scrolledInside(e.target)) ? e.touches[0].clientY : null;
    d = 0;
  }, { passive: true });
  addEventListener('touchmove', function (e) {
    if (y0 === null) return;
    d = e.touches[0].clientY - y0;
    if (d <= 0 || window.scrollY > 0) { hide(); return; }
    var p = Math.min(d / 2, 90);
    el.style.transition = 'none';
    el.style.transform = 'translateY(' + (p - 44) + 'px) rotate(' + (p * 4) + 'deg)';
    el.style.opacity = String(Math.min(1, p / 60));
  }, { passive: true });
  addEventListener('touchend', function () {
    if (y0 !== null && d > 160 && window.scrollY <= 0) {
      el.style.transition = 'transform .18s';
      el.style.transform = 'translateY(26px) rotate(360deg)';
      location.reload();
    } else hide();
    y0 = null;
  }, { passive: true });
})();
