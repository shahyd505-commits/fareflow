/* Runs inside the Android app only, on top of the unchanged FareFlow web page.
   It adapts the page to the phone: bar spacing, saving files, and the back button.
   It relies on ids in index.html, app.js and cloud.js; if those are renamed, update this file. */
(() => {
  const phone = window.FareFlowAndroid;
  if (!phone || window.top !== window || window.FFAndroid) return;
  const html = () => document.documentElement;
  const el = id => document.getElementById(id);
  const isOpen = id => { const x = el(id); return !!x && !x.hidden; };

  let space = phone.insets().split(',');
  function setInsets(top, bottom) {
    space = [top, bottom];
    if (!html()) return;
    html().style.setProperty('--app-top', top + 'px');
    html().style.setProperty('--app-bottom', bottom + 'px');
  }

  // The page's styles use env(safe-area-inset-*), which web views do not fill in reliably. Use the app's own numbers.
  function useAppInsets(rules) {
    for (const r of rules) {
      if (r.style) for (const p of [...r.style]) {
        const v = r.style.getPropertyValue(p);
        if (v.includes('env(safe-area-inset-')) r.style.setProperty(p, swap(v), r.style.getPropertyPriority(p));
      }
      // A shorthand holding env() hides its longhands, so check the common one by name too.
      if (r.style?.padding?.includes('env(safe-area-inset-')) r.style.padding = swap(r.style.padding);
      if (r.cssRules?.length) useAppInsets(r.cssRules);
    }
  }
  const swap = v => v.replace(/env\(\s*safe-area-inset-(top|bottom)[^)]*\)/g, 'var(--app-$1)');

  // White status bar icons over the dark sign-in screen and the Night theme.
  function bars() {
    const night = html().dataset.theme === 'night';
    phone.darkPage(night || html().classList.contains('gated'), night);
  }

  // Web views ignore <a download>. Hand the file to the phone instead.
  document.addEventListener('click', ev => {
    const a = ev.target.closest?.('a[download]');
    if (!a || !a.href.startsWith('blob:')) return;
    ev.preventDefault();
    fetch(a.href).then(r => r.blob()).then(async b => phone.saveFile(a.download, b.type || 'text/plain', await base64(b)));
  }, true);
  const base64 = blob => new Promise((ok, no) => {
    const r = new FileReader(); r.onload = () => ok(r.result.slice(r.result.indexOf(',') + 1)); r.onerror = () => no(r.error); r.readAsDataURL(blob);
  });

  // Web views have no share menu of their own. Give the page the standard one for a single file.
  navigator.canShare = d => d?.files?.length === 1;
  navigator.share = async d => {
    if (!navigator.canShare(d)) throw new TypeError('Only one file can be shared');
    const f = d.files[0];
    phone.shareFile(f.name, f.type, await base64(f));
  };

  window.FFAndroid = {
    setInsets,
    // Back button: close what is on top, then go to Home. False when there is nothing left to close.
    back() {
      if (isOpen('sheet')) document.querySelector('#sheet .sheetBg').click();
      else if (html().classList.contains('gated')) return false;
      else if (isOpen('remind')) el('remindLater').click();
      else if (isOpen('pop')) document.body.click(); // a tap outside closes a bubble
      else if (isOpen('report')) el('rClose').click();
      else if (el('view-add').classList.contains('active') && isOpen('cancelEdit')) el('cancelEdit').click();
      else if (!el('view-home').classList.contains('active')) document.querySelector('.tabs [data-v=home]').click();
      else return false;
      return true;
    },
  };

  function start() {
    setInsets(...space);
    for (const s of document.styleSheets) { try { useAppInsets(s.cssRules); } catch (e) { /* not ours */ } }
    new MutationObserver(bars).observe(html(), { attributes: true, attributeFilter: ['class', 'data-theme'] });
    bars();
    phone.ready();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
