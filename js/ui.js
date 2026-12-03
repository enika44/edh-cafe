// Eigene Eingabe- und Bestätigungsfenster (statt der Browser-Standardfenster prompt/confirm,
// die nicht überall funktionieren und nicht zum Design passen). Beide liefern ein Promise.
//   OG.ui.ask({ title, text, value, number, min, max, ok })  → Text bzw. Zahl, oder null bei Abbrechen
//   OG.ui.confirm({ title, text, ok, danger })                → true / false
window.OG = window.OG || {};

OG.ui = (function () {
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function dialog(inner, onKey) {
    const old = document.getElementById('ui-dialog');
    if (old) old.remove();
    const m = document.createElement('div');
    m.id = 'ui-dialog';
    m.className = 'pile-modal ui-modal';
    m.innerHTML = `<div class="pile-dialog ui-dialog">${inner}</div>`;
    document.body.appendChild(m);
    m.addEventListener('keydown', onKey);
    return m;
  }

  function ask(o = {}) {
    return new Promise((resolve) => {
      const m = dialog(`
        <h2>${esc(o.title || 'Eingabe')}</h2>
        ${o.text ? `<div class="muted">${esc(o.text)}</div>` : ''}
        <input id="ui-input" ${o.number ? `type="number" min="${o.min ?? 1}" max="${o.max ?? 99}"` : 'type="text" maxlength="40"'} value="${esc(o.value ?? '')}" autocomplete="off">
        <div class="lib-foot"><button data-ui-no>Abbrechen</button><button data-ui-ok class="primary">${esc(o.ok || 'OK')}</button></div>`,
      (e) => { if (e.key === 'Enter') done(true); if (e.key === 'Escape') { e.stopPropagation(); done(false); } });
      const inp = m.querySelector('#ui-input');
      inp.focus(); inp.select();
      function done(ok) {
        let v = inp.value.trim();
        m.remove();
        if (!ok || !v) return resolve(null);
        if (o.number) { v = parseInt(v, 10); if (!(v >= (o.min ?? 1))) return resolve(null); v = Math.min(v, o.max ?? 99); }
        resolve(v);
      }
      m.addEventListener('click', (e) => {
        if (e.target.closest('[data-ui-ok]')) done(true);
        else if (e.target.closest('[data-ui-no]') || e.target === m) done(false);
      });
    });
  }

  function confirm(o = {}) {
    return new Promise((resolve) => {
      const m = dialog(`
        <h2>${esc(o.title || 'Sicher?')}</h2>
        ${o.text ? `<div class="ui-text">${esc(o.text).replace(/\n/g, '<br>')}</div>` : ''}
        <div class="lib-foot"><button data-ui-no>Abbrechen</button><button data-ui-ok class="primary${o.danger ? ' danger' : ''}">${esc(o.ok || 'OK')}</button></div>`,
      (e) => { if (e.key === 'Enter') done(true); if (e.key === 'Escape') { e.stopPropagation(); done(false); } });
      m.querySelector('[data-ui-ok]').focus();
      function done(ok) { m.remove(); resolve(!!ok); }
      m.addEventListener('click', (e) => {
        if (e.target.closest('[data-ui-ok]')) done(true);
        else if (e.target.closest('[data-ui-no]') || e.target === m) done(false);
      });
    });
  }

  return { ask, confirm };
})();
