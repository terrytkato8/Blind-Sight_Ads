(function () {
  // The demo runs on sample data recorded from the real backend. The clock is held at the recording time so date ranges line up.
  var T0 = __T0__, RealDate = Date, offset = T0 - RealDate.now();
  function FDate() { var a = arguments; if (!(this instanceof FDate)) return new RealDate(RealDate.now() + offset).toString();
    return a.length ? new (Function.prototype.bind.apply(RealDate, [null].concat([].slice.call(a))))() : new RealDate(RealDate.now() + offset); }
  FDate.prototype = RealDate.prototype; FDate.now = function () { return RealDate.now() + offset; };
  FDate.UTC = RealDate.UTC; FDate.parse = RealDate.parse; window.Date = FDate;

  // Start signed out unless the saved session is one of the demo's recorded ones.
  var realFetch = window.fetch.bind(window), REC = null, TOKENS = null;
  var ready = realFetch('data/recorded.json').then(function (r) { return r.json(); }).then(function (d) { REC = d.rec; TOKENS = d.tokens; });
  function strip(body) { try { var b = JSON.parse(body); delete b.date_from; delete b.date_to; return JSON.stringify(b); } catch (e) { return body; } }
  function find(token, method, path, body) {
    var exact = token + ' ' + method + ' ' + path + ' ' + (body || '');
    if (REC[exact]) return REC[exact];
    // Theme suggestions: the logo pixels a browser samples can differ a little, so match on the picked colour only.
    if (/\/theme\/suggestions$/.test(path)) {
      var pick = function (b) { try { return JSON.parse(b || '{}').primary || ''; } catch (e) { return ''; } }, want0 = pick(body), any = null;
      for (var k0 in REC) { var q = k0.split(' '); if (q[1] !== method || q[2] !== path || (token && q[0] !== token)) continue;
        if (pick(q.slice(3).join(' ')) === want0) return REC[k0]; if (!any && !pick(q.slice(3).join(' '))) any = REC[k0]; }
      return any;
    }
    var bare = path.split('?')[0], want = strip(body || ''), best = null;
    for (var k in REC) {
      var parts = k.split(' '), kt = parts[0], km = parts[1], kp = parts[2], kb = parts.slice(3).join(' ');
      if (km !== method || kp.split('?')[0] !== bare) continue;
      if (kt !== token && token) continue; // never show one persona's data to the other
      var score = (strip(kb) === want ? 2 : 0) + (kp === path ? 1 : 0);
      if (!best || score > best.s) best = { s: score, v: REC[k] };
    }
    return best && best.v;
  }
  function toast(msg) {
    var el = document.getElementById('pv-toast'); el.textContent = msg; el.hidden = false;
    clearTimeout(el._t); el._t = setTimeout(function () { el.hidden = true; }, 3200);
  }
  function json(status, body) { return new Response(body == null ? null : typeof body === 'string' ? body : JSON.stringify(body), { status: status, headers: { 'content-type': 'application/json' } }); }
  window.fetch = function (input, init) {
    init = init || {};
    var url = typeof input === 'string' ? input : input.url, u = new URL(url, location.href);
    var i = u.pathname.indexOf('/v1/');
    if (i < 0) return realFetch(input, init);
    var path = u.pathname.slice(i) + u.search, method = (init.method || 'GET').toUpperCase();
    var token = ((init.headers && (init.headers.authorization || init.headers.Authorization)) || '').replace('Bearer ', '');
    return ready.then(function () {
      if (path === '/v1/auth/demo') { var r0 = find('', 'POST', path, init.body); return r0 ? json(r0.status, r0.body) : json(404, { error: { message: 'Not in the demo sample' } }); }
      if (path.indexOf('/v1/auth/login') === 0) return json(401, { error: { code: 'demo_only', message: 'This is the demo. Use "Explore as the studio" or "Explore as an advertiser" below.' } });
      if (path.indexOf('/v1/auth/logout') === 0) return json(200, {});
      if (token && TOKENS && token !== TOKENS.studio && token !== TOKENS.advertiser) return json(401, { error: { message: 'Signed out' } });
      if (path.indexOf('/v1/me/preferences') === 0 && method === 'PUT') return json(200, init.body || '{}');
      var write = method !== 'GET' && path.indexOf('/v1/reports') !== 0 && !/\/theme\/suggestions$/.test(path);
      if (write) { toast('Demo with sample data: changes are not saved.'); return json(method === 'DELETE' ? 204 : 200, method === 'DELETE' ? null : '{}'); }
      var r = find(token, method, path, init.body);
      if (!r) return json(404, { error: { message: 'Not in the demo sample' } });
      return json(r.status, r.body);
    });
  };
})();
