// Cabecera de un script de usuario de Kapsula (Android). Se registra con addDocumentStartJavaScript
// justo antes del cuerpo del script. Comprueba el sitio, prepara la API `kapsula` y deja en un
// registro privado la función que el cuerpo llamará con el código del usuario. Si el cuerpo tiene un
// error de sintaxis nunca recoge su entrada y el script de cierre lo informa.
(function () {
  'use strict';
  var B = window[__BRIDGE__];
  var R = window[__REG__];
  if (!B || !R) return;
  var S = __META__;
  var href = location.href;
  if (!/^https?:/i.test(href)) return;
  if (window.top !== window && !S.allFrames) return;

  function esc(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
  function compile(raw) {
    var p = String(raw || '').trim();
    if (!p) return null;
    if (p === '*' || p === '*://*/*') return function (u) { return /^https?:/i.test(u.href); };
    var re = /^\/(.+)\/([a-z]*)$/i.exec(p);
    if (re) {
      try {
        var rx = new RegExp(re[1], re[2].replace(/[gy]/g, ''));
        return function (u) { return rx.test(u.href); };
      } catch (e) { return null; }
    }
    var s = p.replace(/^[a-z*]+:\/\//i, '');
    var slash = s.indexOf('/');
    var hostPart = (slash < 0 ? s : s.slice(0, slash)).toLowerCase();
    var pathPart = slash < 0 ? null : s.slice(slash);
    var anySub = false;
    if (hostPart.indexOf('*.') === 0) { anySub = true; hostPart = hostPart.slice(2); }
    else if (hostPart.indexOf('www.') !== 0 && hostPart.indexOf('*') < 0) anySub = true;
    var hostSrc = hostPart.split('*').map(esc).join('[^.]*');
    if (/\.\*$/.test(hostPart)) hostSrc = hostSrc.slice(0, -'\\.[^.]*'.length) + '(\\.[^.]+)+';
    var hostRx = hostPart === '*' ? null : new RegExp('^' + hostSrc + '$');
    var pathRx = pathPart ? new RegExp('^' + pathPart.split('*').map(esc).join('.*') + '$') : null;
    return function (u) {
      if (!/^https?:/i.test(u.href)) return false;
      var h = u.hostname.toLowerCase();
      if (hostRx) {
        var ok = hostRx.test(h);
        if (!ok && anySub) {
          var parts = h.split('.');
          for (var i = 1; i < parts.length - 1 && !ok; i++) ok = hostRx.test(parts.slice(i).join('.'));
        }
        if (!ok) return false;
      }
      return pathRx ? pathRx.test(u.pathname + u.search) : true;
    };
  }
  var u;
  try { u = new URL(href); } catch (e) { return; }
  var inc = S.sites.map(compile).filter(Boolean);
  if (!inc.some(function (f) { return f(u); })) return;
  var exc = S.exclude.map(compile).filter(Boolean);
  if (exc.some(function (f) { return f(u); })) return;

  var post = B.postMessage.bind(B);
  function send(o) { o.tok = S.tok; o.sid = S.id; try { post(JSON.stringify(o)); } catch (e) {} }
  var values = __VALUES__;
  var cmds = {};
  B.addEventListener('message', function (e) {
    var f = cmds[e.data];
    if (f) { try { f(); } catch (err) { console.error(err); } }
  });
  var clone = function (v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); };
  var kapsula = Object.freeze({
    info: Object.freeze({ script: S.name, url: href, container: S.container }),
    css: function (text) {
      var el = document.createElement('style');
      el.textContent = String(text);
      (document.head || document.documentElement).appendChild(el);
      return el;
    },
    storage: Object.freeze({
      get: function (key, def) { return Object.prototype.hasOwnProperty.call(values, key) ? clone(values[key]) : def; },
      set: function (key, value) { values[key] = clone(value); send({ t: 'set', k: String(key), v: JSON.stringify(values[key]) }); },
      remove: function (key) { delete values[key]; send({ t: 'remove', k: String(key) }); },
      keys: function () { return Object.keys(values); }
    }),
    // fetch normal de la página: respeta CORS (en Android no se salta, por seguridad).
    fetch: function (url, opts) {
      opts = opts || {};
      return fetch(new URL(url, location.href).href, { method: opts.method, headers: opts.headers, body: opts.body == null ? undefined : String(opts.body) })
        .then(function (r) {
          var headers = {};
          r.headers.forEach(function (v, k) { headers[k] = v; });
          return r.text().then(function (text) {
            return { status: r.status, headers: headers, text: text, json: function () { return JSON.parse(text); } };
          });
        });
    },
    notify: function (text) { send({ t: 'notify', text: String(text) }); },
    openTab: function (url) { send({ t: 'openTab', url: new URL(url, location.href).href }); },
    copy: function (text) { send({ t: 'copy', text: String(text) }); },
    menu: function (name, fn) {
      var id = S.id + ':' + (Object.keys(cmds).length + 1);
      cmds[id] = fn;
      send({ t: 'menu', id: id, name: String(name) });
    },
    waitFor: function (selector, timeout) {
      timeout = timeout || 15000;
      return new Promise(function (res, rej) {
        var found = document.querySelector(selector);
        if (found) return res(found);
        var obs = new MutationObserver(function () {
          var el = document.querySelector(selector);
          if (el) { obs.disconnect(); res(el); }
        });
        obs.observe(document.documentElement, { childList: true, subtree: true });
        setTimeout(function () { obs.disconnect(); rej(new Error('No apareció ' + selector)); }, timeout);
      });
    },
    log: function () {
      var a = Array.prototype.slice.call(arguments);
      a.unshift('[' + S.name + ']');
      console.log.apply(console, a);
    }
  });
  function fail(e) {
    console.error('[Kapsula script]', e);
    send({ t: 'error', text: String((e && e.stack) || e) });
  }
  R[S.id] = {
    fail: fail,
    start: function (body) {
      var run = function () {
        if (window.top === window) send({ t: 'ran' });
        try { Promise.resolve(body.call(window, kapsula)).catch(fail); } catch (e) { fail(e); }
      };
      if (S.runAt === 'start') run();
      else if (S.runAt === 'ready') {
        if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run, { once: true });
        else run();
      } else if (document.readyState === 'complete') run();
      else window.addEventListener('load', run, { once: true });
    }
  };
})();
