/* Live queue simulation. Used by simulation/live-queue.html.

   The page marks the places to fill with data-live attributes:
     <div class="sim" data-live="controls" data-a="5" data-s="7" data-m="2" data-cva="1" data-cvs="1"></div>
     <div class="sim" data-live="stage"></div>     the animated system
     <div class="sim" data-live="chart"></div>     customers in line over time
     <div class="sim" data-live="table"></div>     formulas next to the simulation
     <div class="sim" data-live="little"></div>    Little's Law
     <div class="sim" data-live="times"></div>     interarrival and service times
     <div class="sim" data-live="waits"></div>     individual times in queue

   The model is the one in the note: flow units arrive one at a time, wait in
   one line and are served first come, first served by one of m identical
   servers. Times are in minutes. Each interarrival time and each service time
   is drawn from a gamma distribution with the chosen average and coefficient
   of variation (CV). With CV = 1 that is the exponential distribution. With
   CV = 0 every time equals the average.

   Needs queue.js first (Queue.utilization, Queue.timeInQueue).
   QueueLive.longRun(p, customers, seed) runs the same engine without the
   page, for checking numbers. */
(function () {
  "use strict";

  var BINS = 20;           // bars in each histogram
  var RING = 20000;        // individual waits kept for the last histogram
  var MAX_SAMPLES = 600;   // points kept for the chart over time
  var PER_ROW = 16, SLOTS = 48;   // customers drawn in the line
  var SKIP = 20000;        // customers added by "Skip ahead"

  /* ---------- random numbers ---------- */

  // Small seeded generator (mulberry32), the same one as in queue.js.
  function rng(seed) {
    var t = seed >>> 0;
    return function () {
      t = (t + 0x6D2B79F5) >>> 0;
      var r = Math.imul(t ^ (t >>> 15), 1 | t);
      r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
      return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
    };
  }

  // Returns a function that draws times with the given average and CV.
  function sampler(mean, cv, rand) {
    if (cv <= 0) return function () { return mean; };
    var k = 1 / (cv * cv), theta = mean / k, spare = null;
    function normal() {
      var z, u1, u2, r;
      if (spare !== null) { z = spare; spare = null; return z; }
      do { u1 = rand(); } while (u1 <= 1e-12);
      u2 = rand();
      r = Math.sqrt(-2 * Math.log(u1));
      spare = r * Math.sin(2 * Math.PI * u2);
      return r * Math.cos(2 * Math.PI * u2);
    }
    // Marsaglia and Tsang (2000), for shape 1 or more.
    function shape(kk) {
      var d = kk - 1 / 3, c = 1 / Math.sqrt(9 * d), x, v, u;
      for (;;) {
        do { x = normal(); v = 1 + c * x; } while (v <= 0);
        v = v * v * v;
        u = rand();
        if (u < 1 - 0.0331 * x * x * x * x) return d * v;
        if (Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
      }
    }
    if (k === 1) return function () { return -mean * Math.log(1 - rand()); };
    if (k > 1) return function () { return theta * shape(k); };
    return function () {
      var u;
      do { u = rand(); } while (u <= 0);
      return theta * shape(k + 1) * Math.pow(u, 1 / k);
    };
  }

  /* ---------- the gamma distribution, for the dashed outlines ---------- */

  var LANCZOS = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313,
    -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  function lnGamma(x) {
    if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - lnGamma(1 - x);
    x -= 1;
    var a = LANCZOS[0], t = x + 7.5, i;
    for (i = 1; i < 9; i++) a += LANCZOS[i] / (x + i);
    return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(a);
  }
  // Regularized lower incomplete gamma function P(k, x).
  function gammaP(k, x) {
    if (x <= 0) return 0;
    var front = Math.exp(-x + k * Math.log(x) - lnGamma(k)), i;
    if (x < k + 1) {
      var term = 1 / k, sum = term;
      for (i = 1; i < 2000; i++) {
        term *= x / (k + i); sum += term;
        if (term < sum * 1e-13) break;
      }
      return Math.min(1, sum * front);
    }
    var tiny = 1e-300, b = x + 1 - k, c = 1 / tiny, d = 1 / b, h = d, an, del;
    for (i = 1; i < 2000; i++) {
      an = -i * (i - k); b += 2;
      d = an * d + b; if (Math.abs(d) < tiny) d = tiny;
      c = b + an / c; if (Math.abs(c) < tiny) c = tiny;
      d = 1 / d; del = d * c; h *= del;
      if (Math.abs(del - 1) < 1e-13) break;
    }
    return Math.max(0, 1 - front * h);
  }
  // Share of times that fall in each bar, and beyond the last bar.
  function expectedShares(mean, cv) {
    var width = 4 * mean / BINS, out = [], i, prev = 0, next, k;
    if (cv <= 0) {
      for (i = 0; i <= BINS; i++) out.push(0);
      out[Math.min(BINS, Math.floor(mean / width + 1e-9))] = 1;
      return out;
    }
    k = 1 / (cv * cv);
    for (i = 1; i <= BINS; i++) {
      next = gammaP(k, i * width * k / mean);
      out.push(next - prev); prev = next;
    }
    out.push(1 - prev);
    return out;
  }

  /* ---------- the simulation engine ---------- */

  function tally(mean) {
    var bins = [], i;
    for (i = 0; i <= BINS; i++) bins.push(0);
    return { n: 0, sum: 0, sum2: 0, width: 4 * mean / BINS, bins: bins };
  }
  function record(tl, x) {
    tl.n += 1; tl.sum += x; tl.sum2 += x * x;
    tl.bins[Math.min(BINS, Math.floor(x / tl.width + 1e-9))] += 1;
  }

  function Engine(p, seed) {
    var k;
    this.p = { a: p.a, s: p.s, m: p.m, cva: p.cva, cvs: p.cvs };
    this.drawA = sampler(p.a, p.cva, rng(seed * 2 + 1));
    this.drawS = sampler(p.s, p.cvs, rng(seed * 2 + 2));
    this.t = 0;
    this.servers = [];
    for (k = 0; k < p.m; k++) this.servers.push({ cust: null, end: Infinity, freeSince: 0 });
    this.line = []; this.head = 0;     // customers waiting, first in line at this.head
    this.busy = 0;
    this.arrivals = 0; this.started = 0; this.departures = 0;
    this.sumWait = 0; this.sumFlow = 0; this.noWait = 0; this.maxWait = 0;
    this.areaQ = 0; this.areaB = 0;    // customer-minutes in line and in service
    this.A = tally(p.a); this.S = tally(p.s);
    this.waits = new Float32Array(RING);
    this.samples = { t: [0], q: [0], n: [0], aq: [0], an: [0] };
    this.sampleEvery = p.a / 4; this.nextSample = this.sampleEvery;
    this.onDepart = null;
    this.nextArrival = this.gap();
  }
  Engine.prototype.gap = function () { var g = this.drawA(); record(this.A, g); return this.t + g; };
  Engine.prototype.inLine = function () { return this.line.length - this.head; };

  // Move the clock to tNew. Nothing happens in between, so the counts are constant.
  Engine.prototype.clock = function (tNew) {
    var q = this.inLine(), dt;
    while (this.nextSample <= tNew) {
      dt = this.nextSample - this.t;
      this.areaQ += q * dt; this.areaB += this.busy * dt; this.t = this.nextSample;
      this.sample(q);
      this.nextSample = this.t + this.sampleEvery;
    }
    dt = tNew - this.t;
    if (dt > 0) { this.areaQ += q * dt; this.areaB += this.busy * dt; this.t = tNew; }
  };
  Engine.prototype.sample = function (q) {
    var sm = this.samples, t = this.t, key, i, kept;
    sm.t.push(t); sm.q.push(q); sm.n.push(q + this.busy);
    sm.aq.push(this.areaQ / t); sm.an.push((this.areaQ + this.areaB) / t);
    if (sm.t.length > MAX_SAMPLES) {
      for (key in sm) {
        kept = [];
        for (i = 0; i < sm[key].length; i += 2) kept.push(sm[key][i]);
        sm[key] = kept;
      }
      this.sampleEvery *= 2;
    }
  };

  // Process the next event if it happens by the time limit.
  Engine.prototype.step = function (limit) {
    var te = this.nextArrival, which = -1, sv = this.servers, k;
    for (k = 0; k < sv.length; k++) if (sv[k].end <= te) { te = sv[k].end; which = k; }
    if (te > limit) { this.clock(limit); return false; }
    this.clock(te);
    if (which < 0) this.arrive(); else this.depart(which);
    return true;
  };
  Engine.prototype.advance = function (limit) {
    var guard = 0;
    while (this.step(limit)) { guard += 1; if (guard > 200000) break; }
  };
  Engine.prototype.skip = function (customers) {
    var target = this.arrivals + customers;
    while (this.arrivals < target) this.step(Infinity);
  };

  Engine.prototype.arrive = function () {
    var c = { id: this.arrivals + 1, arrive: this.t, el: null, gen: 0, x: 0, y: 0, r: 0 };
    var sv = this.servers, best = -1, k;
    this.arrivals += 1;
    this.nextArrival = this.gap();
    // A free server takes the customer. If several are free, the one idle longest.
    for (k = 0; k < sv.length; k++) {
      if (!sv[k].cust && (best < 0 || sv[k].freeSince < sv[best].freeSince)) best = k;
    }
    if (best >= 0) this.start(c, best); else this.line.push(c);
  };
  Engine.prototype.start = function (c, k) {
    var w = this.t - c.arrive, service = this.drawS();
    record(this.S, service);
    this.waits[this.started % RING] = w;
    this.started += 1; this.sumWait += w;
    if (w <= 1e-9) this.noWait += 1;
    if (w > this.maxWait) this.maxWait = w;
    this.servers[k].cust = c; this.servers[k].end = this.t + service;
    this.busy += 1;
  };
  Engine.prototype.depart = function (k) {
    var sv = this.servers[k], c = sv.cust;
    this.departures += 1; this.sumFlow += this.t - c.arrive;
    sv.cust = null; sv.end = Infinity; sv.freeSince = this.t; this.busy -= 1;
    if (this.onDepart) this.onDepart(c);
    if (this.head < this.line.length) {
      c = this.line[this.head]; this.line[this.head] = null; this.head += 1;
      if (this.head > 2048 && this.head * 2 > this.line.length) {
        this.line = this.line.slice(this.head); this.head = 0;
      }
      this.start(c, k);
    }
  };

  // The note's formulas for the current inputs.
  function formulas(p) {
    var u = Queue.utilization(p.a, p.s, p.m);
    if (u >= 1) return { ok: false, u: u };
    var tq = Queue.timeInQueue(p.a, p.s, p.m, p.cva, p.cvs);
    return { ok: true, u: u, tq: tq, T: tq + p.s, is: p.s / p.a, iq: tq / p.a, i: (tq + p.s) / p.a };
  }
  // What the run has measured so far.
  function observed(e) {
    var t = e.t;
    return {
      u: t > 0 ? e.areaB / (e.p.m * t) : NaN,
      tq: e.started ? e.sumWait / e.started : NaN,
      T: e.departures ? e.sumFlow / e.departures : NaN,
      is: t > 0 ? e.areaB / t : NaN,
      iq: t > 0 ? e.areaQ / t : NaN,
      i: t > 0 ? (e.areaQ + e.areaB) / t : NaN,
      rate: t > 0 ? e.arrivals / t : NaN,
      s: e.S.n ? e.S.sum / e.S.n : NaN
    };
  }
  function longRun(p, customers, seed) {
    var e = new Engine(p, seed || 1);
    e.skip(customers);
    return { formula: formulas(p), observed: observed(e), noWait: e.noWait / e.started, minutes: e.t };
  }

  window.QueueLive = { Engine: Engine, formulas: formulas, observed: observed, longRun: longRun,
    expectedShares: expectedShares, sampler: sampler, rng: rng };

  /* ---------- small helpers for the page ---------- */

  var NS = "http://www.w3.org/2000/svg";
  function svg(tag, attrs, parent) {
    var e = document.createElementNS(NS, tag), k;
    for (k in attrs) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  }
  function html(tag, cls, parent, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    if (parent) parent.appendChild(e);
    return e;
  }
  function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); }
  function ok(x) { return typeof x === "number" && isFinite(x); }
  function whole(n) { return Math.round(n).toLocaleString("en-US"); }
  function num(x, d) { return !ok(x) ? "–" : Math.abs(x) >= 1000 ? whole(x) : x.toFixed(d); }
  function mins(x) { return ok(x) ? num(x, 1) + " min" : "–"; }
  function pct1(x) { return ok(x) ? (x * 100).toFixed(1) + "%" : "–"; }
  function clock(t) {
    var h = Math.floor(t / 60), mm = Math.floor(t % 60);
    if (h >= 100) return whole(t / 60) + " h";
    return h + " h " + (mm < 10 ? "0" : "") + mm + " min";
  }
  // Smallest of 1, 2, 5 times a power of ten that is at least v.
  function niceStep(v) {
    var p10 = Math.pow(10, Math.floor(Math.log(v) / Math.LN10)), r = v / p10;
    return (r <= 1 ? 1 : r <= 2 ? 2 : r <= 5 ? 5 : 10) * p10;
  }
  function tick(v) { return String(Math.round(v * 100) / 100); }

  /* ---------- the page ---------- */

  function mount() {
    var parts = {};
    document.querySelectorAll("[data-live]").forEach(function (el) { parts[el.dataset.live] = el; });
    if (!parts.controls || !window.Queue) return;

    var d = parts.controls.dataset;
    var p = {
      a: +d.a || 5, s: +d.s || 7, m: +d.m || 2,
      cva: d.cva == null ? 1 : +d.cva, cvs: d.cvs == null ? 1 : +d.cvs
    };
    var seed = Math.floor(Math.random() * 1e6) + 1;
    var eng, f, expA, expS;
    var playing = false, speed = 10, lastFrame = 0, lastSlow = 0, lastHist = 0;
    var metric = "q";                  // the chart shows the line ("q") or the system ("n")
    var ui = {}, slots = [], leaving = [], gen = 1, seen = 0;
    var MID = 118;                     // vertical centre of the animated diagram

    /* ----- inputs ----- */

    function buildControls(root) {
      html("p", "sim-title", root, "Inputs");
      html("p", "sim-sub", root, "Times are in minutes. Moving a slider starts a new run.");
      var controls = html("div", "sim-controls", root);
      function slider(label, min, max, step, key, fmt) {
        var row = html("label", "sim-control", controls);
        html("span", "", row, label);
        var input = html("input", "", row);
        input.type = "range"; input.min = min; input.max = max; input.step = step; input.value = p[key];
        var out = html("output", "", row, fmt(p[key]));
        input.addEventListener("input", function () {
          p[key] = +input.value; out.textContent = fmt(p[key]); restart();
        });
      }
      function minutes(v) { return v + " min"; }
      function cv(v) { return v.toFixed(1); }
      slider("Interarrival time, a", 1, 20, 1, "a", minutes);
      slider("Service time, s", 1, 20, 1, "s", minutes);
      slider("Servers, m", 1, 10, 1, "m", String);
      slider("CVa (arrivals)", 0, 2, 0.1, "cva", cv);
      slider("CVs (service)", 0, 2, 0.1, "cvs", cv);

      ui.summary = html("div", "sim-margin", root);

      var run = html("div", "sim-row live-run", root);
      ui.play = html("button", "primary", run, "Play");
      ui.play.type = "button";
      ui.play.addEventListener("click", function () { setPlaying(!playing); });
      var skip = html("button", "", run, "Skip ahead " + whole(SKIP) + " customers");
      skip.type = "button";
      skip.addEventListener("click", function () {
        eng.onDepart = null;
        eng.skip(SKIP);
        eng.onDepart = onDepart;
        resetDots();
        renderAll();
      });
      var again = html("button", "", run, "Start over");
      again.type = "button";
      again.addEventListener("click", function () { setPlaying(false); restart(); });

      var sp = html("div", "sim-row live-speed", root);
      html("span", "", sp, "Speed, in simulated minutes per second:");
      var seg = html("span", "live-seg", sp);
      seg.setAttribute("role", "group");
      seg.setAttribute("aria-label", "Speed, in simulated minutes per second");
      [2, 10, 30, 120, 600].forEach(function (v) {
        var b = html("button", "", seg, String(v));
        b.type = "button";
        b.setAttribute("aria-pressed", v === speed ? "true" : "false");
        b.addEventListener("click", function () {
          speed = v;
          Array.prototype.forEach.call(seg.children, function (o) { o.setAttribute("aria-pressed", o === b ? "true" : "false"); });
        });
      });
    }

    function renderSummary() {
      var text = "Arrival rate 1/a = " + num(60 / p.a, 1) + " per hour. " +
        "Capacity m × 1/s = " + (p.m > 1 ? p.m + " × " + num(60 / p.s, 1) + " = " : "") + num(p.m * 60 / p.s, 1) + " per hour. ";
      if (f.ok) {
        ui.summary.innerHTML = text + "Utilization u = s / (m × a) = " + p.s + " / (" + p.m + " × " + p.a + ") = <b>" + pct1(f.u) + "</b>.";
      } else if (f.u > 1) {
        ui.summary.innerHTML = text + "<b>Demand is above capacity.</b> The line grows without bound and the formulas do not apply.";
      } else {
        ui.summary.innerHTML = text + "<b>Demand equals capacity.</b> The formulas need utilization below 100%.";
      }
    }

    /* ----- the animated system ----- */

    function buildStage(root) {
      html("p", "sim-title", root, "The system");
      ui.stageSub = html("p", "sim-sub", root);
      var s = svg("svg", { class: "diagram live-stage", viewBox: "0 0 640 262", role: "img",
        "aria-label": "Animation of the system: customers arrive, wait in one line, are served by one of the servers and leave. The counts are in the boxes below." }, root);
      var mk = svg("marker", { id: "live-arrow", viewBox: "0 0 10 10", refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: "auto" }, svg("defs", {}, s));
      svg("path", { class: "head", d: "M0 0 L10 5 L0 10 z" }, mk);
      svg("text", { x: 6, y: MID - 10 }, s).textContent = "Arrivals";
      svg("path", { class: "flow", d: "M6 " + MID + " H94", "marker-end": "url(#live-arrow)" }, s);
      svg("rect", { class: "box", x: 100, y: MID - 52, width: 318, height: 104, rx: 16 }, s);
      ui.stage = s;
      ui.lineLabel = svg("text", { x: 259, "text-anchor": "middle" }, s);
      svg("path", { class: "flow", d: "M422 " + MID + " H454", "marker-end": "url(#live-arrow)" }, s);
      ui.serverG = svg("g", {}, s);
      ui.serverLabel = svg("text", { x: 432 }, s);
      ui.outArrow = svg("path", { class: "flow", "marker-end": "url(#live-arrow)" }, s);
      svg("text", { x: 566, y: MID + 4 }, s).textContent = "Departures";
      ui.dots = svg("g", {}, s);

      var tiles = html("div", "sim-tiles", root);
      function tile(label) {
        var t = html("div", "sim-tile", tiles);
        html("div", "label", t, label);
        return { value: html("div", "value", t), foot: html("div", "foot", t) };
      }
      ui.tTime = tile("Simulated time");
      ui.tArr = tile("Arrivals");
      ui.tDep = tile("Departures");
      ui.tNow = tile("In the system now");
    }

    function layoutServers() {
      var m = p.m, sz = m <= 4 ? 30 : m <= 6 ? 26 : m <= 8 ? 21 : 18, gap = m <= 4 ? 8 : 4;
      var total = m * sz + (m - 1) * gap, top = MID - total / 2, k, y;
      clear(ui.serverG);
      slots = [];
      for (k = 0; k < m; k++) {
        y = top + k * (sz + gap);
        svg("rect", { class: "box", x: 462, y: y, width: sz, height: sz, rx: 4 }, ui.serverG);
        slots.push({ x: 462 + sz / 2, y: y + sz / 2 });
      }
      ui.serverR = Math.min(7, sz / 2 - 3);
      // The drawing is as tall as the taller of the line and the column of servers.
      var yTop = Math.min(MID - 52, top) - 8, labelY = Math.max(MID + 52, top + total) + 20;
      ui.stage.setAttribute("viewBox", "0 " + yTop + " 640 " + (labelY + 10 - yTop));
      ui.lineLabel.setAttribute("y", labelY);
      ui.serverLabel.setAttribute("y", labelY);
      ui.outArrow.setAttribute("d", "M" + (462 + sz + 6) + " " + MID + " H558");
      ui.stageSub.textContent = "One line, " + (m === 1 ? "one server" : m + " identical servers") + ", first come, first served. Each dot is a customer.";
    }

    function resetDots() {
      clear(ui.dots);
      leaving = []; gen += 1; seen = eng.arrivals;
      moveDots(0, true);
    }
    function onDepart(c) {
      if (!c.el || c.gen !== gen) return;
      if (leaving.length < 40) leaving.push(c);
      else ui.dots.removeChild(c.el);
    }
    function place(c, tx, ty, r, k, snap) {
      if (!c.el || c.gen !== gen) {
        if (snap) { c.x = tx; c.y = ty; }
        else if (c.id > seen) { c.x = -8; c.y = MID; }      // just arrived: comes in from the left
        else { c.x = 108; c.y = MID + 28; }                 // was waiting beyond the drawn part of the line
        c.el = svg("circle", { class: "unit", r: r }, ui.dots);
        c.gen = gen; c.r = r;
      }
      c.x += (tx - c.x) * k; c.y += (ty - c.y) * k;
      if (c.r !== r) { c.el.setAttribute("r", r); c.r = r; }
      c.el.setAttribute("cx", c.x.toFixed(1)); c.el.setAttribute("cy", c.y.toFixed(1));
    }
    function moveDots(dt, snap) {
      var k = snap ? 1 : 1 - Math.exp(-dt * 9), n = eng.inLine(), i, c;
      for (i = 0; i < n && i < SLOTS; i++) {
        place(eng.line[eng.head + i], 402 - (i % PER_ROW) * 19, MID - 28 + Math.floor(i / PER_ROW) * 28, 7, k, snap);
      }
      for (i = 0; i < eng.servers.length; i++) {
        c = eng.servers[i].cust;
        if (c) place(c, slots[i].x, slots[i].y, ui.serverR, k, snap);
      }
      for (i = leaving.length - 1; i >= 0; i--) {
        c = leaving[i];
        c.x += dt * 420;
        if (snap || c.x > 650) { ui.dots.removeChild(c.el); leaving.splice(i, 1); }
        else c.el.setAttribute("cx", c.x.toFixed(1));
      }
      seen = eng.arrivals;
    }

    function renderStage() {
      var n = eng.inLine();
      ui.lineLabel.textContent = "Line: " + whole(n) + " waiting" + (n > SLOTS ? " (" + SLOTS + " shown)" : "");
      ui.serverLabel.textContent = "Servers (m = " + p.m + "): " + eng.busy + " busy";
      ui.tTime.value.textContent = clock(eng.t);
      ui.tTime.foot.textContent = "since the start of the run";
      ui.tArr.value.textContent = whole(eng.arrivals);
      ui.tArr.foot.textContent = eng.t > 0 ? num(eng.arrivals / eng.t * 60, 1) + " per hour so far" : "";
      ui.tDep.value.textContent = whole(eng.departures);
      ui.tDep.foot.textContent = "customers served";
      ui.tNow.value.textContent = whole(n + eng.busy);
      ui.tNow.foot.textContent = whole(n) + " in line, " + eng.busy + " in service";
    }

    /* ----- customers over time ----- */

    function buildChart(root) {
      ui.chartTitle = html("p", "sim-title", root);
      html("p", "sim-sub", root, "Since the start of the run. The time axis is rescaled as the run gets longer. Rare peaks above the top of the chart are cut off.");
      var row = html("div", "sim-row", root);
      var name = "live-metric-" + Math.random().toString(36).slice(2);
      function radio(label, value) {
        var l = html("label", "", row), r = html("input", "", l);
        r.type = "radio"; r.name = name; r.checked = value === metric;
        html("span", "", l, label);
        r.addEventListener("change", function () { metric = value; renderChart(); });
      }
      radio("Customers in line", "q");
      radio("Customers in the system", "n");

      var legend = html("div", "sim-legend", root);
      function key(cls) {
        var item = html("span", "", legend);
        var k = svg("svg", { width: 28, height: 8, "aria-hidden": "true" }, item);
        svg("line", { class: cls, x1: 0, x2: 28, y1: 4, y2: 4 }, k);
        return html("span", "", item);
      }
      ui.legNow = key("key now"); ui.legAvg = key("key"); ui.legFormula = key("key best");

      var wrap = html("div", "sim-chart static", root);
      ui.chart = svg("svg", { viewBox: "0 0 640 250", role: "img" }, wrap);
    }

    function renderChart() {
      var W = 640, H = 250, mg = { l: 40, r: 14, t: 14, b: 42 };
      var pw = W - mg.l - mg.r, ph = H - mg.t - mg.b;
      var sm = eng.samples, now = metric === "n" ? sm.n : sm.q, avg = metric === "n" ? sm.an : sm.aq;
      var target = f.ok ? (metric === "n" ? f.i : f.iq) : NaN;
      var current = eng.inLine() + (metric === "n" ? eng.busy : 0);
      var o = observed(eng), average = metric === "n" ? o.i : o.iq;
      var what = metric === "n" ? "in the system" : "in line";
      var symbol = metric === "n" ? "I" : "Iq";
      var chart = ui.chart, i, v;

      var xMax = Math.max(eng.t, 12 * p.a);
      var sorted = now.slice().sort(function (p1, p2) { return p1 - p2; });
      var top = Math.max(4, sorted[Math.floor(0.98 * (sorted.length - 1))] * 1.15);
      if (ok(target)) top = Math.max(top, target * 1.6);
      if (ok(average)) top = Math.max(top, average * 1.6);
      var yStep = niceStep(top / 4), yMax = yStep * 4;
      function x(t) { return mg.l + t / xMax * pw; }
      function y(n) { return mg.t + (yMax - Math.min(n, yMax)) / yMax * ph; }

      clear(chart);
      for (i = 0; i <= 4; i++) {
        v = yStep * i;
        svg("line", { class: "grid", x1: mg.l, x2: W - mg.r, y1: y(v), y2: y(v) }, chart);
        svg("text", { class: "axis-text", x: mg.l - 8, y: y(v) + 4, "text-anchor": "end" }, chart).textContent = tick(v);
      }
      var unit = xMax >= 240 ? 60 : 1, tStep = niceStep(xMax / unit / 6) * unit;
      for (v = 0; v <= xMax + 1e-9; v += tStep) {
        svg("text", { class: "axis-text", x: x(v), y: H - mg.b + 16, "text-anchor": "middle" }, chart).textContent = tick(v / unit);
      }
      svg("text", { class: "axis-title", x: mg.l + pw / 2, y: H - 6, "text-anchor": "middle" }, chart).textContent =
        unit === 60 ? "Time (hours)" : "Time (minutes)";

      var dNow = "M" + x(0).toFixed(1) + " " + y(0).toFixed(1), dAvg = "";
      for (i = 1; i < now.length; i++) dNow += " H" + x(sm.t[i]).toFixed(1) + " V" + y(now[i]).toFixed(1);
      dNow += " H" + x(eng.t).toFixed(1) + " V" + y(current).toFixed(1);
      for (i = 1; i < avg.length; i++) dAvg += (dAvg ? " L" : "M") + x(sm.t[i]).toFixed(1) + " " + y(avg[i]).toFixed(1);
      if (ok(average) && eng.t > 0) dAvg += (dAvg ? " L" : "M") + x(eng.t).toFixed(1) + " " + y(average).toFixed(1);
      svg("path", { class: "curve now", d: dNow }, chart);
      if (ok(target)) svg("line", { class: "best", x1: mg.l, x2: W - mg.r, y1: y(target), y2: y(target) }, chart);
      if (dAvg) svg("path", { class: "curve", d: dAvg }, chart);

      ui.chartTitle.textContent = "Customers " + what + " over time";
      ui.legNow.textContent = "Now: " + whole(current);
      ui.legAvg.textContent = "Running average: " + num(average, 2);
      ui.legFormula.textContent = ok(target) ? "Formula, " + symbol + ": " + num(target, 2) : "Formula: does not apply";
      chart.setAttribute("aria-label", "Chart of the number of customers " + what + " over time. Now: " + whole(current) +
        ". Running average: " + num(average, 2) + ". " + (ok(target) ? "Formula: " + num(target, 2) + "." : ""));
    }

    /* ----- formulas next to the simulation ----- */

    var ROWS = [
      ["u", "Utilization, <var>u</var>", "<var>s</var> / (<var>m</var> × <var>a</var>)", pct1],
      ["tq", "Time in queue, <var>T<sub>q</sub></var>",
        "<var>a</var> × <var>u</var><sup>√(2(<var>m</var>+1))</sup> / (1 − <var>u</var>) × (CV<sub>a</sub><sup>2</sup> + CV<sub>s</sub><sup>2</sup>) / 2", mins],
      ["T", "Flow time, <var>T</var>", "<var>T<sub>q</sub></var> + <var>s</var>", mins],
      ["is", "In service, <var>I<sub>s</sub></var>", "1/<var>a</var> × <var>s</var>", function (v) { return num(v, 2); }],
      ["iq", "In line, <var>I<sub>q</sub></var>", "1/<var>a</var> × <var>T<sub>q</sub></var>", function (v) { return num(v, 2); }],
      ["i", "In the system, <var>I</var>", "1/<var>a</var> × <var>T</var>", function (v) { return num(v, 2); }]
    ];

    function buildTable(root) {
      html("p", "sim-title", root, "Formulas and simulation");
      ui.tableSub = html("p", "sim-sub", root);
      var scroll = html("div", "live-scroll", root);
      var table = html("table", "live-table four", scroll);
      var head = html("tr", "", html("thead", "", table));
      ["Quantity", "Formula", "Formula value", "Observed"].forEach(function (h) { html("th", "", head, h); });
      var body = html("tbody", "", table);
      ui.cells = {};
      ROWS.forEach(function (r) {
        var tr = html("tr", "", body);
        html("td", "", tr).innerHTML = r[1];
        html("td", "", tr).innerHTML = r[2];
        ui.cells[r[0]] = { formula: html("td", "", tr), observed: html("td", "", tr) };
      });
      ui.status = html("p", "sim-margin live-status", root);
    }

    function renderTable() {
      var o = observed(eng);
      ROWS.forEach(function (r) {
        ui.cells[r[0]].formula.textContent = f.ok ? r[3](f[r[0]]) : "–";
        ui.cells[r[0]].observed.textContent = r[3](o[r[0]]);
      });
      ui.tableSub.textContent = eng.arrivals
        ? "Observed over " + clock(eng.t) + " and " + whole(eng.arrivals) + " arrivals."
        : "Press Play to start measuring.";
    }
    function renderStatus() {
      var text;
      if (f.u > 1) {
        text = "<b>s / (m × a) = " + pct1(f.u) + ".</b> Demand is above capacity, so the formulas do not apply. The servers are busy all the time and the line grows for as long as the run lasts.";
      } else if (!f.ok && p.cva === 0 && p.cvs === 0) {
        text = "<b>Demand equals capacity and there is no variability.</b> The servers are busy all the time and no line forms. The formulas need utilization below 100%, so they do not apply.";
      } else if (!f.ok) {
        text = "<b>Demand equals capacity.</b> There is no spare capacity to absorb the variability, so the line does not settle down. The formulas need utilization below 100%, so they do not apply.";
      } else if (p.cva === 0 && p.cvs === 0) {
        text = "<b>No variability.</b> Every customer is finished before a server is needed again, so no line forms. The formula gives the same answer: a time in queue of 0.";
      } else if (p.m === 1 && p.cva === 1) {
        text = "<b>With one server and CVa = 1, the formula for the time in queue is exact.</b> In a long run the observed values settle on the formula values.";
      } else {
        text = "<b>For these inputs the formula for the time in queue is an approximation.</b> In a long run the observed values settle near the formula values, not exactly on them. In percentage terms the gap shrinks as utilization rises.";
      }
      ui.status.innerHTML = text;
    }

    /* ----- Little's Law ----- */

    function buildLittle(root) {
      html("p", "sim-title", root, "Little's Law, measured two ways");
      ui.littleSub = html("p", "sim-sub", root);
      var scroll = html("div", "live-scroll", root);
      var table = html("table", "live-table", scroll);
      var head = html("tr", "", html("thead", "", table));
      ["Part of the system", "Flow rate × average time", "Average number counted"].forEach(function (h) { html("th", "", head, h); });
      var body = html("tbody", "", table);
      ui.little = {};
      [["is", "Servers"], ["iq", "Line"], ["i", "Whole system"]].forEach(function (r) {
        var tr = html("tr", "", body);
        html("td", "", tr, r[1]);
        ui.little[r[0]] = { product: html("td", "", tr), counted: html("td", "", tr) };
      });
    }
    function renderLittle() {
      var o = observed(eng);
      function row(key, time, symbol) {
        var c = ui.little[key];
        c.product.textContent = ok(o.rate) && ok(time) ? num(o.rate, 3) + " × " + num(time, 2) + " = " + num(o.rate * time, 2) : "–";
        c.counted.innerHTML = symbol + " = " + num(o[key], 2);
      }
      row("is", o.s, "<var>I<sub>s</sub></var>");
      row("iq", o.tq, "<var>I<sub>q</sub></var>");
      row("i", o.T, "<var>I</var>");
      ui.littleSub.textContent = "Flow rate in customers per minute, times in minutes. Observed flow rate " + num(o.rate, 3) +
        " per minute; the slider sets 1/a = " + num(1 / p.a, 3) + ".";
    }

    /* ----- histograms ----- */

    // One histogram. lead: an extra first bar (customers who did not wait).
    function Hist(parent, label, lead) {
      this.W = 300; this.H = 170;
      this.lead = lead;
      this.label = label;
      this.wrap = html("div", "sim-chart static", parent);
      this.svg = svg("svg", { viewBox: "0 0 " + this.W + " " + this.H, role: "img" }, this.wrap);
    }
    // o: { shares, over, expected (or null), xMax, leadShare, marks: [{ x, cls, text }] , summary }
    Hist.prototype.draw = function (o) {
      var W = this.W, H = this.H, s = this.svg, mg = { l: 6, r: 6, t: 20, b: 34 };
      var leadW = this.lead ? 40 : 0, overW = 38, overGap = 16;
      var x0 = mg.l + leadW, x1 = W - mg.r - overW, pw = x1 - x0, ph = H - mg.t - mg.b, bw = pw / BINS;
      var top = 0.02, i, h;
      for (i = 0; i < BINS; i++) {
        if (o.shares[i] > top) top = o.shares[i];
        if (o.expected && o.expected[i] > top) top = o.expected[i];
      }
      if (o.over > top) top = o.over;
      if (o.expected && o.expected[BINS] > top) top = o.expected[BINS];
      if (this.lead && o.leadShare > top) top = o.leadShare;
      top *= 1.06;
      function y(v) { return mg.t + (top - v) / top * ph; }
      function bar(xl, w, share, cls) {
        h = share / top * ph;
        if (h > 0) svg("rect", { class: cls, x: (xl + 0.6).toFixed(1), y: (mg.t + ph - h).toFixed(1), width: (w - 1.2).toFixed(1), height: h.toFixed(1) }, s);
      }
      clear(s);
      svg("line", { class: "grid", x1: mg.l, x2: W - mg.r, y1: mg.t + ph, y2: mg.t + ph }, s);
      if (this.lead) {
        bar(mg.l, leadW - 10, o.leadShare, "bar lead");
        svg("text", { class: "axis-text", x: mg.l + (leadW - 10) / 2, y: H - mg.b + 14, "text-anchor": "middle" }, s).textContent = "no";
        svg("text", { class: "axis-text", x: mg.l + (leadW - 10) / 2, y: H - mg.b + 26, "text-anchor": "middle" }, s).textContent = "wait";
      }
      for (i = 0; i < BINS; i++) bar(x0 + i * bw, bw, o.shares[i], "bar");
      bar(x1 + overGap, overW - overGap, o.over, "bar");
      svg("text", { class: "axis-text", x: x1 + overGap + (overW - overGap) / 2, y: H - mg.b + 14, "text-anchor": "middle" }, s).textContent = "more";
      for (i = 0; i <= 4; i++) {
        svg("text", { class: "axis-text", x: x0 + pw * i / 4, y: H - mg.b + 14, "text-anchor": "middle" }, s).textContent = tick(o.xMax * i / 4);
      }
      svg("text", { class: "axis-title", x: x0 + pw / 2, y: H - 4, "text-anchor": "middle" }, s).textContent = "Minutes";
      if (o.expected) {
        var dd = "M" + x0.toFixed(1) + " " + y(o.expected[0]).toFixed(1);
        for (i = 0; i < BINS; i++) dd += " V" + y(o.expected[i]).toFixed(1) + " H" + (x0 + (i + 1) * bw).toFixed(1);
        svg("path", { class: "outline", d: dd }, s);
        svg("path", { class: "outline", d: "M" + (x1 + overGap) + " " + y(o.expected[BINS]).toFixed(1) + " H" + (x1 + overW) }, s);
      }
      (o.marks || []).forEach(function (mk) {
        if (!ok(mk.x) || mk.x > o.xMax) return;
        var xx = x0 + mk.x / o.xMax * pw;
        svg("line", { class: "mark " + mk.cls, x1: xx, x2: xx, y1: mg.t - 4, y2: mg.t + ph }, s);
        svg("text", { class: "point-label", x: xx + (mk.left ? -4 : 4), y: mg.t - 8, "text-anchor": mk.left ? "end" : "start" }, s).textContent = mk.text;
      });
      s.setAttribute("aria-label", this.label + ". " + o.summary);
    };

    function legend(parent, items) {
      var lg = html("div", "sim-legend", parent);
      items.forEach(function (it) {
        var item = html("span", "", lg);
        if (it[0] === "swatch") html("i", "live-swatch" + (it[2] ? " " + it[2] : ""), item);
        else svg("line", { class: it[0], x1: 0, x2: 28, y1: 4, y2: 4 }, svg("svg", { width: 28, height: 8, "aria-hidden": "true" }, item));
        html("span", "", item, it[1]);
      });
    }

    function buildTimes(root) {
      legend(root, [["swatch", "Observed in this run"], ["key outline", "Set by the sliders"]]);
      var pair = html("div", "live-pair", root);
      function block(title, label) {
        var b = html("div", "", pair);
        html("p", "sim-title", b, title);
        var sub = html("p", "sim-sub", b);
        var hist = new Hist(b, label, false);
        return { sub: sub, hist: hist, caption: html("p", "live-caption", b) };
      }
      ui.hA = block("Interarrival times", "Histogram of interarrival times");
      ui.hS = block("Service times", "Histogram of service times");
    }
    function renderTimes() {
      function one(block, tl, mean, cv, expected, symbol, what) {
        var shares = [], i, avg = tl.n ? tl.sum / tl.n : NaN;
        var sd = tl.n > 1 ? Math.sqrt(Math.max(0, tl.sum2 / tl.n - avg * avg)) : NaN;
        for (i = 0; i < BINS; i++) shares.push(tl.n ? tl.bins[i] / tl.n : 0);
        var summary = tl.n > 1
          ? "Observed: average " + num(avg, 2) + " min, standard deviation " + num(sd, 2) + " min, CV " + num(sd / avg, 2) + ", from " + whole(tl.n) + " " + what + "."
          : "Nothing observed yet.";
        block.sub.textContent = "Average " + symbol + " = " + mean + " min, CV = " + cv.toFixed(1) + ", so the standard deviation is " + num(mean * cv, 1) + " min.";
        block.hist.draw({ shares: shares, over: tl.n ? tl.bins[BINS] / tl.n : 0, expected: expected, xMax: 4 * mean,
          marks: [{ x: mean, cls: "", text: symbol + " = " + mean }], summary: summary });
        block.caption.textContent = summary;
      }
      one(ui.hA, eng.A, p.a, p.cva, expA, "a", "interarrival times");
      one(ui.hS, eng.S, p.s, p.cvs, expS, "s", "service times");
    }

    function buildWaits(root) {
      html("p", "sim-title", root, "Time in queue, customer by customer");
      ui.waitSub = html("p", "sim-sub", root);
      legend(root, [["swatch", "Did not wait", "lead"], ["swatch", "Waited"], ["key mark", "Observed average"], ["key best", "Formula"]]);
      ui.hW = new Hist(root, "Histogram of individual times in queue", true);
      ui.hW.W = 640; ui.hW.H = 220;
      ui.hW.svg.setAttribute("viewBox", "0 0 640 220");
      ui.waitCaption = html("p", "live-caption", root);
    }
    function renderWaits() {
      var n = Math.min(eng.started, RING), w = eng.waits, i, sum = 0, zero = 0, over = 0, shares = [];
      for (i = 0; i < BINS; i++) shares.push(0);
      for (i = 0; i < n; i++) { sum += w[i]; if (w[i] <= 1e-6) zero += 1; }
      var mean = n ? sum / n : 0, waitedMean = n > zero ? sum / (n - zero) : 0;
      var xMax = 4 * niceStep(Math.max(p.s / 4, 5 * waitedMean / 4, f.ok ? f.tq / 2 : 0));
      for (i = 0; i < n; i++) {
        if (w[i] <= 1e-6) continue;
        if (w[i] >= xMax) over += 1; else shares[Math.floor(w[i] / xMax * BINS)] += 1;
      }
      for (i = 0; i < BINS; i++) shares[i] = n ? shares[i] / n : 0;
      var o = observed(eng);
      var summary = n
        ? pct1(eng.noWait / eng.started) + " of customers did not wait. Average time in queue " + mins(o.tq) +
          (f.ok ? " (formula " + mins(f.tq) + ")" : "") + ". Longest wait " + mins(eng.maxWait) + "."
        : "Nothing observed yet.";
      var close = f.ok && n && Math.abs(f.tq - mean) / xMax < 0.2;
      ui.hW.draw({ shares: shares, over: n ? over / n : 0, expected: null, xMax: xMax, leadShare: n ? zero / n : 0,
        marks: [
          { x: n ? mean : NaN, cls: "", text: "observed", left: close && mean < f.tq },
          { x: f.ok ? f.tq : NaN, cls: "formula", text: "formula", left: close && mean >= f.tq }
        ], summary: summary });
      ui.waitSub.textContent = n < eng.started
        ? "The most recent " + whole(RING) + " customers who have started service."
        : "Every customer who has started service in this run.";
      ui.waitCaption.textContent = summary;
    }

    /* ----- running the page ----- */

    function renderNumbers() { renderStage(); renderChart(); renderTable(); renderLittle(); }
    function renderHists() { renderTimes(); renderWaits(); }
    function renderAll() { renderNumbers(); renderHists(); }

    function restart() {
      seed += 1;
      eng = new Engine(p, seed);
      eng.onDepart = onDepart;
      f = formulas(p);
      expA = expectedShares(p.a, p.cva);
      expS = expectedShares(p.s, p.cvs);
      layoutServers();
      resetDots();
      renderSummary();
      renderStatus();
      renderAll();
    }

    function frame(now) {
      if (!playing) return;
      var dt = Math.min(0.25, (now - lastFrame) / 1000);
      lastFrame = now;
      if (dt > 0) {
        eng.advance(eng.t + dt * speed);
        moveDots(dt, false);
      }
      if (now - lastSlow > 200) { renderNumbers(); lastSlow = now; }
      if (now - lastHist > 600) { renderHists(); lastHist = now; }
      window.requestAnimationFrame(frame);
    }
    function setPlaying(v) {
      playing = v;
      ui.play.textContent = v ? "Pause" : "Play";
      if (v) {
        lastFrame = window.performance.now();
        window.requestAnimationFrame(frame);
      } else {
        moveDots(0, true);
        renderAll();
      }
    }

    buildControls(parts.controls);
    if (parts.stage) buildStage(parts.stage);
    if (parts.chart) buildChart(parts.chart);
    if (parts.table) buildTable(parts.table);
    if (parts.little) buildLittle(parts.little);
    if (parts.times) buildTimes(parts.times);
    if (parts.waits) buildWaits(parts.waits);
    restart();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mount);
  else mount();
})();
