(function() {
  "use strict";
  var R = window.RS_ROOT || "", TOL = 3e-3, PT = 72;
  function shownDpi(d) {
    return Math.floor(d + 0.05);
  }
  var $ = function(s, r) {
    return (r || document).querySelector(s);
  };
  var esc = function(s) {
    return String(s).replace(/[&<>"']/g, function(c) {
      return "&#" + c.charCodeAt(0) + ";";
    });
  };
  var inch = function(x) {
    var f = { 0.0625: '1/16"', 0.125: '1/8"', 0.1875: '3/16"', 0.25: '1/4"', 0.3125: '5/16"', 0.5: '1/2"', 1: '1"' }[Math.round(x * 1e4) / 1e4];
    return f || Math.round(x * 1e3) / 1e3 + '"';
  };
  var num = function(x) {
    return Math.round(x * 1e3) / 1e3;
  };
  var DB = "rs_art", STORE = "f", POLICY = 3;
  function idb(mode, fn) {
    return new Promise(function(ok, no) {
      var rq = indexedDB.open(DB, 1);
      rq.onupgradeneeded = function() {
        rq.result.createObjectStore(STORE);
      };
      rq.onerror = function() {
        no(rq.error);
      };
      rq.onsuccess = function() {
        var tx, out;
        try {
          tx = rq.result.transaction(STORE, mode);
          out = fn(tx.objectStore(STORE));
        } catch (e) {
          rq.result.close();
          no(e);
          return;
        }
        tx.oncomplete = function() {
          ok(out && out.result);
          rq.result.close();
        };
        tx.onerror = tx.onabort = function() {
          no(tx.error);
        };
      };
    });
  }
  var lineKey = function(id, style, opts) {
    return "line:" + id + "|" + (style || "") + "|" + JSON.stringify(opts || {});
  };
  var save = function(v) {
    v.key = v.key || lineKey(v.product, v.style, v.opts) + "|" + v.at;
    return idb("readwrite", function(s) {
      s.put(v, v.key);
    });
  };
  var load = function() {
    return idb("readonly", function(s) {
      return s.getAll();
    });
  };
  var clear = function(key) {
    return idb("readwrite", function(s) {
      if (key) s.delete(key);
      else s.clear();
    });
  };
  async function inflateBytes(u8) {
    var n = u8.length;
    while (n && (u8[n - 1] === 10 || u8[n - 1] === 13 || u8[n - 1] === 32)) n--;
    try {
      var st = new Blob([u8.subarray(0, n)]).stream().pipeThrough(new DecompressionStream("deflate"));
      return new Uint8Array(await new Response(st).arrayBuffer());
    } catch (e) {
      return null;
    }
  }
  function a85(u8) {
    var t = new TextDecoder("latin1").decode(u8).replace(/\s+/g, ""), e = t.indexOf("~>"), out = [], g = [];
    if (t.slice(0, 2) === "<~") t = t.slice(2);
    if (e >= 0) t = t.slice(0, t.indexOf("~>"));
    var push = function(n, k) {
      var v = 0, i2;
      for (i2 = 0; i2 < 5; i2++) v = v * 85 + (i2 < n.length ? n[i2] : 84);
      for (i2 = 0; i2 < k; i2++) out.push(v >>> 24 - 8 * i2 & 255);
    };
    for (var i = 0; i < t.length; i++) {
      if (t[i] === "z" && !g.length) {
        out.push(0, 0, 0, 0);
        continue;
      }
      g.push(t.charCodeAt(i) - 33);
      if (g.length === 5) {
        push(g, 4);
        g = [];
      }
    }
    if (g.length) push(g, g.length - 1);
    return new Uint8Array(out);
  }
  function ahx(u8) {
    var t = new TextDecoder("latin1").decode(u8).replace(/[^0-9a-f]/gi, ""), out = new Uint8Array(t.length >> 1);
    for (var i = 0; i < out.length; i++) out[i] = parseInt(t.substr(i * 2, 2), 16);
    return out;
  }
  async function rawScan(bytes) {
    var s = new TextDecoder("latin1").decode(bytes), objs = {}, order = 0, m, undecoded = 0;
    var ore = /(\d+)\s+\d+\s+obj\b/g;
    while (m = ore.exec(s)) {
      var st = m.index + m[0].length, eo = s.indexOf("endobj", st);
      if (eo < 0) break;
      var sm = /\bstream\r?\n/.exec(s.slice(st, eo)), o = { dict: s.slice(st, eo), raw: null, at: order++ };
      if (sm) {
        sm.index += st;
        var ds = sm.index + sm[0].length, ln = /\/Length\s+(\d+)(?!\s+\d+\s+R)/.exec(s.slice(st, sm.index)), es = -1;
        if (ln && s.slice(ds + +ln[1], ds + +ln[1] + 24).indexOf("endstream") >= 0) es = ds + +ln[1];
        else es = s.indexOf("endstream", ds);
        if (es < 0) break;
        o.dict = s.slice(st, sm.index);
        o.raw = [ds, es];
        eo = s.indexOf("endobj", es);
        if (eo < 0) eo = es;
      }
      objs[m[1]] = o;
      ore.lastIndex = eo + 6;
    }
    async function decode(o2) {
      var raw = bytes.subarray(o2.raw[0], o2.raw[1]), fl = (/\/Filter\s*(\[[^\]]*\]|\/\w+)/.exec(o2.dict) || [, ""])[1], steps = fl.match(/\/\w+/g) || [];
      if (!steps.every(function(f) {
        return /^\/(FlateDecode|Fl|ASCII85Decode|A85|ASCIIHexDecode|AHx)$/.test(f);
      })) return null;
      for (var k = 0; k < steps.length && raw; k++) raw = /Flate|Fl$/.test(steps[k]) ? await inflateBytes(raw) : /85/.test(steps[k]) ? a85(raw) : ahx(raw);
      return raw && (raw.length || !steps.length) ? new TextDecoder("latin1").decode(raw) : null;
    }
    var nums = Object.keys(objs);
    for (var i = 0; i < nums.length; i++) {
      var os = objs[nums[i]];
      if (!os.raw || !/\/Type\s*\/ObjStm/.test(os.dict)) continue;
      var txt = await decode(os), first = +(/\/First\s+(\d+)/.exec(os.dict) || [, 0])[1];
      if (txt === null) {
        undecoded++;
        continue;
      }
      var hdr = txt.slice(0, first).trim().split(/\s+/).map(Number);
      for (var j = 0; j + 1 < hdr.length; j += 2) {
        var at = os.at + (j + 1) / 1e6, prev = objs[hdr[j]];
        if (!prev || prev.at < at) objs[hdr[j]] = { dict: txt.slice(first + hdr[j + 1], j + 3 < hdr.length ? first + hdr[j + 3] : txt.length), raw: null, at };
      }
    }
    var CUT = /\/(Thumb|AP|Group|Metadata|OutputIntents|PieceInfo|Annots|Parent|B|StructParents|Outlines)(?![A-Za-z0-9])/g;
    function strip(t) {
      var out = "", last = 0, km;
      CUT.lastIndex = 0;
      while (km = CUT.exec(t)) {
        var lvl = (t.slice(0, km.index).match(/<</g) || []).length - (t.slice(0, km.index).match(/>>/g) || []).length;
        if (lvl !== 1) continue;
        var p = km.index + km[0].length;
        while (/\s/.test(t[p] || "")) p++;
        var rm = /^\d+\s+\d+\s+R/.exec(t.slice(p, p + 24));
        if (rm) p += rm[0].length;
        else if (t[p] === "<" && t[p + 1] === "<" || t[p] === "[") {
          var open = t[p] === "[" ? "[" : "<<", close = open === "[" ? "]" : ">>", depth = 0;
          for (; p < t.length; p++) {
            if (t.substr(p, open.length) === open) {
              depth++;
              p += open.length - 1;
            } else if (t.substr(p, close.length) === close) {
              depth--;
              p += close.length - 1;
              if (!depth) {
                p++;
                break;
              }
            }
          }
        } else while (p < t.length && !/[\s\/\[\]<>]/.test(t[p]) || p === km.index + km[0].length && t[p] === "/") p++;
        out += t.slice(last, km.index);
        last = p;
        CUT.lastIndex = p;
      }
      return out + t.slice(last);
    }
    var seen = {}, rootM, rre = /\/Root\s+(\d+)\s+\d+\s+R/g, root = null, pagesRef = null;
    while (rootM = rre.exec(s)) root = rootM[1];
    if (root && objs[root]) pagesRef = (/\/Pages\s+(\d+)\s+\d+\s+R/.exec(objs[root].dict) || [])[1];
    if (pagesRef) {
      var queue = [pagesRef];
      while (queue.length) {
        var n = queue.pop();
        if (seen[n] || !objs[n]) continue;
        seen[n] = 1;
        (strip(objs[n].dict).match(/\d+\s+\d+\s+R\b/g) || []).forEach(function(r) {
          queue.push(r.match(/\d+/)[0]);
        });
      }
    }
    if (!Object.keys(seen).some(function(n2) {
      return /\/Type\s*\/Page\b/.test(objs[n2].dict);
    })) nums.forEach(function(n2) {
      seen[n2] = 1;
    });
    var texts = [], dicts = [], count = 0, images = 0, iccRGB = 0, iccCMYK = 0, softSizes = {};
    var live = Object.keys(seen);
    for (var q = 0; q < live.length; q++) {
      var ob = objs[live[q]], d = strip(ob.dict);
      dicts.push(d);
      if (/\/Subtype\s*\/Image\b/.test(d)) images++;
      if (!ob.raw) continue;
      var isImg = /\/Subtype\s*\/Image\b/.test(d), icc = /\/N\s+([134])\b/.exec(d);
      var smr = isImg && /\/SMask\s+(\d+)\s+\d+\s+R/.exec(d);
      if (smr && objs[smr[1]] && objs[smr[1]].raw) {
        var sw = /\/Width\s+(\d+)/.exec(d), sh = /\/Height\s+(\d+)/.exec(d), am = await decode(objs[smr[1]]), mid = 0;
        if (am && sw && sh && /\/BitsPerComponent\s+8/.test(objs[smr[1]].dict)) {
          for (var ai2 = 0; ai2 < am.length; ai2++) {
            var av2 = am.charCodeAt(ai2);
            if (av2 > 12 && av2 < 243) mid++;
          }
          if (mid > 0.3 * am.length) softSizes[sw[1] + "x" + sh[1]] = 1;
        }
      }
      if (icc && !isImg && !/\/Type\s*\/ObjStm/.test(d)) {
        if (icc[1] === "3") iccRGB++;
        if (icc[1] === "4") iccCMYK++;
      }
      if (isImg || /\/Length[123]\b|\/Subtype\s*\/(Type1C|CIDFontType0C|OpenType|XML)|\/Type\s*\/(Metadata|XRef|EmbeddedFile|ObjStm)|\/N\s+[134]\b|\/BitsPerComponent|\/(DCTDecode|JPXDecode|CCITTFaxDecode|JBIG2Decode)/.test(d)) continue;
      if (count >= 600 || ob.raw[1] - ob.raw[0] > 8e6) {
        undecoded++;
        continue;
      }
      var tx = await decode(ob);
      count++;
      if (tx === null) undecoded++;
      else texts.push(tx);
    }
    var ops = texts.join("\n"), body = dicts.join("\n") + "\n" + ops, NUM = "-?(?:\\d+\\.?\\d*|\\.\\d+)";
    var rgbOps = (ops.match(new RegExp("(?:^|\\s)(?:" + NUM + "\\s+){3}(?:rg|RG)(?=\\s|$)", "gm")) || []).length;
    var cmykOps = (ops.match(new RegExp("(?:^|\\s)(?:" + NUM + "\\s+){4}(?:k|K)(?=\\s|$)", "gm")) || []).length;
    var deref = function(v) {
      var r = /^(\d+)\s+\d+\s+R$/.exec(String(v).trim());
      return r && objs[r[1]] ? objs[r[1]].dict.trim() : String(v);
    };
    var isRGB = function(v, depth) {
      v = deref(v);
      if ((depth || 0) > 3) return false;
      if (/^\[?\s*\/(Separation|DeviceN)\b/.test(v)) return false;
      if (/\/(DeviceRGB|CalRGB|Lab|RGB)\b/.test(v)) return true;
      var ic = /\/ICCBased\s+(\d+)\s+\d+\s+R/.exec(v);
      if (ic && objs[ic[1]] && /\/N\s+3\b/.test(objs[ic[1]].dict)) return true;
      var ix = /^\[\s*\/Indexed\s+(\/\w+|\[[^\]]*\]|\d+\s+\d+\s+R)/.exec(v);
      return !!(ix && isRGB(ix[1], (depth || 0) + 1));
    };
    var used = {}, um, ure = /\/([^\s\/\[\]<>()]+)\s+(?:cs|CS)\b/g;
    while (um = ure.exec(ops)) used[um[1]] = 1;
    var rgbUse = /\/CS\s*\/(RGB|DeviceRGB|CalRGB)\b/.test(ops) || !!(used.DeviceRGB || used.CalRGB || used.Lab);
    dicts.forEach(function(d2) {
      var csr = /\/ColorSpace\s+(\d+\s+\d+\s+R)/.exec(d2), csd = csr ? /^<<([\s\S]*)>>$/.exec(deref(csr[1])) : /\/ColorSpace\s*<<((?:[^<>]|<<[^<>]*>>)*)>>/.exec(d2), pm, pre = /\/([^\s\/\[\]<>()]+)\s*(\/\w+|\[[^\]]*\]|\d+\s+\d+\s+R)/g;
      if (csd) {
        while (pm = pre.exec(csd[1])) if (used[pm[1]] && isRGB(pm[2])) rgbUse = true;
      }
      var own = /\/(?:Subtype\s*\/Image|ShadingType)\b/.test(d2) && /\/ColorSpace\s*(\/\w+|\[[^\]]*\]|\d+\s+\d+\s+R)/.exec(d2);
      if (own && isRGB(own[1])) rgbUse = true;
    });
    var opGS = {}, gm, gre = /\/([^\s\/\[\]<>()]+)\s*(<<(?:[^<>]|<<[^<>]*>>)*>>|\d+\s+\d+\s+R)/g;
    dicts.forEach(function(d2) {
      var ex = /\/ExtGState\s*<<((?:[^<>]|<<(?:[^<>]|<<[^<>]*>>)*>>)*)>>/.exec(d2);
      if (!ex) return;
      gre.lastIndex = 0;
      while (gm = gre.exec(ex[1])) {
        var gd = deref(gm[2]), on2 = /\/op\s+true/.test(gd) || /\/OP\s+true/.test(gd) && !/\/op\s/.test(gd);
        opGS[gm[1]] = (opGS[gm[1]] === void 0 ? true : opGS[gm[1]]) && on2;
      }
    });
    var whiteOP = 0, maxInk = 0;
    texts.forEach(function(tx2) {
      var opOn = false, opStack = [], cmykCS = false, tk = tx2.split(/\s+/);
      for (var ti = 0; ti < tk.length; ti++) {
        var w = tk[ti];
        if (w === "cs") cmykCS = tk[ti - 1] === "/DeviceCMYK";
        if ((w === "sc" || w === "scn") && cmykCS) w = "k";
        if (w === "q") opStack.push(opOn);
        else if (w === "Q") opOn = opStack.length ? opStack.pop() : false;
        else if (w === "gs") opOn = !!opGS[(tk[ti - 1] || "").slice(1)];
        else if (w === "k" && ti >= 4) {
          var cm = [tk[ti - 4], tk[ti - 3], tk[ti - 2], tk[ti - 1]].map(Number);
          if (cm.every(function(x) {
            return x >= 0 && x <= 1;
          })) {
            var sum = cm[0] + cm[1] + cm[2] + cm[3];
            if (sum > maxInk) maxInk = sum;
            if (opOn && sum === 0) whiteOP++;
          }
        } else if (w === "g" && opOn && Number(tk[ti - 1]) === 1) whiteOP++;
      }
    });
    var spots = {}, sp, sre = /\/Separation\s*\/([^\s\/\[\]<>()]+)|\/DeviceN\s*\[([^\]]*)\]/g;
    while (sp = sre.exec(body)) (sp[1] ? ["/" + sp[1]] : sp[2].match(/\/[^\s\/\[\]]+/g) || []).forEach(function(x) {
      var nm = x.slice(1).replace(/#([0-9a-f]{2})/gi, function(_, h) {
        return String.fromCharCode(parseInt(h, 16));
      });
      if (!/^(All|None|Cyan|Magenta|Yellow|Black)$/i.test(nm)) spots[nm] = 1;
    });
    var pageBoxes = {};
    function readBox(dict, name) {
      var m2 = new RegExp("/" + name + "\\s*(\\[[^\\]]*\\]|\\d+\\s+\\d+\\s+R\\b)").exec(dict);
      if (!m2) return null;
      var value = deref(m2[1]).trim();
      if (!/^\[[^\]]+\]$/.test(value)) return null;
      var a = value.slice(1, -1).trim().split(/\s+/).map(Number);
      if (a.length !== 4 || !a.every(Number.isFinite)) return null;
      return [Math.min(a[0], a[2]), Math.min(a[1], a[3]), Math.max(a[0], a[2]), Math.max(a[1], a[3])];
    }
    live.forEach(function(id) {
      var d2 = objs[id].dict;
      if (!/\/Type\s*\/Page\b/.test(d2)) return;
      var md = readBox(d2, "MediaBox"), parent = d2;
      for (var depth = 0; !md && depth < 32; depth++) {
        var ref = /\/Parent\s+(\d+)\s+\d+\s+R\b/.exec(parent);
        if (!ref || !objs[ref[1]]) break;
        parent = objs[ref[1]].dict;
        md = readBox(parent, "MediaBox");
      }
      pageBoxes[id] = { trim: readBox(d2, "TrimBox"), bleed: readBox(d2, "BleedBox"), media: md };
    });
    var box = function(name) {
      var out = {}, m2, re2 = new RegExp("\\/" + name + "\\s*\\[\\s*(-?[\\d.]+)\\s+(-?[\\d.]+)\\s+(-?[\\d.]+)\\s+(-?[\\d.]+)\\s*\\]", "g"), bd = dicts.join("\n");
      while (m2 = re2.exec(bd)) out[[+m2[1], +m2[2], +m2[3], +m2[4]].join(" ")] = 1;
      var k = Object.keys(out);
      return k.length === 1 ? k[0].split(" ").map(Number) : k.length ? "mixed" : null;
    };
    return {
      encrypted: /\/Encrypt\s*(<<|\d)/.test(s.replace(/stream\r?\n[\s\S]*?endstream/g, " ")),
      pageBoxes,
      trim: box("TrimBox"),
      bleedBox: box("BleedBox"),
      media: box("MediaBox"),
      images,
      softSizes,
      whiteOP,
      maxInk,
      spots: Object.keys(spots),
      undecoded,
      rgb: rgbUse || rgbOps > 0,
      cmyk: /\/DeviceCMYK\b|\/CS\s*\/CMYK\b/.test(body) || cmykOps > 0 || iccCMYK > 0
    };
  }
  function mul(m, n) {
    return [m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3], m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3], m[4] * n[0] + m[5] * n[2] + n[4], m[4] * n[1] + m[5] * n[3] + n[5]];
  }
  function sizeFit(w, h, spec) {
    var L = Math.max(w, h), S = Math.min(w, h), tl = Math.max(spec.trim[0], spec.trim[1]), ts = Math.min(spec.trim[0], spec.trim[1]);
    var bl = (L - tl) / 2, bs = (S - ts) / 2, b = (bl + bs) / 2;
    if (Math.abs(bl - bs) > TOL) return { kind: "shape", b };
    if (Math.abs(b) <= TOL) return { kind: "nobleed", b: 0 };
    for (var i = 0; i < spec.bleeds.length; i++) if (Math.abs(b - spec.bleeds[i]) <= TOL) return { kind: "ok", b };
    var bmax = spec.bleeds[spec.bleeds.length - 1];
    if (b < spec.bleeds[0] && Math.abs(b - 3 / 25.4) <= TOL) return { kind: "between", b };
    if (b > spec.bleeds[0] && b < bmax) return { kind: "between", b };
    if (b > bmax && b <= 0.3) return { kind: "big", b };
    if (b < 0) return { kind: "small", b };
    return { kind: b < spec.bleeds[0] ? "thin" : "odd", b };
  }
  var want = function(spec) {
    return spec.bleeds.map(function(b) {
      return num(spec.trim[0] + 2 * b) + '" x ' + num(spec.trim[1] + 2 * b) + '"';
    }).join(" or ");
  };
  var RES = 200;
  function inkFrac(ctx, x, y, w, h, lim) {
    x = Math.max(0, Math.round(x));
    y = Math.max(0, Math.round(y));
    w = Math.max(1, Math.round(w));
    h = Math.max(1, Math.round(h));
    lim = lim || 242;
    var d = ctx.getImageData(x, y, w, h).data, ink = 0;
    for (var i = 0; i < d.length; i += 4) if (d[i] < lim || d[i + 1] < lim || d[i + 2] < lim) ink++;
    return ink / (d.length / 4);
  }
  function edgeCheck(ctx, W, H, bpx) {
    if (bpx < 3) return [];
    var bw = Math.max(2, Math.floor(bpx) - 1), e = 2, out = [];
    var sides = {
      top: [[bpx, 0, W - 2 * bpx, e], [bpx, bpx + 1, W - 2 * bpx, bw]],
      bottom: [[bpx, H - e, W - 2 * bpx, e], [bpx, H - bpx - 1 - bw, W - 2 * bpx, bw]],
      left: [[0, bpx, e, H - 2 * bpx], [bpx + 1, bpx, bw, H - 2 * bpx]],
      right: [[W - e, bpx, e, H - 2 * bpx], [W - bpx - 1 - bw, bpx, bw, H - 2 * bpx]]
    };
    Object.keys(sides).forEach(function(k) {
      var o = inkFrac.apply(null, [ctx].concat(sides[k][0])), n = inkFrac.apply(null, [ctx].concat(sides[k][1]));
      if (n > 0.6 && o < 0.15) out.push(k);
    });
    return out;
  }
  function periodic(ts, min) {
    var c = [], g = [];
    ts.forEach(function(t, i2) {
      if (!i2 || t - ts[i2 - 1] > 2) c.push([t, t]);
      else c[c.length - 1][1] = t;
    });
    if (c.length < (min || 6)) return false;
    for (var i = 1; i < c.length; i++) g.push((c[i][0] + c[i][1]) / 2 - (c[i - 1][0] + c[i - 1][1]) / 2);
    var m = g.reduce(function(a, b) {
      return a + b;
    }, 0) / g.length, sd = Math.sqrt(g.reduce(function(a, b) {
      return a + (b - m) * (b - m);
    }, 0) / g.length);
    return sd / m < 0.2;
  }
  function safeCheck(ctx, W, H, bpx, spx, cpx, skip, photos) {
    var out = [];
    out.unmeasured = [];
    out.quiet = 0;
    out.guides = [];
    out.offPage = [];
    out.borders = [];
    if (bpx < 3) {
      out.unmeasured.push("all edges");
      return out;
    }
    var d = ctx.getImageData(0, 0, W, H).data;
    function px(x, y) {
      x = Math.max(0, Math.min(W - 1, x));
      y = Math.max(0, Math.min(H - 1, y));
      var i = (y * W + x) * 4;
      return [d[i], d[i + 1], d[i + 2]];
    }
    function diff(a, b) {
      return Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));
    }
    var z0 = Math.ceil(bpx) + 1, z1 = Math.floor(bpx + spx) - 1, kc = Math.round(bpx), ks = Math.round(bpx + spx);
    var sm = null;
    function bgShape(x, y, c) {
      if (!sm) {
        var f = Math.min(1, 480 / Math.max(W, H)), sw = Math.max(1, Math.round(W * f)), sh = Math.max(1, Math.round(H * f)), sc = document.createElement("canvas");
        sc.width = sw;
        sc.height = sh;
        var sx2 = sc.getContext("2d", { willReadFrequently: true });
        sx2.drawImage(ctx.canvas, 0, 0, sw, sh);
        var sd = sx2.getImageData(0, 0, sw, sh).data, lb = new Int32Array(sw * sh), edge = [0];
        var sp = function(i) {
          return [sd[i * 4], sd[i * 4 + 1], sd[i * 4 + 2]];
        };
        for (var i0 = 0; i0 < sw * sh; i0++) if (!lb[i0]) {
          var id = edge.length, st = [i0], touch = false;
          edge.push(false);
          lb[i0] = id;
          while (st.length) {
            var i1 = st.pop(), x1 = i1 % sw, y1 = (i1 - x1) / sw, c1 = sp(i1);
            if (x1 === 0 || y1 === 0 || x1 === sw - 1 || y1 === sh - 1) touch = true;
            [x1 > 0 ? i1 - 1 : -1, x1 < sw - 1 ? i1 + 1 : -1, y1 > 0 ? i1 - sw : -1, y1 < sh - 1 ? i1 + sw : -1].forEach(function(i2) {
              if (i2 >= 0 && !lb[i2] && diff(sp(i2), c1) <= 20) {
                lb[i2] = id;
                st.push(i2);
              }
            });
          }
          edge[id] = touch;
        }
        sm = { f, w: sw, h: sh, lb, edge, sp };
      }
      var X = Math.floor(x * sm.f), Y = Math.floor(y * sm.f), best = -1, bd = 25;
      for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) {
        var xx = X + dx, yy = Y + dy;
        if (xx < 0 || yy < 0 || xx >= sm.w || yy >= sm.h) continue;
        var q = yy * sm.w + xx, dq = diff(sm.sp(q), c);
        if (dq < bd) {
          bd = dq;
          best = q;
        }
      }
      return best >= 0 && sm.edge[sm.lb[best]];
    }
    [["top", W, H], ["bottom", W, H], ["left", H, W], ["right", H, W]].forEach(function(e) {
      if (skip.indexOf(e[0]) >= 0) return;
      var inPhoto = new Uint8Array(e[1]);
      (photos || []).forEach(function(b) {
        var past = e[0] === "top" ? b[1] <= bpx + 1 : e[0] === "bottom" ? b[3] >= H - bpx - 1 : e[0] === "left" ? b[0] <= bpx + 1 : b[2] >= W - bpx - 1;
        if (!past) return;
        var a0 = e[0] === "top" || e[0] === "bottom" ? b[0] : b[1], a1 = e[0] === "top" || e[0] === "bottom" ? b[2] : b[3];
        for (var q = Math.max(0, Math.floor(a0)); q < Math.min(e[1], Math.ceil(a1)); q++) inPhoto[q] = 1;
      });
      var len = e[1], depth = e[2], flats = 0, hitAt = [], onCut = 0, onSafe = 0, from = Math.ceil(bpx) + 1 + cpx, to = len - Math.ceil(bpx) - 1 - cpx;
      function at(t2, k2) {
        return e[0] === "top" ? px(t2, k2) : e[0] === "bottom" ? px(t2, depth - 1 - k2) : e[0] === "left" ? px(k2, t2) : px(depth - 1 - k2, t2);
      }
      var Z = z1 + 5, lab = new Int32Array(len * Z), comps = [0];
      function reach(t0, k0, c2) {
        var id0 = lab[t0 * Z + k0];
        if (id0) return comps[id0];
        var id = comps.length, touch = false, st = [t0, k0], n = 0;
        comps.push(false);
        lab[t0 * Z + k0] = id;
        while (st.length && n++ < 3e5) {
          var k1 = st.pop(), t1 = st.pop();
          if (k1 <= 1) touch = true;
          [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(function(dv) {
            var t2 = t1 + dv[0], k2 = k1 + dv[1];
            if (t2 < 0 || t2 >= len || k2 < 0 || k2 >= Z || lab[t2 * Z + k2]) return;
            var c22 = at(t2, k2);
            if (diff(c22, at(t1, k1)) <= 16 && diff(c22, c2) <= 120) {
              lab[t2 * Z + k2] = id;
              st.push(t2, k2);
            }
          });
        }
        comps[id] = touch || n >= 3e5;
        return comps[id];
      }
      function line(k2, ref2) {
        if (diff(at(t, k2 - 4), ref2) > 60 || diff(at(t, k2 + 4), ref2) > 60) return false;
        for (var dk = -1; dk <= 1; dk++) if (diff(at(t, k2 + dk), ref2) > 60) return true;
        return false;
      }
      var runs = [], runAt = -9;
      for (var t = from; t < to; t++) {
        if (inPhoto[t]) continue;
        var ref = at(t, 1), flat = true;
        for (var j = -2; j <= 2 && flat; j++) flat = diff(ref, at(t + j, 1)) <= 24;
        if (!flat) {
          if (t - runAt > 2) runs.push([t, t]);
          else runs[runs.length - 1][1] = t;
          runAt = t;
          continue;
        }
        flats++;
        if (line(kc, ref)) onCut++;
        if (line(ks, ref)) onSafe++;
        for (var k = z0, g = ref; k <= z1; k++) {
          var c = at(t, k);
          if (diff(c, g) > 60) {
            var ki = k;
            for (var kk = Math.max(0, k - 3); kk <= Math.min(k + 6, Z - 1); kk++) if (diff(at(t, kk), g) > diff(at(t, ki), g)) ki = kk;
            var cs = at(t, ki);
            if (reach(t, ki, cs)) break;
            if (bgShape(e[0] === "top" || e[0] === "bottom" ? t : e[0] === "left" ? ki : depth - 1 - ki, e[0] === "left" || e[0] === "right" ? t : e[0] === "top" ? ki : depth - 1 - ki, cs)) {
              g = cs;
              k = ki;
              continue;
            }
            hitAt.push(t);
            break;
          }
        }
      }
      var span = to - from;
      if (span > 0 && (onCut > 0.6 * span || onSafe > 0.6 * span)) out.guides.push(e[0]);
      if (span > 0 && flats < 0.6 * span) {
        out.unmeasured.push(e[0]);
        return;
      }
      if (hitAt.length > 0.6 * flats && out.guides.indexOf(e[0]) < 0) {
        var col = hitAt.map(function(t6) {
          var r6 = at(t6, 1), k6 = z0, w6 = 0, more = false;
          while (k6 <= z1 && diff(at(t6, k6), r6) <= 60) k6++;
          while (k6 + w6 < depth / 2 && diff(at(t6, k6 + w6), r6) > 60) w6++;
          for (var k8 = k6 + 2; k8 < k6 + w6 - 2 && !more; k8++) more = diff(at(t6, k8), at(t6, k6 + 2)) > 40;
          var r7 = at(t6, k6 + w6 + 2);
          for (var k7 = k6 + w6 + 3; k7 <= z1 && !more; k7++) more = diff(at(t6, k7), r7) > 60;
          return { t: t6, k: k6, w: w6, more };
        });
        var med = function(a) {
          a = a.slice().sort(function(x, y) {
            return x - y;
          });
          return a[a.length >> 1];
        };
        var mk = med(col.map(function(c2) {
          return c2.k;
        })), mw = med(col.map(function(c2) {
          return c2.w;
        }));
        var band = col.map(function(c2) {
          return Math.abs(c2.k - mk) <= 1 && Math.abs(c2.w - mw) <= 1 && !c2.more;
        }), idx = [], gaps = 0;
        band.forEach(function(b, i) {
          if (b) idx.push(i);
        });
        for (var g = 1; g < idx.length; g++) if (col[idx[g]].t - col[idx[g - 1]].t > 2) gaps++;
        if (idx.length >= 0.6 * flats && gaps <= 2) {
          var lo = idx[0], hi = idx[idx.length - 1];
          while (lo > 0 && col[lo].t - col[lo - 1].t <= 2 && Math.abs(col[lo - 1].k - col[lo].k) <= 2) band[--lo] = true;
          while (hi < col.length - 1 && col[hi + 1].t - col[hi].t <= 2 && Math.abs(col[hi + 1].k - col[hi].k) <= 2) band[++hi] = true;
          out.borders.push([e[0], mk - bpx]);
          hitAt = hitAt.filter(function(t6, i) {
            return !band[i];
          });
        }
      }
      if (hitAt.length > 0.5 * flats && out.guides.indexOf(e[0]) < 0) {
        var ends = hitAt.filter(function(t5, i) {
          if (i % 4) return false;
          var r5 = at(t5, 1);
          for (var k6 = z0; k6 < z1 + 4 * spx; k6++) if (diff(at(t5, k6), r5) > 60 && diff(at(t5, k6 + 1), r5) <= 24 && diff(at(t5, k6 + 3), r5) <= 24) return true;
          return false;
        }).length;
        if (ends < 0.5 * Math.ceil(hitAt.length / 4)) {
          out.unmeasured.push(e[0]);
          return;
        }
      }
      if (hitAt.length >= 3 && periodic(hitAt, 4)) {
        var cl = hitAt.filter(function(q, i) {
          return !i || q - hitAt[i - 1] > 2;
        }), pitch = (hitAt[hitAt.length - 1] - hitAt[0]) / Math.max(1, cl.length - 1), second = 0;
        hitAt.forEach(function(t3) {
          var r3 = at(t3, 1), segs = 0, was = false, end = Math.min(depth / 2, z0 + 4 * pitch);
          for (var k4 = z0; k4 < end; k4++) {
            var on = diff(at(t3, k4), r3) > 60;
            if (on && !was) segs++;
            was = on;
          }
          if (segs >= 4) second++;
        });
        if (second >= 0.6 * hitAt.length) {
          out.unmeasured.push(e[0]);
          return;
        }
      }
      if (hitAt.length >= 3 && out.guides.indexOf(e[0]) < 0) out.push(e[0]);
      if (runs.length) out.quiet++;
    });
    if (cpx > 0) [[1, 1, "top-left"], [-1, 1, "top-right"], [1, -1, "bottom-left"], [-1, -1, "bottom-right"]].forEach(function(c) {
      var sx = c[0], sy = c[1], ex = sx > 0 ? 0 : W - 1, ey = sy > 0 ? 0 : H - 1, cx = ex + sx * (bpx + cpx), cy = ey + sy * (bpx + cpx);
      var outside = [], hits = 0, n = Math.ceil(bpx + cpx);
      for (var i = 0; i <= n; i++) for (var j = 0; j < 3; j++) outside.push(px(ex + sx * i, ey + sy * j), px(ex + sx * j, ey + sy * i));
      var ref = outside[0], busy = outside.filter(function(p2) {
        return diff(p2, ref) > 24;
      }).length;
      if (busy > 0.1 * outside.length) {
        out.unmeasured.push(c[2] + " corner");
        return;
      }
      for (var a = 0; a <= n; a++) for (var b = 0; b <= n; b++) {
        var x2 = ex + sx * a, y2 = ey + sy * b, din = cpx - Math.hypot(x2 - cx, y2 - cy);
        if (din < 1 || din > spx - 1) continue;
        var p = px(x2, y2);
        if (diff(p, ref) > 60 && !outside.some(function(q) {
          return diff(q, p) <= 40;
        })) hits++;
      }
      if (hits >= 6) out.push(c[2] + " corner");
    });
    return out;
  }
  var pdfLib;
  async function pdfjs() {
    if (pdfLib) return pdfLib;
    pdfLib = await import(new URL(R + "assets/js/pdfjs/pdf.min.mjs?v=2", document.baseURI).href);
    pdfLib.GlobalWorkerOptions.workerSrc = new URL(R + "assets/js/pdfjs/pdf.worker.min.mjs?v=2", document.baseURI).href;
    return pdfLib;
  }
  async function checkPDF(file, spec, add, pages, runState) {
    var lib = await pdfjs(), bytes = new Uint8Array(await file.arrayBuffer());
    var scan = await rawScan(bytes);
    var task = lib.getDocument({
      data: bytes.slice(),
      isEvalSupported: false,
      maxImageSize: -1,
      // -1: big phone photos must still be drawn
      useWasm: false,
      // shortcut: no JPEG 2000 decoder vendored; such images are reported as not previewed, never as a blank page
      standardFontDataUrl: new URL(R + "assets/js/pdfjs/standard_fonts/", document.baseURI).href
    });
    runState.task = task;
    var doc;
    try {
      if (runState.expired) return 0;
      try {
        doc = await task.promise;
      } catch (e) {
        add("fail", e && e.name === "PasswordException" ? file.name + " is password-protected" : "We can't open " + file.name, e && e.name === "PasswordException" ? "We can't open a locked PDF. Save it again from your design app without a password, then upload the new copy." : "It may be damaged or not a real PDF. Open your design in the app you made it in (Canva, Word, PowerPoint…) and save it again as a PDF. Upload the new file.");
        return 0;
      }
      var forms = 0, notes = 0, hiddenLayers = 0, tooClose = 0, unmeasured = [], edgesSkipped = [], quiet = 0, measuredPages = 0, notDrawn = 0, sizeOk = 0;
      var fontsBad = {}, fontsUnk = 0, minDpi = Infinity, lowImg = 0, softLow = 0, n = doc.numPages, BMAX = spec.bleeds[spec.bleeds.length - 1];
      var NOANN = lib.AnnotationMode.DISABLE;
      var noBleedN = 0, noBleedLast = null, blankN = 0, allowed = spec.pageCounts || [spec.sides || 1], CAP = allowed[0] === 0 ? 64 : Math.max(4, Math.max.apply(null, allowed));
      if (!n) {
        add("fail", file.name + ": this PDF has no pages", "In your app, select the pages with your design. Save them together as a new PDF.");
        return;
      }
      if (n > CAP) add(allowed[0] === 0 ? "info" : "fail", allowed[0] === 0 ? file.name + ": we checked only the first " + CAP + " pages" : file.name + ": this PDF has too many pages", allowed[0] === 0 ? "Review the rest of your " + n + " pages before you continue." : "We checked the first " + CAP + " of " + n + ". In your app, save " + allowed.join(" or ") + " page" + (CAP > 1 ? "s" : "") + " in one PDF.");
      if (!spec.trim) add("info", "Size checked by hand", "This size or shape is checked by hand, so we skipped the size, extra edge (bleed) and safe-area checks. The other results below still count. Tick the box below to send it for the hand check.");
      for (var i = 1; i <= Math.min(n, CAP); i++) {
        var page = await doc.getPage(i), v = page.view, uu = page.userUnit || 1, rot = page.rotate % 180 !== 0;
        var pw = (v[2] - v[0]) * uu / PT, ph = (v[3] - v[1]) * uu / PT, w = rot ? ph : pw, h = rot ? pw : ph;
        var label = file.name + (n > 1 ? " page " + i : ""), fit = spec.trim ? sizeFit(w, h, spec) : { kind: "skip", b: 0 }, trimRect = null, bleed = 0, crop = null;
        var boxes = page.ref && scan.pageBoxes[page.ref.num] || {};
        var tb = boxes.trim, bb = boxes.bleed, md = boxes.media;
        var samePage = function(b) {
          return b && [v, md].some(function(p) {
            return p && b.every(function(x, j) {
              return Math.abs(x - p[j]) * uu / PT <= TOL;
            });
          });
        };
        if (samePage(tb)) tb = null;
        var tbFit = spec.trim && tb && sizeFit((tb[2] - tb[0]) * uu / PT, (tb[3] - tb[1]) * uu / PT, spec);
        var mdFit = spec.trim && md && sizeFit((rot ? md[3] - md[1] : md[2] - md[0]) * uu / PT, (rot ? md[2] - md[0] : md[3] - md[1]) * uu / PT, spec);
        var noun = num(spec.trim ? spec.trim[0] : 0) + '" x ' + num(spec.trim ? spec.trim[1] : 0) + '"';
        if (fit.kind === "skip") {
        } else if (fit.kind === "nobleed" && spec.bleed_optional) {
          trimRect = [v[0], v[1], v[2], v[3]];
          var nbLevel = spec.bleed_warn ? "warn" : "info", nbTitle = ": no extra edge (bleed)" + (spec.bleed_warn ? "" : ", optional here"), nbDetail = spec.bleed_warn ? "Your page is exactly the finished size, " + noun + ". This product's file rules ask for " + inch(spec.bleeds[0]) + " extra on every side. If colour or photos run to the edge, stretch the background " + inch(spec.bleeds[0]) + " past each edge so the page is " + want(spec) + ", or a thin white edge may show after cutting." : "Your page is the finished size, " + noun + ", and can print as it is. If colour runs to the edge, stretching the background " + inch(spec.bleeds[0]) + " past each edge (" + want(spec) + ") avoids a thin white line.";
          if (n > 4) {
            noBleedN++;
            noBleedLast = [nbLevel, nbTitle, nbDetail];
          } else add(nbLevel, label + nbTitle, nbDetail);
        } else if (fit.kind === "ok") {
          var inset = fit.b * PT / uu;
          var target = [v[0] + inset, v[1] + inset, v[2] - inset, v[3] - inset];
          var cutBox = tb || target, limit = bb || v;
          var available = Math.min(
            cutBox[0] - Math.max(v[0], limit[0]),
            cutBox[1] - Math.max(v[1], limit[1]),
            Math.min(v[2], limit[2]) - cutBox[2],
            Math.min(v[3], limit[3]) - cutBox[3]
          ) * uu / PT;
          if (tb && (Math.abs(tb[2] - tb[0] - target[2] + target[0]) * uu / PT > TOL || Math.abs(tb[3] - tb[1] - target[3] + target[1]) * uu / PT > TOL))
            add("fail", label + ": wrong cut size (TrimBox)", "The cut size marked in your PDF is " + num((tb[2] - tb[0]) * uu / PT) + '" x ' + num((tb[3] - tb[1]) * uu / PT) + '"; it must be ' + noun + ". Easiest fix: save the page again from your design app at " + want(spec) + " with no crop marks and upload it. (In Acrobat: set the TrimBox to " + noun + ", centred.) Or send it for a free check by hand below.");
          else if (available + TOL < spec.bleeds[0])
            add("fail", label + ": not enough extra edge (bleed)", "At least one edge has less than " + inch(spec.bleeds[0]) + " past the cut. Save the page again from your design app at " + want(spec) + ", with the background stretched to every page edge. (In Acrobat: centre the design and widen the BleedBox.) Or send it for a free check by hand below.");
          else if (tb && tb.some(function(x, j) {
            return Math.abs(x - target[j]) * uu / PT > TOL;
          }))
            add("warn", label + ": cut is off centre (TrimBox)", "The cut marked in your PDF is shifted, so the edges may look uneven. You can continue, or save the page again from your design app at " + want(spec) + " with no crop marks and upload it.");
          else {
            bleed = fit.b;
            if (n > 4) sizeOk++;
            else add("pass", label + ": the page size is right", "Your page is " + num(w) + '" x ' + num(h) + '". It includes ' + inch(Math.min(available, bleed)) + " beyond each edge of the finished " + noun + " print.");
          }
        } else if (fit.kind !== "nobleed" && fit.b > 0 && tbFit && tbFit.kind === "nobleed") {
          trimRect = tb.slice();
          var room = Math.min(tb[0] - v[0], v[2] - tb[2], tb[1] - v[1], v[3] - tb[3]) * uu / PT;
          var tbB = bb ? Math.min(tb[0] - bb[0], bb[2] - tb[2], tb[1] - bb[1], bb[3] - tb[3]) * uu / PT : null;
          if (tbB !== null && tbB + TOL < spec.bleeds[0]) add("fail", label + ": crop marks, not enough extra edge (bleed)", "The cut size is right, but there is less than " + inch(spec.bleeds[0]) + " of extra edge around it. Save again at exactly " + want(spec) + ", background stretched to the page edge, with no crop marks.");
          else {
            bleed = Math.max(0, Math.min(tbB === null ? BMAX : tbB, room, BMAX));
            if (tbB === null) add("warn", label + ": crop marks, extra edge not marked", "Your page (" + num(w) + '" x ' + num(h) + `") has crop marks or a margin, and the PDF doesn't say where the extra edge (bleed) ends, so we checked ` + inch(bleed) + " around the cut. You can continue. Safest: save at exactly " + want(spec) + " with no crop marks.");
            else add("warn", label + ": crop marks around the design", "Your page (" + num(w) + '" x ' + num(h) + '") has the right cut size and ' + inch(Math.min(tbB, BMAX)) + " extra edge (bleed) inside it, so it can print. You can continue, or save at exactly " + want(spec) + " without crop marks.");
            if (bleed) {
              var bu = bleed * PT / uu;
              crop = [tb[0] - bu, tb[1] - bu, tb[2] + bu, tb[3] + bu];
              w = num((tb[2] - tb[0]) * uu / PT + 2 * bleed);
              h = num((tb[3] - tb[1]) * uu / PT + 2 * bleed);
              if (rot) {
                var sw = w;
                w = h;
                h = sw;
              }
            }
          }
        } else if (fit.kind === "nobleed" && mdFit && (mdFit.kind === "ok" || mdFit.kind === "between"))
          add("warn", label + ": extra edge hidden (cropped)", "Your PDF has extra edge (bleed), but the page is cropped to " + num(w) + '" x ' + num(h) + '", so it may not print. You can continue, or save the full page again from your app at ' + want(spec) + ", without cropping.");
        else if (fit.kind === "nobleed") add(spec.hand ? "warn" : "fail", label + ": no extra edge (bleed)", "Your page is exactly the finished size, " + noun + ". This product needs extra edge: make the page " + want(spec) + ", stretch the background and photos to all four edges, then upload the new PDF." + (spec.hand ? " We check this product by hand before printing, so we’ll email you if we need a new file." : ""));
        else if (fit.kind === "thin" && spec.bleed_optional) add("warn", label + ": a thin white edge could show", "You have " + inch(fit.b) + " extra per side. You can use " + noun + " with no extra space or extend the background to " + want(spec) + ".");
        else if (fit.kind === "thin") add("fail", label + ": extra edge too thin (bleed)", "You have " + inch(fit.b) + " per side; it must be at least " + inch(spec.bleeds[0]) + ". Make the page " + want(spec) + " with the background stretched to every edge, then upload it.");
        else if (fit.kind === "between") {
          bleed = fit.b;
          add("warn", label + ": extra edge isn’t a standard width (bleed)", "Your page has " + inch(fit.b) + " extra per side. The printer asks for " + spec.bleeds.map(inch).join(" or ") + ". Save it at " + want(spec) + ", or continue.");
        } else if (fit.kind === "big") {
          bleed = fit.b;
          add("warn", label + ": extra edge is wider than the printer asks for (bleed)", "Your page has " + inch(fit.b) + " extra per side. The printer asks for " + spec.bleeds.map(inch).join(" or ") + ". Save it at " + want(spec) + ", or continue.");
        } else add("fail", label + ": the page doesn’t fit your order", "You chose " + (spec.picked && spec.picked.indexOf(noun) < 0 ? spec.picked + ", printed flat at " + noun : noun) + ". Your page is " + num(w) + '" x ' + num(h) + '". Change the size above or make your page ' + want(spec) + ".");
        if (!trimRect && bleed) {
          var bp = bleed * PT / uu;
          trimRect = [v[0] + bp, v[1] + bp, v[2] - bp, v[3] - bp];
        }
        var ol = await page.getOperatorList({ annotationMode: NOANN }), O = lib.OPS, ctm = [1, 0, 0, 1, 0, 0], stack = [], fids = {}, gs = { f: null, tr: 0 }, visText = 0, pageImgs = 0, photoBoxes = [];
        var weight = 0;
        for (var k = 0; k < ol.fnArray.length; k++) {
          var fn = ol.fnArray[k], a = ol.argsArray[k];
          if (fn === O.constructPath && a) for (var ai = 0; ai < a.length; ai++) {
            var av = a[ai];
            if (av && av.length) {
              weight += av.length;
              if (av[0] && av[0].length) for (var aj = 0; aj < av.length; aj++) weight += av[aj] && av[aj].length || 0;
            }
          }
          if (fn === O.save || fn === O.beginGroup) stack.push([ctm, gs.f, gs.tr]);
          else if (fn === O.paintFormXObjectBegin) {
            stack.push([ctm, gs.f, gs.tr]);
            if (a[0]) ctm = mul(Array.from(a[0]), ctm);
          } else if (fn === O.restore || fn === O.endGroup || fn === O.paintFormXObjectEnd) {
            var st = stack.pop();
            if (st) {
              ctm = st[0];
              gs.f = st[1];
              gs.tr = st[2];
            }
          } else if (fn === O.transform) ctm = mul([a[0], a[1], a[2], a[3], a[4], a[5]], ctm);
          else if (fn === O.setFont) gs.f = a[0];
          else if (fn === O.setTextRenderingMode) gs.tr = a[0];
          else if (fn === O.showText || fn === O.showSpacedText || fn === O.nextLineShowText || fn === O.nextLineSetSpacingShowText) {
            if (gs.tr !== 3 && gs.tr !== 7) {
              visText++;
              if (gs.f) fids[gs.f] = 1;
            }
          } else if (fn === O.paintImageXObject || fn === O.paintInlineImageXObject || fn === O.paintImageXObjectRepeat || fn === O.paintImageMaskXObject || fn === O.paintImageMaskXObjectRepeat) {
            var rep = fn === O.paintImageXObjectRepeat || fn === O.paintImageMaskXObjectRepeat, iw, ih, kx = rep ? a[1] : 1, ky = rep ? a[2] : 1;
            if (fn === O.paintInlineImageXObject || fn === O.paintImageMaskXObject || fn === O.paintImageMaskXObjectRepeat) {
              iw = a[0] && a[0].width;
              ih = a[0] && a[0].height;
            } else if (rep) {
              try {
                var im = page.objs.get(a[0]);
                iw = im && im.width;
                ih = im && im.height;
              } catch (e) {
              }
            } else {
              iw = a[1];
              ih = a[2];
            }
            var sx = Math.hypot(ctm[0], ctm[1]) * kx * uu / PT, sy = Math.hypot(ctm[2], ctm[3]) * ky * uu / PT;
            if (iw && ih) pageImgs++;
            if (iw && ih && (fn === O.paintImageXObject || fn === O.paintInlineImageXObject || rep && fn === O.paintImageXObjectRepeat)) {
              var qx = [0, 1, 0, 1].map(function(u, j) {
                return ctm[0] * u * kx + ctm[2] * (j > 1 ? ky : 0) + ctm[4];
              }), qy = [0, 1, 0, 1].map(function(u, j) {
                return ctm[1] * u * kx + ctm[3] * (j > 1 ? ky : 0) + ctm[5];
              });
              photoBoxes.push([Math.min.apply(null, qx), Math.min.apply(null, qy), Math.max.apply(null, qx), Math.max.apply(null, qy)]);
            }
            if (iw && ih && Math.min(iw, ih) >= 4 && sx > 0.05 && sy > 0.05) {
              var dpi = Math.min(iw / sx, ih / sy);
              if (scan.softSizes && scan.softSizes[iw + "x" + ih] && Math.min(iw, ih) < 64) {
                if (dpi < spec.min_dpi - 0.05) softLow++;
              } else {
                if (dpi < minDpi) minDpi = dpi;
                if (dpi < spec.min_dpi - 0.05) lowImg++;
              }
            }
          }
        }
        (await page.getAnnotations()).forEach(function(an) {
          if (an.subtype === "Widget") forms++;
          else if (an.subtype !== "Link" && an.subtype !== "Popup") notes++;
        });
        var tc = visText ? await page.getTextContent() : { items: [] }, words = "", near = [], cut = [], cand = [], offEdge = [], textBusy = [];
        tc.items.forEach(function(it) {
          if (!it.str || !it.str.trim()) return;
          words += " " + it.str;
          if (!trimRect) return;
          var t = it.transform, slug = crop || v, ul = Math.hypot(t[0], t[1]) || 1, vl = Math.hypot(t[2], t[3]) || 1, hgt = it.height || vl;
          var ux = t[0] / ul * it.width, uy = t[1] / ul * it.width, vx = t[2] / vl * hgt, vy = t[3] / vl * hgt, xs = [], ys = [];
          [0, 1].forEach(function(a2) {
            [-0.3, 1].forEach(function(b2) {
              xs.push(t[4] + ux * a2 + vx * b2);
              ys.push(t[5] + uy * a2 + vy * b2);
            });
          });
          var dd = Math.min(Math.min.apply(null, xs) - trimRect[0], trimRect[2] - Math.max.apply(null, xs), Math.min.apply(null, ys) - trimRect[1], trimRect[3] - Math.max.apply(null, ys)) * uu / PT;
          if (spec.corners && spec.corner_radius > 0) {
            var rr = spec.corner_radius * PT / uu;
            xs.forEach(function(x, j) {
              var y = ys[j], cx = x < trimRect[0] + rr ? trimRect[0] + rr : x > trimRect[2] - rr ? trimRect[2] - rr : null, cy = y < trimRect[1] + rr ? trimRect[1] + rr : y > trimRect[3] - rr ? trimRect[3] - rr : null;
              if (cx !== null && cy !== null) dd = Math.min(dd, (rr - Math.hypot(x - cx, y - cy)) * uu / PT);
            });
          }
          var snip = '"' + it.str.trim().slice(0, 30) + '"';
          var bx = [Math.min.apply(null, xs), Math.min.apply(null, ys), Math.max.apply(null, xs), Math.max.apply(null, ys)];
          if (bx[2] < slug[0] || bx[0] > slug[2] || bx[3] < slug[1] || bx[1] > slug[3]) return;
          if (dd < spec.safety) cand.push([snip, bx]);
        });
        var guides = (words.match(/\b(safety line|cut line|bleed line|trim line|safe area|bleed area|safe zone)\b/gi) || []).map(function(x) {
          return x.toLowerCase();
        });
        if (/delete this (layer|template)|end of bleed/i.test(words) || guides.filter(function(x, j) {
          return guides.indexOf(x) === j;
        }).length >= 2)
          add("fail", label + ": template guides would print", "Words from a template (like “cut line” or “safety line”) are still in your design. Delete the template's guide text and lines, then save a new PDF.");
        Object.keys(fids).forEach(function(fid) {
          var f = null;
          try {
            if (page.commonObjs.has(fid)) f = page.commonObjs.get(fid);
          } catch (e) {
          }
          if (!f) fontsUnk++;
          else if (f.missingFile) fontsBad[String(f.loadedName || f.name || "unnamed font").replace(/^[A-Z]{6}\+/, "")] = 1;
        });
        var res = Math.min(RES, Math.sqrt(2e7 / Math.max(1, pw * ph)));
        var vp = page.getViewport({ scale: res / PT }), cv = document.createElement("canvas");
        cv.width = Math.ceil(vp.width);
        cv.height = Math.ceil(vp.height);
        var ctx = cv.getContext("2d", { willReadFrequently: true });
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, cv.width, cv.height);
        if (weight > 2e6) {
          add("info", label + ": too complex to preview", "We skipped the picture checks for this page. The other results still count. We'll look at this page by hand before we send your proof (a picture of your print to approve).");
          continue;
        }
        try {
          var drawing = page.render({ canvas: cv, canvasContext: ctx, viewport: vp, annotationMode: NOANN });
          await drawing.promise;
        } catch (e) {
          add("info", label + ": we couldn’t show this page", "We skipped the picture checks. Open the PDF to review this page yourself. The other results still count.");
          continue;
        }
        var cv0 = cv, ctx0 = ctx;
        if (crop) {
          var T = vp.transform, r4 = [T[0] * crop[0] + T[2] * crop[1] + T[4], T[1] * crop[0] + T[3] * crop[1] + T[5], T[0] * crop[2] + T[2] * crop[3] + T[4], T[1] * crop[2] + T[3] * crop[3] + T[5]], x0 = Math.round(Math.min(r4[0], r4[2])), y0 = Math.round(Math.min(r4[1], r4[3]));
          var cc = document.createElement("canvas");
          cc.width = Math.round(Math.abs(r4[2] - r4[0]));
          cc.height = Math.round(Math.abs(r4[3] - r4[1]));
          var c2 = cc.getContext("2d", { willReadFrequently: true });
          c2.drawImage(cv, -x0, -y0);
          cv = cc;
          ctx = c2;
        }
        var T2 = vp.transform, det = T2[0] * T2[3] - T2[1] * T2[2];
        var toPage = function(X, Y) {
          var x = X - T2[4], y = Y - T2[5];
          return [(T2[3] * x - T2[2] * y) / det, (-T2[1] * x + T2[0] * y) / det];
        };
        cand.forEach(function(it) {
          var b4 = it[1], xa = T2[0] * b4[0] + T2[2] * b4[1] + T2[4], ya = T2[1] * b4[0] + T2[3] * b4[1] + T2[5], xb = T2[0] * b4[2] + T2[2] * b4[3] + T2[4], yb = T2[1] * b4[2] + T2[3] * b4[3] + T2[5];
          var X0 = Math.max(0, Math.floor(Math.min(xa, xb)) - 2), Y0 = Math.max(0, Math.floor(Math.min(ya, yb)) - 2), X1 = Math.min(cv0.width, Math.ceil(Math.max(xa, xb)) + 2), Y1 = Math.min(cv0.height, Math.ceil(Math.max(ya, yb)) + 2);
          if (X1 - X0 < 2 || Y1 - Y0 < 2) return;
          var W2 = X1 - X0, dz = ctx0.getImageData(X0, Y0, W2, Y1 - Y0).data, cnt = {}, bgk = null, best = 0;
          for (var q = 0; q < dz.length; q += 4) {
            var key = (dz[q] >> 4) + "," + (dz[q + 1] >> 4) + "," + (dz[q + 2] >> 4);
            cnt[key] = (cnt[key] || 0) + 1;
            if (cnt[key] > best) {
              best = cnt[key];
              bgk = q;
            }
          }
          var mx0 = Infinity, my0 = Infinity, mx1 = -1, my1 = -1;
          for (var q2 = 0; q2 < dz.length; q2 += 4) if (Math.max(Math.abs(dz[q2] - dz[bgk]), Math.abs(dz[q2 + 1] - dz[bgk + 1]), Math.abs(dz[q2 + 2] - dz[bgk + 2])) > 40) {
            var px2 = q2 / 4 % W2, py2 = Math.floor(q2 / 4 / W2);
            mx0 = Math.min(mx0, px2);
            mx1 = Math.max(mx1, px2);
            my0 = Math.min(my0, py2);
            my1 = Math.max(my1, py2);
          }
          if (mx1 < 0) return;
          var W3 = W2, H3 = Y1 - Y0, ring = 0, busy3 = 0, inkAt = function(q3) {
            return Math.max(Math.abs(dz[q3] - dz[bgk]), Math.abs(dz[q3 + 1] - dz[bgk + 1]), Math.abs(dz[q3 + 2] - dz[bgk + 2])) > 40;
          };
          var sides = [];
          if (Y0 > 1) sides.push(function(n2) {
            return n2 < W3 ? n2 * 4 : -1;
          });
          if (Y1 < cv0.height - 1) sides.push(function(n2) {
            return n2 < W3 ? ((H3 - 1) * W3 + n2) * 4 : -1;
          });
          if (X0 > 1) sides.push(function(n2) {
            return n2 < H3 ? n2 * W3 * 4 : -1;
          });
          if (X1 < cv0.width - 1) sides.push(function(n2) {
            return n2 < H3 ? (n2 * W3 + W3 - 1) * 4 : -1;
          });
          sides.forEach(function(sd) {
            for (var n3 = 0; ; n3++) {
              var q3 = sd(n3);
              if (q3 < 0) break;
              ring++;
              if (inkAt(q3)) busy3++;
            }
          });
          if (ring && busy3 > 0.25 * ring) {
            textBusy.push(it[0]);
            return;
          }
          var big = Math.min(mx1 - mx0, my1 - my0) / res >= 0.4;
          if (X0 + mx0 <= 1 || Y0 + my0 <= 1 || X0 + mx1 >= cv0.width - 2 || Y0 + my1 >= cv0.height - 2) {
            (big ? offEdge : cut).push(it[0]);
            return;
          }
          var pA = toPage(X0 + mx0, Y0 + my0), pB = toPage(X0 + mx1 + 1, Y0 + my1 + 1), ix = [Math.min(pA[0], pB[0]), Math.max(pA[0], pB[0])], iy = [Math.min(pA[1], pB[1]), Math.max(pA[1], pB[1])];
          var d3 = Math.min(ix[0] - trimRect[0], trimRect[2] - ix[1], iy[0] - trimRect[1], trimRect[3] - iy[1]) * uu / PT;
          if (spec.corners) {
            var rr3 = spec.corner_radius * PT / uu;
            [[ix[0], iy[0]], [ix[0], iy[1]], [ix[1], iy[0]], [ix[1], iy[1]]].forEach(function(c) {
              var ccx = c[0] < trimRect[0] + rr3 ? trimRect[0] + rr3 : c[0] > trimRect[2] - rr3 ? trimRect[2] - rr3 : null, ccy = c[1] < trimRect[1] + rr3 ? trimRect[1] + rr3 : c[1] > trimRect[3] - rr3 ? trimRect[3] - rr3 : null;
              if (ccx !== null && ccy !== null) d3 = Math.min(d3, (rr3 - Math.hypot(c[0] - ccx, c[1] - ccy)) * uu / PT);
            });
          }
          if (d3 < -1 / res) (big ? offEdge : cut).push(it[0]);
          else if (d3 < spec.safety - 1.5 / res) near.push(it[0]);
        });
        if (cut.length) add("fail", label + ": words will be cut off", "Move " + cut.slice(0, 4).join(", ") + (spec.safety ? " at least " + inch(spec.safety) : "") + " in from the edge of the finished print.");
        if (near.length) add("warn", label + ": some words may get cut off", "Move " + near.slice(0, 4).join(", ") + " at least " + inch(spec.safety) + " in from the cut edge in your design.");
        if (offEdge.length) add("warn", label + ": lettering crosses the cut", "If you meant to crop " + offEdge.slice(0, 4).join(", ") + ", you can continue. Otherwise, move the letters" + (spec.safety ? " at least " + inch(spec.safety) : "") + " in from the edge.");
        if (cut.length || near.length || offEdge.length) tooClose++;
        if (textBusy.length) unmeasured.push(label + " text over a photo or pattern: " + textBusy.slice(0, 3).join(", "));
        if (!crop && md && Math.abs(md[2] - md[0] - (v[2] - v[0])) + Math.abs(md[3] - md[1] - (v[3] - v[1])) > 1 && fit.kind !== "nobleed")
          add("info", label + ": part of this page is hidden", "We checked only " + num(w) + '" x ' + num(h) + '" of ' + num((md[2] - md[0]) * uu / PT) + '" x ' + num((md[3] - md[1]) * uu / PT) + '". Open the original and save the whole page if anything is missing.');
        var bpx = bleed * res;
        if (!visText && inkFrac(ctx, bpx, bpx, cv.width - 2 * bpx, cv.height - 2 * bpx, 255) * (cv.width - 2 * bpx) * (cv.height - 2 * bpx) < 4) {
          if (pageImgs) notDrawn++;
          else if (allowed[0] === 0 || Math.max.apply(null, allowed) > 2) {
            blankN++;
            add("info", label + ": this page is blank", "Fine if you meant it (for example a blank inside cover). If not, add your design to this page and save the PDF again.");
          } else add("fail", label + ": this page looks blank", "In your app, select the page with your design and save it as a PDF.");
        } else if (trimRect && !(bpx && spec.safety * res >= 8)) edgesSkipped.push(label + (!spec.safety ? " (no safety margin published for this product)" : bpx ? " (page too large to measure this finely)" : " (no bleed)"));
        else if (bpx) {
          var bad = edgeCheck(ctx, cv.width, cv.height, bpx);
          measuredPages++;
          if (!cut.length && !near.length && !offEdge.length) {
            var ox = crop ? x0 : 0, oy = crop ? y0 : 0, photos = photoBoxes.map(function(b) {
              var p1 = vp.convertToViewportPoint(b[0], b[1]), p2 = vp.convertToViewportPoint(b[2], b[3]);
              return [Math.min(p1[0], p2[0]) - ox, Math.min(p1[1], p2[1]) - oy, Math.max(p1[0], p2[0]) - ox, Math.max(p1[1], p2[1]) - oy];
            });
            var close = safeCheck(ctx, cv.width, cv.height, bpx, spec.safety * res, spec.corners && spec.corner_radius > 0 ? spec.corner_radius * res : 0, bad, photos);
            if (close.length) {
              tooClose++;
              add("warn", label + ": text or logos could get cut off", "Near the " + close.join(" and ") + " edge" + (close.length > 1 ? "s" : "") + ", move text and logos at least " + inch(spec.safety) + " inside the cut edge. Stretch backgrounds to the page edge.");
            }
            if (close.offPage.length) add("warn", label + ": part of the design is cut off", "Check " + close.offPage.join(", ") + ". Move text or logos inside the green line. Patterns can run off the edge.");
            if (close.guides.length) add("warn", label + ": a line may print unevenly", "Check " + close.guides.join(", ") + ". Delete any leftover guide line. If it’s a border, move it farther inside the cut edge.");
            var tight = close.borders.filter(function(b) {
              return b[1] / res < 0.0625;
            });
            if (tight.length) add("warn", label + ": a border could get cut off", "Your border is only " + inch(Math.max(0, Math.min.apply(null, tight.map(function(b) {
              return b[1];
            })) / res)) + " from the " + tight.map(function(b) {
              return b[0];
            }).join(" and ") + " cut edge" + (tight.length > 1 ? "s" : "") + ". Cutting can shift slightly, so part of it may be trimmed off. Move it at least " + inch(spec.safety) + " in, or continue if that’s fine.");
            if (close.unmeasured.length) unmeasured.push((n > 1 ? "page " + i + " " : "") + close.unmeasured.join(", "));
            quiet += close.quiet;
          }
          if (bad.length) add("warn", label + ": a thin white line could show", "Along the " + bad.join(" and ") + " edge" + (bad.length > 1 ? "s" : "") + ", stretch the background all the way to the page edge in your design app.");
        }
        var sc = Math.min(1, 900 / Math.max(cv.width, cv.height));
        if (sc < 1) {
          var th = document.createElement("canvas");
          th.width = Math.round(cv.width * sc);
          th.height = Math.round(cv.height * sc);
          th.getContext("2d").drawImage(cv, 0, 0, th.width, th.height);
          cv = th;
        }
        pages.push({ label, canvas: cv, bleed, w, h, res: res * sc });
      }
      if (noBleedN) add(noBleedLast[0], file.name + noBleedLast[1] + " on " + noBleedN + " of " + Math.min(n, CAP) + " pages", noBleedLast[2]);
      if (blankN && blankN === Math.min(n, CAP)) add("fail", file.name + ": every page looks blank", "In your app, select the pages with your design and save them as one PDF.");
      if (sizeOk) add("pass", file.name + ": " + sizeOk + " of " + Math.min(n, CAP) + " pages are the right size", "These pages have extra edge (bleed) on every side of your " + noun + " print.");
      if (notDrawn) add("info", "Some pictures can't be previewed", "We couldn't display some images (an uncommon format), so we skipped the picture checks. This doesn't affect printing. Open your PDF to check those pictures yourself.");
      if (unmeasured.length) {
      } else if (!tooClose && !quiet && !edgesSkipped.length && measuredPages === Math.min(n, CAP) && !(spec.corners && !(spec.corner_radius > 0))) add("pass", "Text and logos have room", "They sit at least " + inch(spec.safety) + " inside the cut edge.");
      try {
        var occ = await doc.getOptionalContentConfig({ intent: "print" });
        for (var og of occ) if (og[1] && og[1].visible === false) hiddenLayers++;
      } catch (e) {
      }
      if (forms) add("fail", "Your PDF has fill-in boxes (form fields)", "We found " + forms + " fill-in box" + (forms > 1 ? "es" : "") + "; they can print wrongly. Save the PDF again from your design app without fill-in boxes, or send it for a free check by hand below.");
      if (notes) add("fail", "Comments or stamps would print", "We found " + notes + " comment" + (notes > 1 ? "s" : "") + ", stamp" + (notes > 1 ? "s" : "") + " or markup" + (notes > 1 ? "s" : "") + ". Delete them in your PDF app, or save the PDF again from your design app, then upload the new copy.");
      if (hiddenLayers) add("fail", "Hidden parts could print", "Your file has " + hiddenLayers + " hidden layer" + (hiddenLayers > 1 ? "s" : "") + ". Delete them in your design app before saving a new PDF.");
      var fb = Object.keys(fontsBad);
      if (fb.length) add("fail", "Fonts missing: your lettering would change", "These fonts aren't included: " + fb.slice(0, 5).join(", ") + ". Save the PDF again with fonts included (embed fonts) or the words turned into shapes (outlines). Or send it for a free check by hand below.");
      else if (fontsUnk) add("info", "We couldn’t check every font", "We couldn’t read " + fontsUnk + " font" + (fontsUnk > 1 ? "s" : "") + ". When saving, include every font (embed fonts) or turn the words into shapes (outlines).");
      else add("pass", "Your lettering is included", "The PDF includes the fonts or keeps the letters as shapes.");
      if (minDpi === Infinity && !softLow && scan.images > 0) add("info", "We couldn’t check picture sharpness", "Check the original pictures at print size. Use at least " + spec.min_dpi + " dots per inch (dpi).");
      else if (minDpi === Infinity && !softLow) add("pass", "No pixel images found", "We found no photos or other images made of dots. Shapes drawn with lines stay sharp as you enlarge them.");
      else if (minDpi !== Infinity && minDpi < spec.blurry_dpi - 0.05) add("fail", "A picture will look blurry or blocky (" + shownDpi(minDpi) + " dpi)", "At print size it has " + shownDpi(minDpi) + " dots per inch (dpi). Replace it with a clearer original that has at least " + spec.min_dpi + " at that size.");
      else if (!lowImg && softLow) add("info", "Small shadows or glows are low resolution", "That’s normal for soft shadows and glows and prints fine.");
      else if (lowImg) add("warn", "Some pictures may look a little soft" + (minDpi !== Infinity ? " (" + shownDpi(minDpi) + " dpi)" : ""), lowImg + softLow + " picture" + (lowImg + softLow > 1 ? "s are" : " is") + " below " + spec.min_dpi + " dots per inch (dpi) at print size. You can continue, or swap in larger originals." + (softLow ? " Small soft shadows and glows are usually fine." : ""));
      else add("pass", "Your pictures have enough detail", "At print size, the lowest count is " + shownDpi(minDpi) + " dots per inch (dpi). Your target is " + spec.min_dpi + ".");
      if (scan.whiteOP) add("warn", "White parts will disappear (overprint)", "Some white parts are set to print over other colours, so they vanish when printed. In the app that made the file (usually Illustrator or InDesign), turn off overprint for those white parts and save again. Or continue and accept this.");
      if (scan.maxInk > 3.4) add("warn", "Heavy ink could smudge or stick", "You have " + Math.round(scan.maxInk * 100) + "% ink, above 340%. For large black areas use this mix (C30 M20 Y20 K100). For black text use black alone (K100).");
      if (scan.encrypted) add("warn", file.name + " is locked (security settings)", "Our print system may refuse it, and we couldn't check its colours. Save the PDF again from your design app with no password or security, then upload it. Or continue and accept this.");
      else if (scan.rgb) add("info", "We’ll convert your colours for print (RGB)", "Your file uses screen colours (RGB). We convert them to print colours (CMYK), so very bright blues, greens and oranges can print a little duller. Save in print colours if you want full control.");
      else if (scan.cmyk && !scan.undecoded) add("pass", "We found print colours", "We found no screen colours (RGB) in the parts we checked.");
      else if (scan.cmyk) {
      }
      if (scan.spots.length) add("info", "Special colours print as the closest mix", "We print " + scan.spots.slice(0, 4).join(", ") + " with the closest print mix (CMYK), so an exact ink colour (like Pantone) can look slightly different.");
      return n;
    } finally {
      runState.task = null;
      if (!task.destroyed) await task.destroy();
    }
  }
  async function check(files, spec, runState) {
    runState = runState || {};
    var items = [], pages = [], pageCount = 0;
    var add = function(level, title, detail) {
      items.push({ level, title, detail });
    };
    files = Array.prototype.slice.call(files);
    if (!files.length) return { items, pages };
    var BIG = 50 * 1024 * 1024, tooBig = files.some(function(f2) {
      return f2.size > BIG;
    });
    if (spec.any_file) {
      files.forEach(function(f2) {
        if (f2.size > BIG) add("fail", f2.name + " is over 50 MB", "Files over 50 MB can't be uploaded. Leave this file out, finish your order, then email the file to rs@reliable-sources.ca after ordering. We check it by hand before printing. Or save a smaller file (pictures only need " + spec.min_dpi + " dots per inch at print size) and check that instead.");
      });
      if (spec.picture_warn && files.some(function(f2) {
        return /\.(png|jpe?g)$/i.test(f2.name) || /^image\/(png|jpeg)$/.test(f2.type);
      }))
        add("warn", "Your logo is a picture, not a vector file", spec.picture_warn);
      add("info", "We'll check your design by hand", spec.hand_only + " We'll email you a proof (a picture of your print) to approve before we make anything.");
      return { items, pages, hand: true, tooBig };
    }
    if (files.length > 1) add("fail", "Use one PDF for this item", "You chose " + files.length + " files. Put all pages in one document and save as PDF. For two sides, put the front first.");
    for (var i = 0; i < files.length; i++) {
      var f = files[i], ext = (f.name.split(".").pop() || "").toLowerCase();
      if (ext !== "pdf" && f.type !== "application/pdf") {
        add("fail", f.name + ": we need a PDF", "In Canva, choose Download, then PDF Print. In Word or PowerPoint, save as PDF. Upload the new file.");
        continue;
      }
      if (f.size > BIG) {
        add("fail", f.name + " is over 50 MB", "Files over 50 MB can't be uploaded. Leave this file out, finish your order, then email the file to rs@reliable-sources.ca after ordering. We check it by hand before printing. Or save a smaller file (pictures only need " + spec.min_dpi + " dots per inch at print size) and check that instead.");
        continue;
      }
      if (runState.expired) break;
      pageCount += await checkPDF(f, spec, add, pages, runState) || 0;
    }
    var sides = spec.sides, allowed = spec.pageCounts || [sides];
    if (pageCount) {
      if (allowed[0] !== 0 && allowed.indexOf(pageCount) < 0) {
        var needP = allowed.join(" or ");
        var byOpts = spec.pageCounts && (!spec.sidesField || allowed.length > 1);
        add("fail", byOpts ? "We found " + pageCount + " page" + (pageCount > 1 ? "s" : "") + " and need " + needP : sides === 2 ? "Your two-sided order needs two pages" : "Your one-sided order needs one page", byOpts ? "Save " + needP + " page" + (needP === "1" ? "" : "s") + " in one PDF" + (spec.pagesNote ? " (" + spec.pagesNote + ")" : "") + (spec.pagesByOption ? " or change your options above." : ".") : sides === 2 ? "Save one PDF with the front first and the back second" + (pageCount > 2 ? ", and nothing else." : ", or switch to 1-sided.") : "Your file has " + pageCount + " pages. Save just the front. For front and back, choose two sides and save only those two pages.");
        if (spec.sidesField && allowed.length === 1 && pageCount <= 2) items[items.length - 1].fix = { field: spec.sidesField, val: pageCount === 2 ? "2-sided" : "1-sided", label: "Switch to " + (pageCount === 2 ? "2-sided" : "1-sided") };
      } else if (allowed[0] !== 0) add("pass", "The page count is right", pageCount + " page" + (pageCount > 1 ? "s match" : " matches") + " your order." + (pageCount === 2 && allowed.length === 1 && sides === 2 ? " Front (page 1) and back (page 2)." : ""));
      if (pages.length > 1 && pages.some(function(p) {
        return Math.abs(p.w - pages[0].w) > TOL || Math.abs(p.h - pages[0].h) > TOL;
      })) {
        var orient = pages.map(function(p) {
          return p.w > p.h;
        });
        if (orient.some(function(o) {
          return o !== orient[0];
        }) && pages.every(function(p) {
          return p.bleed;
        })) add("warn", "One side is turned", "One side is tall and the other is wide. If that’s intentional, continue. Otherwise, rotate one page in your app.");
        else add("fail", "The pages are different sizes", "In your app, set every page to the same size" + (spec.trim ? " (" + want(spec) + ")" : "") + ". Save one PDF.");
      }
    }
    if (spec.hand) add("info", "We’ll check this by hand before printing", spec.hand + " If there’s a problem, we’ll email you. Send a new file free or ask us to fix it for $15.");
    if (spec.corners) add("info", "The corners will be rounded", "Keep text and logos away from the corners." + (spec.corner_radius > 0 ? " Each curve has a radius of " + inch(spec.corner_radius) + (pages.some(function(p) {
      return p.bleed;
    }) ? " (shown in the preview)" : "") + "." : ""));
    var rank = { fail: 0, warn: 1, info: 2, pass: 3 };
    items.sort(function(a, b) {
      return rank[a.level] - rank[b.level];
    });
    return { items, pages, hand: !!spec.hand, tooBig };
  }
  function preview(p, spec) {
    var src = p.canvas, cv = document.createElement("canvas");
    cv.width = src.width;
    cv.height = src.height;
    var rs = p.res || 100, c = cv.getContext("2d"), b = p.bleed * rs, s = (p.bleed + spec.safety) * rs;
    c.drawImage(src, 0, 0);
    if (p.bleed) {
      c.fillStyle = "rgba(43,108,176,.18)";
      c.fillRect(0, 0, cv.width, b);
      c.fillRect(0, cv.height - b, cv.width, b);
      c.fillRect(0, b, b, cv.height - 2 * b);
      c.fillRect(cv.width - b, b, b, cv.height - 2 * b);
      c.lineWidth = 1.5 * rs / 100;
      c.strokeStyle = "#d62828";
      if (spec.corners) {
        var r = spec.corner_radius * rs;
        c.beginPath();
        c.roundRect(b, b, cv.width - 2 * b, cv.height - 2 * b, r);
        c.stroke();
      } else c.strokeRect(b, b, cv.width - 2 * b, cv.height - 2 * b);
      if (spec.safety) {
        c.setLineDash([5 * rs / 100, 4 * rs / 100]);
        c.strokeStyle = "#2f9e44";
        c.beginPath();
        c.roundRect(s, s, cv.width - 2 * s, cv.height - 2 * s, spec.corners ? Math.max(0, (spec.corner_radius - spec.safety) * rs) : 0);
        c.stroke();
      }
    }
    cv.className = "artc__pv";
    cv.setAttribute("role", "img");
    cv.setAttribute("aria-label", "Preview of " + p.label + (p.bleed ? " with cut and safety lines" : ""));
    return cv;
  }
  function readConfig() {
    var cfg = $("#configBody"), opts = {};
    if (cfg) {
      cfg.querySelectorAll("select[data-field]").forEach(function(s) {
        opts[s.dataset.field] = s.value;
      });
      cfg.querySelectorAll('button[data-field][aria-pressed="true"]').forEach(function(b) {
        opts[b.dataset.field] = b.dataset.val;
      });
    }
    var vs = cfg && cfg.querySelector("select[data-variant]"), vb = cfg && cfg.querySelector('button[data-variant][aria-pressed="true"]');
    var P = JSON.parse($("#pdata").textContent), vi = vs ? +vs.value : vb ? +vb.dataset.variant : 0;
    return { P, opts, style: P.variants.length ? P.variants[vi].label : "" };
  }
  function specNow(base, config) {
    var c = config || readConfig(), o = c.opts, sp = Object.assign({}, base), sv = o[base.size_field || "Size"] || "";
    var m = /^\s*([\d.]+)"?\s*(?:W\s*)?[\u00d7x]\s*([\d.]+)"?/i.exec(sv);
    sp.picked = base.sizes && base.sizes[sv] ? sv.replace(/\s*[\u00d7x]\s*/i, " x ") : "";
    sp.trim = base.no_size ? null : base.sizes && base.sizes[sv] ? base.sizes[sv].slice() : m && !/[\u00d7x]\s*[\d.]+"?\s*[\u00d7x]/i.test(sv) ? [+m[1], +m[2]] : null;
    if (sp.trim && base.safety_by_size) {
      var sk = Math.min(sp.trim[0], sp.trim[1]) + "x" + Math.max(sp.trim[0], sp.trim[1]);
      if (sk in base.safety_by_size) sp.safety = base.safety_by_size[sk];
    }
    var pf = base.pages_field || "Sides", pv = o[pf], pm = /(\d+)\s*pages/i.exec(pv || "");
    sp.pageCounts = pv === void 0 ? base.pages || [1] : pm ? [+pm[1]] : /same/i.test(pv) ? [1, 2] : /2/.test(pv) ? [2] : [1];
    if (base.page_counts && pv !== void 0 && base.page_counts[pv]) sp.pageCounts = base.page_counts[pv];
    sp.sides = sp.pageCounts[0];
    sp.pagesByOption = pv !== void 0;
    sp.sidesField = pf === "Sides" && pv !== void 0 ? "Sides" : null;
    sp.pagesNote = base.pages_note || "";
    var cv = o[base.corners_field || "Corners"] || "", cr = /(\d+)\/(\d+)"|([\d.]+)"/.exec(cv);
    sp.corners = /round/i.test(cv);
    if (sp.corners && cr) sp.corner_radius = cr[3] ? +cr[3] : +cr[1] / +cr[2];
    sp.hand = base.hand_only || "";
    Object.keys(base.hand_when || {}).forEach(function(f) {
      if (!sp.hand && o[f] !== void 0 && new RegExp(base.hand_when[f], "i").test(o[f])) sp.hand = base.hand_note || "We’ll set up this option by hand.";
    });
    if (!sp.trim && !sp.hand) sp.hand = "Custom sizes are checked by hand.";
    sp.label = [c.style, sp.trim ? num(sp.trim[0]) + '" x ' + num(sp.trim[1]) + '"' : sv, sp.sidesField ? sp.pageCounts.length > 1 ? pv : sp.sides === 2 ? "2-sided" : "1-sided" : sp.pageCounts.length === 1 && sp.pageCounts[0] > 2 ? sp.pageCounts[0] + " pages" : "", sp.corners ? "rounded corners" : ""].filter(Boolean).join(", ");
    return sp;
  }
  var HAND_NOTE = "We’ll email if changes are needed. Send a new file free or pay $15 for our help. No reply within 7 days means a full refund.";
  function blockedResult(result) {
    return !result || result.incomplete || result.hand || !result.items.length || result.items.some(function(item) {
      return item.level === "fail";
    });
  }
  async function checkedRun(files, spec) {
    var res, timer, runState = {};
    try {
      var timeout = new Promise(function(resolve) {
        timer = setTimeout(function() {
          runState.expired = true;
          resolve({ items: [{ level: "warn", title: "The check took too long", detail: "Save a simpler PDF and try again, or request a free hand check below." }], pages: [], incomplete: true });
          if (runState.task) runState.task.destroy().catch(function() {
          });
        }, 45e3 + 1500 * Math.max(0, Math.max.apply(null, spec.pageCounts || [spec.sides || 1]) - 4));
      });
      res = await Promise.race([check(files, spec, runState), timeout]);
    } catch (e) {
      res = { items: [{ level: "warn", title: "We couldn’t finish checking this file", detail: "Save a new PDF and try again, or request a free hand check below." }], pages: [], incomplete: true };
    } finally {
      clearTimeout(timer);
    }
    return res;
  }
  function productPage(root) {
    var base = JSON.parse($("#artSpec", root).textContent), input = $("#artFile", root), drop = $("#artDrop", root), out = $("#artResult", root);
    var forLine = $("#artFor", root), files = [], last = null, busy = false, again = false, note = "";
    var cartButton = $("#addCart"), confirmed = false, savedKey = null;
    function updateCart() {
      if (cartButton) cartButton.disabled = !window.RS_HIT || files.length > 0 && !confirmed && !(window.RS_DESIGN && window.RS_DESIGN());
    }
    if (cartButton) cartButton.addEventListener("click", function(event) {
      var d = window.RS_DESIGN && window.RS_DESIGN();
      if (d ? !d.fee : files.length && (!confirmed || lastKey !== cfgKey())) {
        event.preventDefault();
        event.stopImmediatePropagation();
        (d ? root.querySelector('[data-artpane="' + d.design + '"]') : out).scrollIntoView({ block: "center" });
      }
    }, true);
    window.RS_ART_KEY = function() {
      return confirmed && lastKey === cfgKey() ? savedKey : null;
    };
    if (cartButton) cartButton.addEventListener("click", function() {
      if (confirmed && lastKey === cfgKey()) {
        savedKey = null;
        confirmed = false;
        updateCart();
        var agree = $("#artAgree", out), use = $("#artUse", out), msg = $("#artMsg", out);
        if (agree) {
          agree.checked = false;
          agree.disabled = false;
        }
        if (use) use.disabled = true;
        if (msg) msg.textContent = "File attached to your cart item. To use it again, tick the box and save it again.";
      }
    });
    var quoteButton = $("#addQuote"), savedRec = null;
    if (quoteButton) quoteButton.addEventListener("click", function(event) {
      if (!(window.RS_DESIGN && window.RS_DESIGN()) && files.length && (!confirmed || lastKey !== cfgKey())) {
        event.preventDefault();
        event.stopImmediatePropagation();
        out.scrollIntoView({ block: "center" });
      }
    }, true);
    if (quoteButton) quoteButton.addEventListener("click", function() {
      if (!confirmed || lastKey !== cfgKey() || !savedRec || savedRec.key !== savedKey) return;
      savedRec.quote = true;
      save(savedRec).catch(function() {
      });
      savedKey = null;
      confirmed = false;
      updateCart();
      var agree = $("#artAgree", out), use = $("#artUse", out), msg = $("#artMsg", out);
      if (agree) {
        agree.checked = false;
        agree.disabled = false;
      }
      if (use) use.disabled = true;
      if (msg) msg.textContent = "Your file is saved with your quote request. " + (cartButton ? "To buy this item online as well" : "To add another line with this file") + ", tick the box and save the file again.";
    });
    var quantity = $("#pricedQty");
    if (quantity) quantity.addEventListener("change", function() {
      queueMicrotask(updateCart);
    });
    var drop0 = function(why) {
      confirmed = false;
      last = null;
      updateCart();
      var m = $("#artMsg", out);
      note = m && m.textContent ? why : "";
      if (savedKey) {
        clear(savedKey).catch(function() {
        });
        savedKey = null;
      }
    };
    var cfgKey = function() {
      var c = readConfig();
      return c.style + JSON.stringify(c.opts);
    }, lastKey = null;
    var FOLD_PAGES = {
      "half fold": 4,
      "tri fold": 6,
      "z fold": 6,
      "roll fold": 6,
      "3 panel roll fold": 6,
      "gate": 6,
      "gate fold": 6,
      "double gate": 8,
      "double gate fold": 8,
      "4 panel accordion": 8,
      "4 panel accordion fold": 8,
      "8 page fold": 8,
      "half fold and roll": 12
    };
    var designPages = function(opts) {
      var m, n = null;
      Object.keys(opts).forEach(function(k) {
        var v = String(opts[k]);
        if (n !== null) return;
        if (m = /(\d+)\s*pages\s+plus\s+cover/i.exec(v)) n = +m[1] + 4;
        else if (m = /(\d+)\s*pages/i.exec(v)) n = +m[1];
      });
      if (n === null && opts.Fold) n = FOLD_PAGES[String(opts.Fold).trim().toLowerCase()] || null;
      return n > 0 ? n : null;
    };
    var FEES = { setup: [15, 5, "Set up my logo and text", "Artwork setup"], scratch: [49, 10, "Design from scratch", "Custom design"] };
    var designFee = function(k) {
      var f = FEES[k], n = base.design_quote ? designPages(readConfig().opts) : null;
      return !base.design_quote ? f[0] : n ? f[0] + f[1] * Math.max(0, n - 4) : null;
    };
    window.RS_DESIGN = function() {
      var on = root.querySelector('[data-artpick][aria-pressed="true"]'), k = on && on.dataset.artpick;
      if (!FEES[k]) return null;
      var t2 = root.querySelector('[data-artpane="' + k + '"] [data-design-brief]');
      return { design: k, name: FEES[k][3], fee: designFee(k), brief: t2 ? t2.value.trim().slice(0, 1e3) : "" };
    };
    var paintDesign = function() {
      var n = base.design_quote ? designPages(readConfig().opts) : null;
      Object.keys(FEES).forEach(function(k) {
        var f = FEES[k], price = designFee(k);
        var b = root.querySelector('[data-design="' + k + '"]'), note2 = root.querySelector('[data-design-note="' + k + '"]'), btn = root.querySelector('[data-design-btn="' + k + '"]'), cart = root.querySelector('[data-design-cart="' + k + '"]');
        if (base.design_quote) {
          if (b) b.textContent = price ? "$" + price : "from $" + f[0];
          if (note2) note2.textContent = price ? "$" + price + " for your " + n + " pages ($" + f[0] + " for up to 4 pages, plus $" + f[1] + " for each page after that)." : "$" + f[0] + " for up to 4 pages, plus $" + f[1] + " for each page after that (cover pages count). We confirm the price on your quote.";
          if (btn) btn.dataset.artquote = f[2] + (price ? " (+$" + price + " for " + n + " pages)" : " ($" + f[0] + " + $" + f[1] + " per page past 4)");
        }
        var buy = !!cartButton && !!price;
        if (cart) {
          cart.hidden = !buy;
          cart.textContent = buy ? "Press Add to cart: " + f[3] + " ($" + price + ") goes in your cart as its own line and is paid with your order. We start as soon as you pay." : "";
        }
        if (btn) btn.style.display = buy ? "none" : "";
      });
    };
    var paintFor = function() {
      forLine.textContent = "Your print options are " + specNow(base).label + ".";
      paintDesign();
    };
    paintFor();
    lastKey = cfgKey();
    var cfg = $("#configBody");
    if (cfg) {
      var t;
      var re = function() {
        clearTimeout(t);
        t = setTimeout(function() {
          var k = cfgKey();
          if (k === lastKey) {
            updateCart();
            return;
          }
          lastKey = k;
          paintFor();
          if (!files.length) return;
          drop0("We checked your file again because your options changed. Review the new results and confirm again.");
          if (busy) again = true;
          else run();
        }, 60);
      };
      cfg.addEventListener("click", re);
      cfg.addEventListener("change", re);
    }
    root.querySelectorAll("[data-artpick]").forEach(function(b) {
      b.addEventListener("click", function() {
        root.querySelectorAll("[data-artpick]").forEach(function(x) {
          x.setAttribute("aria-pressed", String(x === b));
        });
        root.querySelectorAll("[data-artpane]").forEach(function(p) {
          p.hidden = p.dataset.artpane !== b.dataset.artpick;
        });
        updateCart();
      });
    });
    root.querySelectorAll("[data-artquote]").forEach(function(b) {
      b.addEventListener("click", function() {
        var c = readConfig(), q = ($("#pricedQty:not([hidden])") || $("#qty") || {}).value || "", basket;
        try {
          basket = JSON.parse(localStorage.getItem("rs_quote_v1")) || [];
        } catch (e) {
          basket = [];
        }
        var t2 = b.closest("[data-artpane]").querySelector("[data-design-brief]"), brief = t2 ? t2.value.trim().slice(0, 1e3) : "";
        var opts = Object.assign({}, c.opts);
        opts.Artwork = b.dataset.artquote + (brief ? " | Wants: " + brief : "");
        basket.push({ id: c.P.id, name: c.P.name, cat: c.P.cat, img: c.P.img, variant: c.P.variants.length > 1 ? c.style : "", opts, qty: String(q).trim() });
        try {
          localStorage.setItem("rs_quote_v1", JSON.stringify(basket));
        } catch (e) {
        }
        location.assign(R + "quote.html");
      });
    });
    var take = function(list) {
      list = Array.prototype.slice.call(list || []);
      if (!list.length) return;
      files = list;
      drop0("");
      if (busy) again = true;
      else run();
    };
    input.addEventListener("change", function() {
      take(input.files);
    });
    ["dragenter", "dragover"].forEach(function(e) {
      drop.addEventListener(e, function(ev) {
        ev.preventDefault();
        drop.classList.add("is-over");
      });
    });
    ["dragleave", "drop"].forEach(function(e) {
      drop.addEventListener(e, function(ev) {
        ev.preventDefault();
        drop.classList.remove("is-over");
      });
    });
    drop.addEventListener("drop", function(ev) {
      take(ev.dataTransfer.files);
    });
    async function run() {
      busy = true;
      var spec = specNow(base);
      out.hidden = false;
      out.innerHTML = '<p class="artc__busy" role="status">Checking ' + esc(files.map(function(f) {
        return f.name;
      }).join(" and ")) + "…</p>";
      var checkedKey = cfgKey(), res = await checkedRun(files, spec);
      busy = false;
      if (again) {
        again = false;
        return run();
      }
      last = { res, spec };
      var fails = res.items.filter(function(i) {
        return i.level === "fail";
      }).length, warns = res.items.filter(function(i) {
        return i.level === "warn";
      }).length;
      var blocked = blockedResult(res);
      var icon = { fail: "✕", warn: "!", info: "i", pass: "✓" };
      var head = res.tooBig ? '<strong>Over 50 MB. File not attached.</strong> <a class="link" href="#config">Pick a quantity</a> and add to cart. After ordering, email your file to rs@reliable-sources.ca for a hand check before printing.' : res.incomplete ? "<strong>Check incomplete.</strong> The check didn’t finish. Try a different file or request a free hand check below." : fails ? "<strong>" + fails + " to fix" + (warns ? ", " + warns + " to review" : "") + "</strong> Upload a corrected file or request a free hand check below." : res.hand ? "<strong>We check this product by hand.</strong> " + (warns ? warns + " warning" + (warns > 1 ? "s" : "") + " to read below. " : "") + "Read the notes, then tick the box below to send your file for the free hand check." : warns ? "<strong>" + warns + " print risk" + (warns > 1 ? "s" : "") + " to review</strong> Check each warning. You can upload a new file or accept the risks below." : res.items.some(function(i) {
        return i.level === "info";
      }) ? "<strong>Your file passed the checks we could run.</strong> Read the notes. Check the preview or open your PDF, then confirm below." : "<strong>Your file passed every check.</strong> Look over the preview, then confirm it below.";
      out.innerHTML = '<div class="artc__sum artc__sum--' + (blocked && !(res.hand && !fails && !res.incomplete && !res.tooBig) ? "fail" : res.hand ? "hand" : warns ? "warn" : "pass") + '" role="status">' + head + '</div><ul class="artc__list">' + res.items.map(function(i) {
        return '<li class="artc__it artc__it--' + i.level + '"><span aria-hidden="true">' + icon[i.level] + "</span><div><b>" + esc(i.title) + "</b><p>" + esc(i.detail) + "</p>" + (i.fix ? '<button type="button" class="btn btn--ghost btn--sm artc__fix" data-fixfield="' + esc(i.fix.field) + '" data-fixval="' + esc(i.fix.val) + '">' + esc(i.fix.label) + "</button>" : "") + "</div></li>";
      }).join("") + "</ul>" + (res.pages.length ? '<div class="artc__pvs"></div><p class="artc__key"><i class="k-b"></i>Extra edge, cut off (bleed) <i class="k-r"></i>Cut line <i class="k-g"></i>Safe area: keep words inside</p>' : "") + '<div class="artc__ok">' + (note ? '<p class="note artc__changed" role="status">' + esc(note) + "</p>" : "") + // options-changed notice sits above the confirm box
      (blocked ? "<label" + (res.tooBig ? ' style="display:none"' : "") + '><input type="checkbox" id="artAgree"> <span>Please check this file by hand for free before printing.<small class="artc__terms">' + HAND_NOTE + "</small></span></label>" : '<label><input type="checkbox" id="artAgree"> <span>' + (warns ? "I’ve read the warnings and accept the print risks for this file." : "This is my final design. I understand Reliable Sources will print it <strong>exactly as I sent it</strong>.") + "</span></label>") + '<div class="artc__btns"><button type="button" class="btn btn--blue" id="artUse" disabled' + (res.tooBig ? ' style="display:none"' : "") + ">" + (blocked ? "Save for a free hand check" : "Use this file for my order") + '</button><button type="button" class="btn btn--ghost" id="artAgain">Check a different file</button><button type="button" class="link" id="artRemove">Remove file</button></div>' + (blocked || res.tooBig ? "" : '<p class="note artc__ask"><button type="button" class="link" id="artAsk">Not sure? We’ll check your file for free before printing and tell you if anything needs fixing.</button></p>') + // a free hand check on request, grade unchanged
      '<p class="artc__msg" id="artMsg" role="status"></p></div>';
      note = "";
      if (res.tooBig) {
        files = [];
        input.value = "";
        updateCart();
      }
      var pv = $(".artc__pvs", out);
      res.pages.forEach(function(p) {
        var fig = document.createElement("figure");
        fig.appendChild(preview(p, spec));
        var cap = document.createElement("figcaption");
        cap.textContent = p.label;
        fig.appendChild(cap);
        pv.appendChild(fig);
      });
      out.querySelectorAll(".artc__fix").forEach(function(b) {
        var opt = function() {
          return Array.prototype.find.call(document.querySelectorAll("#configBody [data-field], #configBody option"), function(x) {
            return (x.dataset.field || (x.closest("select") || {}).dataset && x.closest("select").dataset.field) === b.dataset.fixfield && (x.dataset.val || x.value) === b.dataset.fixval;
          });
        };
        if (!opt()) {
          b.remove();
          return;
        }
        b.addEventListener("click", function() {
          var t2 = opt();
          if (t2 && t2.tagName === "BUTTON") t2.click();
          else if (t2) {
            t2.closest("select").value = b.dataset.fixval;
            t2.closest("select").dispatchEvent(new Event("change", { bubbles: true }));
          }
        });
      });
      $("#artAgain", out).addEventListener("click", function() {
        input.value = "";
        input.click();
      });
      $("#artRemove", out).addEventListener("click", function() {
        input.value = "";
        files = [];
        drop0("");
        out.hidden = true;
        out.replaceChildren();
        input.focus();
      });
      var agree = $("#artAgree", out), use = $("#artUse", out);
      agree.addEventListener("change", function() {
        use.disabled = !agree.checked;
        if (!agree.checked && confirmed) {
          drop0("");
          $("#artMsg", out).textContent = "";
          last = { res, spec };
          asked = false;
          if (askBtn) askBtn.disabled = false;
        }
      });
      var askBtn = $("#artAsk", out), asked = false;
      if (askBtn) askBtn.addEventListener("click", function() {
        asked = true;
        agree.checked = true;
        use.disabled = false;
        use.click();
      });
      use.addEventListener("click", async function() {
        if (busy || !last || last.res !== res || !agree.checked || checkedKey !== cfgKey()) return;
        if (askBtn) askBtn.disabled = true;
        use.disabled = agree.disabled = true;
        var notes = last.res.items.filter(function(i) {
          return i.level === "info";
        }).map(function(i) {
          return i.title;
        });
        var lines = last.res.items.filter(function(i) {
          return i.level === "fail" || i.level === "warn";
        }).map(function(i) {
          return (i.level === "fail" ? "PROBLEM: " : "REVIEW: ") + i.title;
        });
        var summary = (blocked || asked ? "CHECK BY HAND - " : "") + "Artwork check (" + readConfig().P.name + ", " + last.spec.label + "): " + files.map(function(f) {
          return f.name;
        }).join(" + ") + " - " + (res.incomplete ? "check did not finish (" + lines.join("; ") + "); customer sent it to be checked by hand" : asked && !blocked ? "customer asked for a free check by hand before printing" + (lines.length ? ": " + lines.join("; ") : "") : blocked ? "customer sent it to be checked by hand (new file free or $15 fix if wrong; no reply in 7 days = refund)" + (lines.length ? ": " + lines.join("; ") : "") : lines.length ? lines.length + " issue(s) shown; customer chose to print as is: " + lines.join("; ") : "passed every check" + (notes.length ? " we could run (not measured: " + notes.join("; ") + ")" : "") + "; customer confirmed final artwork") + ".";
        var cfgNow = readConfig();
        try {
          var rec = { policy: POLICY, files, summary, at: Date.now(), product: cfgNow.P.id, style: cfgNow.style, opts: cfgNow.opts };
          await save(rec);
          savedKey = rec.key;
          savedRec = rec;
        } catch (e) {
          if (use.isConnected) {
            use.disabled = agree.disabled = false;
            if (askBtn) askBtn.disabled = false;
            asked = false;
            $("#artMsg", out).textContent = "Your browser couldn’t save this file. Choose Remove file, add the item to your cart, then upload the file there.";
          }
          return;
        }
        if (!use.isConnected || !last || last.res !== res || checkedKey !== cfgKey()) return;
        agree.disabled = false;
        confirmed = true;
        updateCart();
        $("#artMsg", out).innerHTML = "<strong>Saved.</strong> " + (asked && !blocked ? "We’ll check your file by hand before printing and email you if anything needs fixing. " : "") + (cartButton ? "Tap Add to cart once you’ve chosen a quantity. Your file will go with this item." : "Pick a quantity and tap Add to quote request. Your file is sent with your quote request.") + ' <a class="link" href="#config">Back to options</a>';
      });
    }
  }
  function cartSpecs() {
    var all = $("#cartArtSpecs"), one = $("#cartCardSpec");
    try {
      return all ? JSON.parse(all.textContent) : one ? { "business-cards": JSON.parse(one.textContent) } : {};
    } catch (e) {
      return {};
    }
  }
  function cartGuard(input) {
    var form = input.form, specs = cartSpecs(), checked = function(it) {
      return !!specs[it.id] && !it.design;
    };
    var panel = document.createElement("div"), generation = 0, accepted = null;
    panel.className = "artc__result";
    panel.setAttribute("aria-live", "polite");
    input.insertAdjacentElement("afterend", panel);
    function lines() {
      try {
        return JSON.parse(localStorage.getItem("rs_cart_v1")) || [];
      } catch (e) {
        return [];
      }
    }
    function reset() {
      generation++;
      accepted = null;
      input.setCustomValidity("");
      panel.replaceChildren();
      var nt = $("#c-notes");
      if (nt) nt.value = nt.value.split("\n").filter(function(l) {
        return !/^(Cart line \d+: )?(CHECK BY HAND - )?Artwork check \(cart upload/.test(l);
      }).join("\n");
    }
    function message(text) {
      var p = document.createElement("p");
      p.className = "note";
      p.textContent = text;
      panel.appendChild(p);
    }
    var restored = null, lastNew = [];
    function setFiles(list) {
      try {
        var dt = new DataTransfer();
        list.forEach(function(f) {
          dt.items.add(f);
        });
        input.files = dt.files;
      } catch (e) {
        input.value = "";
      }
    }
    function review() {
      reset();
      var cart = lines(), cur = Array.from(input.files);
      if (restored && restored.length && !cur.some(function(f) {
        return restored.indexOf(f) >= 0;
      })) {
        try {
          var dt = new DataTransfer();
          restored.concat(cur).forEach(function(f) {
            dt.items.add(f);
          });
          input.files = dt.files;
        } catch (e) {
        }
      }
      var files = Array.from(input.files).filter(function(f) {
        return !restored || restored.indexOf(f) < 0;
      });
      var gone = lastNew.filter(function(f) {
        return files.indexOf(f) < 0;
      }), replaced = gone.length && files.length ? "Replaced " + gone.map(function(f) {
        return f.name;
      }).join(", ") + " with " + files.map(function(f) {
        return f.name;
      }).join(", ") + "." : "";
      lastNew = files;
      if (!files.length) {
        if (input.files.length) accepted = { files: Array.from(input.files), key: JSON.stringify(cart) };
        return;
      }
      if (!cart.some(checked)) return;
      var key = JSON.stringify(cart);
      input.setCustomValidity("Read the results and tick the box, or choose Remove artwork.");
      var remove = document.createElement("button");
      remove.type = "button";
      remove.className = "link";
      remove.textContent = "Remove artwork";
      remove.onclick = function() {
        setFiles(restored || []);
        input.dispatchEvent(new Event("change", { bubbles: true }));
      };
      var head = document.createElement("div");
      head.append(remove);
      if (replaced) {
        var rp = document.createElement("p");
        rp.className = "note";
        rp.textContent = replaced;
        head.append(rp);
      }
      panel.appendChild(head);
      function accept() {
        accepted = { files: Array.from(input.files), key };
        input.setCustomValidity("");
      }
      async function inspect(line, n) {
        var id = ++generation;
        accepted = null;
        input.setCustomValidity("Wait for the results and tick the box, or choose Remove artwork.");
        panel.replaceChildren(head);
        if (line.design) {
          message("Thanks: we use " + files.map(function(f) {
            return f.name;
          }).join(", ") + " for your " + String(line.designName || "design").toLowerCase() + " on " + line.name + ". No print check needed.");
          var nt0 = $("#c-notes");
          if (nt0) nt0.value = (nt0.value ? nt0.value + "\n" : "") + ("Cart line " + n + ": Artwork check (cart upload, " + line.name + ", for the design): " + files.map(function(f) {
            return f.name;
          }).join(" + ") + " - logo/photos for our designer, not print-checked.").slice(0, 600);
          accept();
          return;
        }
        var base = specs[line.id];
        if (!base) {
          message("Choose Remove artwork. Try again later or order now and reply to your order email with your file.");
          return;
        }
        if (files.length !== 1 && !base.any_file) {
          message("Choose one PDF for " + line.name + ", with every page in the same file. To send more files, choose Remove artwork, finish your order, then email the extra files to rs@reliable-sources.ca.");
          return;
        }
        var spec = specNow(base, line);
        message("Checking " + spec.label + "…");
        var result = await checkedRun(files, spec);
        if (id !== generation) return;
        panel.replaceChildren(head);
        if (result.tooBig) {
          result.items.filter(function(i) {
            return i.level === "fail";
          }).forEach(function(item) {
            message(item.title + ". " + item.detail);
          });
          input.setCustomValidity("Remove the file over 50 MB.");
          return;
        }
        var hand = blockedResult(result);
        message(hand ? "This file needs fixing or a hand check. Read the details below. Choose a fixed file, or tick the box to send it as it is for a free check by hand." : "Artwork checked for " + spec.label + ". Read the results and tick the box to continue.");
        result.items.forEach(function(item) {
          if (item.level !== "pass") message(item.title + ". " + item.detail);
        });
        var label = document.createElement("label"), box = document.createElement("input");
        box.type = "checkbox";
        label.append(box, hand ? " Please check this file by hand for free before printing." : result.items.some(function(i) {
          return i.level === "warn";
        }) ? " I’ve read the warnings and accept the print risks." : " I confirm this is my final artwork.");
        var issues = result.items.filter(function(i) {
          return i.level === "fail" || i.level === "warn";
        }).map(function(i) {
          return (i.level === "fail" ? "PROBLEM: " : "REVIEW: ") + i.title;
        });
        var asked = false, noteLine = function() {
          return "Cart line " + n + ": " + (hand || asked ? "CHECK BY HAND - " : "") + "Artwork check (cart upload, " + line.name + ", " + spec.label + "): " + files.map(function(f) {
            return f.name;
          }).join(" + ") + " - " + (asked && !hand ? "customer asked for a free check by hand" + (issues.length ? ": " : "") : "") + (issues.length ? issues.join("; ") : asked && !hand ? "" : result.hand ? "checked by hand for this product" : result.items.some(function(i) {
            return i.level === "info";
          }) ? "passed the checks we could run" : "passed every check") + ".";
        };
        if (hand) {
          var terms = document.createElement("small");
          terms.className = "artc__terms";
          terms.textContent = HAND_NOTE;
          label.appendChild(terms);
        }
        panel.appendChild(label);
        if (!hand) {
          var ask = document.createElement("button");
          ask.type = "button";
          ask.className = "link";
          ask.textContent = "Not sure? We’ll check your file for free before printing and tell you if anything needs fixing.";
          ask.onclick = function() {
            asked = true;
            box.checked = true;
            box.onchange();
            ask.disabled = true;
            message("We’ll check your file by hand before printing and email you if anything needs fixing.");
          };
          var ap = document.createElement("p");
          ap.className = "note artc__ask";
          ap.appendChild(ask);
          panel.appendChild(ap);
        }
        box.onchange = function() {
          if (id !== generation) return;
          var nt = $("#c-notes"), keep = function(v) {
            return v.split("\n").filter(function(l) {
              return !/^(Cart line \d+: )?(CHECK BY HAND - )?Artwork check \(cart upload/.test(l);
            }).join("\n");
          };
          if (nt) nt.value = keep(nt.value);
          if (box.checked) {
            accept();
            if (nt) nt.value = (nt.value ? nt.value + "\n" : "") + noteLine().slice(0, 600);
          } else {
            accepted = null;
            asked = false;
            if (ask) ask.disabled = false;
            input.setCustomValidity("Tick the box to confirm your file or choose Remove artwork.");
          }
        };
      }
      if (cart.length === 1) {
        inspect(cart[0], 1);
        return;
      }
      message("Which item is this artwork for?");
      cart.forEach(function(line, index) {
        var button = document.createElement("button");
        button.type = "button";
        button.className = "link";
        button.textContent = index + 1 + ". " + line.name + " " + (line.style || "") + " " + Object.values(line.opts || {}).join(" ") + (line.design ? " (with " + String(line.designName || "design").toLowerCase() + ")" : "");
        button.onclick = function() {
          if (checked(line) || line.design) inspect(line, index + 1);
          else {
            panel.replaceChildren(head);
            message("Attached for " + line.name + " only. We check it by hand with your proof.");
            accept();
            var nt = $("#c-notes");
            if (nt) nt.value = (nt.value ? nt.value + "\n" : "") + ("Cart line " + (index + 1) + ": Artwork check (cart upload, " + line.name + "): " + files.map(function(f) {
              return f.name;
            }).join(" + ") + " - no automatic check for this product; check by hand with the proof.").slice(0, 600);
          }
        };
        panel.appendChild(button);
      });
    }
    input.addEventListener("change", review);
    form.addEventListener("submit", function(event) {
      var cart = lines();
      if (!input.files.length || !cart.some(checked)) return;
      if (accepted && accepted.key === JSON.stringify(cart) && accepted.files.length === input.files.length && accepted.files.every(function(file, i) {
        return file === input.files[i];
      })) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (accepted || !panel.childElementCount) review();
      panel.scrollIntoView({ block: "center" });
    }, true);
    var items = $("#cartItems");
    if (items) items.addEventListener("click", function(e) {
      if (e.target.closest("[data-crm]")) queueMicrotask(review);
    });
    window.addEventListener("storage", function(e) {
      if (e.key === "rs_cart_v1") review();
    });
    return {
      reset,
      restore: function() {
        reset();
        restored = Array.from(input.files);
        accepted = { files: restored, key: JSON.stringify(lines()) };
      },
      drop: function(gone) {
        restored = (restored || []).filter(function(f) {
          return gone.indexOf(f) < 0;
        });
        var pending = accepted === null && panel.childElementCount;
        setFiles(Array.from(input.files).filter(function(f) {
          return gone.indexOf(f) < 0;
        }));
        if (!restored.length) restored = null;
        if (!pending) accepted = { files: Array.from(input.files), key: JSON.stringify(lines()) };
      }
    };
  }
  async function cartPage(input) {
    var guard = cartGuard(input);
    var recs;
    try {
      recs = await load();
    } catch (e) {
      return;
    }
    var cart;
    try {
      cart = JSON.parse(localStorage.getItem("rs_cart_v1")) || [];
    } catch (e) {
      cart = [];
    }
    if (input.files.length) {
      if (!input.validationMessage) input.dispatchEvent(new Event("change"));
      return;
    }
    var now = Date.now(), keys = [];
    (recs || []).forEach(function(r) {
      if (r && (r.policy !== POLICY || now - r.at > (r.quote ? 30 : 3) * 864e5) && r.key) clear(r.key).catch(function() {
      });
    });
    recs = (recs || []).filter(function(r) {
      return r && !r.quote;
    });
    var owned = function(k) {
      try {
        return (JSON.parse(localStorage.getItem("rs_cart_v1")) || []).some(function(x) {
          return x.art === k;
        });
      } catch (e) {
        return false;
      }
    };
    var same = function(r) {
      return function(it) {
        return it.art ? it.art === r.key : !owned(r.key) && it.id === r.product && (it.style || "") === (r.style || "") && JSON.stringify(it.opts || {}) === JSON.stringify(r.opts || {});
      };
    };
    var use = (recs || []).filter(function(r) {
      return r && r.policy === POLICY && now - r.at <= 3 * 864e5 && cart.some(same(r));
    });
    if (!use.length) return;
    try {
      var dt = new DataTransfer();
      use.forEach(function(r) {
        r.files.forEach(function(f) {
          dt.items.add(f);
        });
        keys.push(r.key);
      });
      input.files = dt.files;
    } catch (e) {
      return;
    }
    guard.restore();
    var notes = $("#c-notes"), strip = function() {
      if (notes) notes.value = notes.value.split("\n").filter(function(l) {
        return !/^Cart line \d+ \(qty /.test(l);
      }).join("\n");
    };
    var names = function() {
      return use.map(function(r) {
        return r.files.map(function(f) {
          return f.name;
        }).join(", ");
      }).join("; ");
    };
    var dropRecs = function(gone) {
      gone.forEach(function(r) {
        clear(r.key).catch(function() {
        });
      });
      use = use.filter(function(r) {
        return gone.indexOf(r) < 0;
      });
      keys = use.map(function(r) {
        return r.key;
      });
      guard.drop([].concat.apply([], gone.map(function(r) {
        return r.files;
      })));
      if (!use.length) {
        p.remove();
        strip();
      } else $("strong", p).textContent = names();
    };
    var lineOf = function(r) {
      var c;
      try {
        c = JSON.parse(localStorage.getItem("rs_cart_v1")) || [];
      } catch (e) {
        c = [];
      }
      var i = c.findIndex(same(r));
      return i < 0 ? null : { n: i + 1, qty: c[i].qty };
    };
    var writeNotes = function() {
      if (!notes || !p.isConnected) return;
      strip();
      use.forEach(function(r) {
        var l = lineOf(r);
        if (l) notes.value = (notes.value ? notes.value + "\n" : "") + ("Cart line " + l.n + " (qty " + l.qty + "): " + r.summary).slice(0, Math.min(600, Math.floor(1500 / use.length)));
      });
    };
    var markLines = function() {
      var c;
      try {
        c = JSON.parse(localStorage.getItem("rs_cart_v1")) || [];
      } catch (e) {
        c = [];
      }
      var live = use.filter(function(r) {
        return c.some(same(r));
      });
      if (p.isConnected && live.length < use.length) {
        dropRecs(use.filter(function(r) {
          return live.indexOf(r) < 0;
        }));
      }
      document.querySelectorAll("#cartItems .qitem").forEach(function(row, i) {
        var old = row.querySelector(".artc__line");
        if (old) old.remove();
        var r = p.isConnected && c[i] && use.find(function(x2) {
          return same(x2)(c[i]);
        });
        if (r) {
          var s = document.createElement("p"), x = document.createElement("button");
          s.className = "note artc__line";
          s.textContent = "Artwork: " + r.files.map(function(f) {
            return f.name;
          }).join(", ") + " ";
          x.type = "button";
          x.className = "link";
          x.textContent = "Remove file";
          x.setAttribute("aria-label", "Remove the artwork file for item " + (i + 1));
          x.onclick = function() {
            dropRecs([r]);
            markLines();
          };
          s.appendChild(x);
          row.querySelector("div").appendChild(s);
        }
      });
      writeNotes();
    };
    var p = document.createElement("p");
    p.className = "note artc__att";
    p.innerHTML = "Files saved with your order items — <strong>" + esc(names()) + '</strong>. <button type="button" class="link">Remove attached files</button>';
    input.insertAdjacentElement("afterend", p);
    markLines();
    document.addEventListener("rs:cartpaint", markLines);
    $("button", p).addEventListener("click", function() {
      dropRecs(use.slice());
      markLines();
    });
  }
  window.RSArtCheck = { check, specNow, preview, sizeFit, rawScan, save, load, clear };
  document.addEventListener("DOMContentLoaded", function() {
    var root = $("#artwork"), cf = $("#c-files");
    if (root && $("#artSpec", root)) productPage(root);
    if (cf) cartPage(cf);
  });
})();
