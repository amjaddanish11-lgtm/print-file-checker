// Standalone page around the checker engine (assets/js/art-check.js, built by make.py from the Reliable Sources site).
(async function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return String(s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); };
  var SPECS = await (await fetch('assets/specs.json')).json();
  var file = null, runId = 0;

  Object.keys(SPECS).forEach(function (k) { $('product').add(new Option(SPECS[k].name, k)); });

  function base() { return SPECS[$('product').value]; }

  function spec() {
    var b = base(), opts = {}, w = +$('w').value, h = +$('h').value;
    opts[b.size_field || 'Size'] = w + '" \u00d7 ' + h + '"';
    if (b.pages_field === 'Pages') opts.Pages = (+$('pages').value || 8) + ' pages';
    else if (!b.pages) opts.Sides = $('sides').value;  // products with a fixed page count (banners) take no Sides option
    if (b.corner_radius) opts.Corners = $('corners').checked ? 'Rounded' : 'Square';
    return RSArtCheck.specNow(b, { opts: opts, style: '' });
  }

  function productChanged() {
    var b = base();
    $('w').value = b.default_trim[0]; $('h').value = b.default_trim[1];
    $('pagesBox').hidden = b.pages_field !== 'Pages';
    $('sidesBox').hidden = b.pages_field === 'Pages' || !!b.pages;
    $('cornersBox').hidden = !b.corner_radius;
    $('rules').innerHTML = (b.rules || []).map(function (r) { return '<dt>' + esc(r[0]) + '</dt><dd>' + esc(r[1]) + '</dd>'; }).join('');
    optionsChanged();
  }

  function optionsChanged() {
    var s = spec();
    $('label').textContent = s.hand ? 'This size is not a standard one we can check automatically: we will tell you what we can.' : 'Checking against: ' + s.label;
    if (file) run();
  }

  async function run() {
    var me = ++runId, s = spec(), out = $('out');
    out.innerHTML = '<p class="sum">Checking ' + esc(file.name) + '…</p>';
    var timeout = new Promise(function (ok) { setTimeout(function () { ok(null); }, 60000); });
    var res = await Promise.race([RSArtCheck.check([file], s, {}).catch(function () { return null; }), timeout]);
    if (me !== runId) return;  // options or file changed while checking
    if (!res) { out.innerHTML = '<div class="sum sum--fail">We couldn’t finish checking this file. Save a new PDF and try again, or email it to us for a free hand check.</div>' + help(); return; }
    var n = function (l) { return res.items.filter(function (i) { return i.level === l; }).length; };
    var fails = n('fail'), warns = n('warn'), icon = { fail: '✕', warn: '!', info: 'i', pass: '✓' };
    var kind = fails ? 'fail' : res.hand ? 'hand' : warns ? 'warn' : 'pass';
    var head = res.tooBig ? '<strong>This file is over 50 MB.</strong> Save a smaller PDF and try again.'
      : fails ? '<strong>' + fails + ' to fix' + (warns ? ', ' + warns + ' to review' : '') + '.</strong> Fix these before you send the file to print.'
      : res.hand ? '<strong>Part of this needs a person to check.</strong> Read the notes below.'
      : warns ? '<strong>' + warns + ' print risk' + (warns > 1 ? 's' : '') + ' to review.</strong>'
      : n('info') ? '<strong>Your file passed the checks we could run.</strong> Read the notes below.'
      : '<strong>Your file passed every check.</strong> Look over the preview before you print.';
    out.innerHTML = '<div class="sum sum--' + kind + '" role="status">' + head + '</div>' +
      '<ul class="list">' + res.items.map(function (i) { return '<li class="it it--' + i.level + '"><span aria-hidden="true">' + icon[i.level] + '</span><div><b>' + esc(i.title) + '</b><p>' + esc(i.detail) + '</p></div></li>'; }).join('') + '</ul>' +
      (res.pages.length ? '<div class="pvs"></div><p class="key"><i class="k-b"></i>Bleed (gets cut off) <i class="k-r"></i>Cut line <i class="k-g"></i>Safe area: keep words inside</p>' : '') + help();
    var pv = out.querySelector('.pvs');
    res.pages.forEach(function (p) { var f = document.createElement('figure'), c = document.createElement('figcaption'); f.appendChild(RSArtCheck.preview(p, s)); c.textContent = p.label; f.appendChild(c); pv.appendChild(f); });
  }

  function help() { return '<p class="help">Not sure what to fix? Email your file to <a href="mailto:rs@reliable-sources.ca">rs@reliable-sources.ca</a> and a person at <a href="https://reliable-sources.ca/">Reliable Sources</a> will check it for free.</p>'; }

  function take(f) { if (!f) return; file = f; run(); }
  $('product').addEventListener('change', productChanged);
  ['w', 'h', 'sides', 'pages', 'corners'].forEach(function (id) { $(id).addEventListener('change', optionsChanged); });
  $('file').addEventListener('change', function () { take(this.files[0]); });
  var drop = $('drop');
  drop.addEventListener('dragover', function (e) { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', function () { drop.classList.remove('over'); });
  drop.addEventListener('drop', function (e) { e.preventDefault(); drop.classList.remove('over'); take(e.dataTransfer.files[0]); });
  productChanged();
})();
