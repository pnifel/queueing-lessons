/* Queue components. Reusable in any lesson.

   1. Formulas from the note, for other components and later lessons:
        Queue.utilization(a, s, m)                 u = s / (m × a)
        Queue.timeInQueue(a, s, m, cva, cvs)       Tq = a × u^sqrt(2(m+1)) / (1 − u) × (CVa² + CVs²) / 2
        Queue.simulate({a, s, m, random, seed, horizon})

   2. A one-day simulation of the basic queueing model:
        <div class="sim queue-sim" data-a="10" data-s="7" data-m="1"></div>
      Times are in minutes. The day is 8 hours. "Random" draws interarrival
      and service times from exponential distributions with the chosen averages. */
(function () {
  "use strict";

  function utilization(a, s, m) { return s / (m * a); }
  function timeInQueue(a, s, m, cva, cvs) {
    var u = utilization(a, s, m);
    if (u >= 1) return Infinity;
    return a * Math.pow(u, Math.sqrt(2 * (m + 1))) / (1 - u) * (cva * cva + cvs * cvs) / 2;
  }

  // Small seeded random number generator (mulberry32), so a day can be replayed.
  function rng(seed) {
    var t = seed >>> 0;
    return function () {
      t = (t + 0x6D2B79F5) >>> 0;
      var r = Math.imul(t ^ (t >>> 15), 1 | t);
      r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
      return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
    };
  }

  // First-come, first-served, m identical servers.
  function simulate(p) {
    var ra = rng(p.seed * 2 + 1), rs = rng(p.seed * 2 + 2);
    var free = [], i, t = 0, customers = [];
    for (i = 0; i < p.m; i++) free.push(0);
    for (;;) {
      t += p.random ? -p.a * Math.log(1 - ra()) : p.a;
      if (t > p.horizon) break;
      var service = p.random ? -p.s * Math.log(1 - rs()) : p.s;
      var k = 0;
      for (i = 1; i < p.m; i++) if (free[i] < free[k]) k = i;
      var start = Math.max(t, free[k]);
      free[k] = start + service;
      customers.push({ arrive: t, start: start, wait: start - t });
    }
    // Number waiting in line over time, as steps.
    var events = [];
    customers.forEach(function (c) {
      if (c.wait > 1e-9) {
        events.push({ t: c.arrive, d: 1 });
        if (c.start <= p.horizon) events.push({ t: c.start, d: -1 });
      }
    });
    events.sort(function (x, y) { return x.t - y.t || y.d - x.d; });
    var steps = [{ t: 0, n: 0 }], n = 0, longest = 0;
    events.forEach(function (e) {
      n += e.d;
      if (n > longest) longest = n;
      steps.push({ t: e.t, n: n });
    });
    var total = 0, waited = 0;
    customers.forEach(function (c) { total += c.wait; if (c.wait > 1e-9) waited += 1; });
    return {
      customers: customers, steps: steps, longest: longest,
      averageWait: customers.length ? total / customers.length : 0,
      shareWaited: customers.length ? waited / customers.length : 0
    };
  }

  window.Queue = { utilization: utilization, timeInQueue: timeInQueue, simulate: simulate };

  var NS = "http://www.w3.org/2000/svg";
  function svg(tag, attrs, parent) {
    var e = document.createElementNS(NS, tag);
    for (var k in attrs) e.setAttribute(k, attrs[k]);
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
  function one(x) { return (Math.round(x * 10) / 10).toFixed(1); }
  function pct(x) { return Math.round(x * 100) + "%"; }
  function clock(t) { var h = Math.floor(t / 60), mm = Math.floor(t % 60); return h + " h " + (mm < 10 ? "0" : "") + mm + " min"; }

  function build(root) {
    var d = root.dataset;
    var p = { a: +d.a, s: +d.s, m: +d.m, random: false, seed: 1, horizon: 480 };
    var result;

    html("p", "sim-title", root, "Customers waiting in line during one 8-hour day");
    var sub = html("p", "sim-sub", root);

    var controls = html("div", "sim-controls", root);
    function slider(label, min, max, value, fmt, key) {
      var row = html("label", "sim-control", controls);
      html("span", "", row, label);
      var input = html("input", "", row);
      input.type = "range"; input.min = min; input.max = max; input.step = 1; input.value = value;
      var out = html("output", "", row, fmt(value));
      input.addEventListener("input", function () { p[key] = +input.value; out.textContent = fmt(p[key]); run(); });
    }
    slider("Interarrival time, a", 4, 20, p.a, function (v) { return v + " min"; }, "a");
    slider("Service time, s", 1, 20, p.s, function (v) { return v + " min"; }, "s");
    slider("Servers, m", 1, 4, p.m, function (v) { return String(v); }, "m");

    var row = html("div", "sim-row", controls);
    var name = "queue-var-" + Math.random().toString(36).slice(2);
    function radio(label, value) {
      var l = html("label", "", row);
      var r = html("input", "", l);
      r.type = "radio"; r.name = name; r.checked = (value === p.random);
      html("span", "", l, label);
      r.addEventListener("change", function () { p.random = value; again.disabled = !value; run(); });
    }
    radio("No variability", false);
    radio("Random arrivals and service", true);
    var again = html("button", "", row, "Run another day");
    again.type = "button"; again.disabled = true;
    again.addEventListener("click", function () { p.seed += 1; run(); });

    var W = 640, H = 260, mg = { l: 40, r: 14, t: 14, b: 42 };
    var pw = W - mg.l - mg.r, ph = H - mg.t - mg.b;
    var wrap = html("div", "sim-chart", root);
    var chart = svg("svg", { viewBox: "0 0 " + W + " " + H, role: "img",
      "aria-label": "Step chart of the number of customers waiting in line over one day. An hourly summary is in the table below the chart." }, wrap);
    var tip = html("div", "sim-tip", wrap); tip.hidden = true;
    var yMax = 5;
    function x(t) { return mg.l + t / p.horizon * pw; }
    function y(n) { return mg.t + (yMax - n) / yMax * ph; }

    var tiles = html("div", "sim-tiles", root);
    tiles.setAttribute("aria-live", "polite");
    function tile(label) {
      var t = html("div", "sim-tile", tiles);
      html("div", "label", t, label);
      return { value: html("div", "value", t), foot: html("div", "foot", t) };
    }
    var tCap = tile("Capacity"), tUtil = tile("Utilization"), tWait = tile("Average wait in line"), tLong = tile("Longest line");

    var details = html("details", "", root);
    html("summary", "", details, "Show the day hour by hour");
    var table = html("table", "", details);

    function waitingAt(t) {
      var n = 0;
      for (var i = 0; i < result.steps.length && result.steps[i].t <= t; i++) n = result.steps[i].n;
      return n;
    }

    function draw() {
      while (chart.firstChild) chart.removeChild(chart.firstChild);
      yMax = result.longest <= 5 ? 5 : Math.ceil(result.longest / 5) * 5;
      for (var i = 0; i <= 5; i++) {
        var v = yMax * i / 5;
        svg("line", { class: "grid", x1: mg.l, x2: W - mg.r, y1: y(v), y2: y(v) }, chart);
        svg("text", { class: "axis-text", x: mg.l - 8, y: y(v) + 4, "text-anchor": "end" }, chart).textContent = v;
      }
      for (var h = 0; h <= 8; h++) {
        svg("text", { class: "axis-text", x: x(h * 60), y: H - mg.b + 16, "text-anchor": "middle" }, chart).textContent = h;
      }
      svg("text", { class: "axis-title", x: mg.l + pw / 2, y: H - 6, "text-anchor": "middle" }, chart).textContent = "Time (hours)";
      var dpath = "M" + x(0).toFixed(1) + " " + y(0).toFixed(1);
      result.steps.forEach(function (s) { dpath += " H" + x(s.t).toFixed(1) + " V" + y(s.n).toFixed(1); });
      dpath += " H" + x(p.horizon).toFixed(1);
      svg("path", { class: "curve step", d: dpath }, chart);
      svg("line", { class: "cross", id: "", y1: mg.t, y2: H - mg.b, visibility: "hidden" }, chart);
    }

    function run() {
      result = simulate(p);
      var ratio = utilization(p.a, p.s, p.m);
      sub.textContent = "One customer every " + p.a + " minutes on average. " +
        (p.m === 1 ? "The server takes " : "Each of the " + p.m + " servers takes ") + p.s + " minutes per customer on average. " +
        (p.random ? "Times vary from customer to customer." : "Every time is exactly the average.");
      draw();

      tCap.value.textContent = one(p.m * 60 / p.s);
      tCap.foot.textContent = "per hour; arrivals " + one(60 / p.a) + " per hour";
      tUtil.value.textContent = pct(Math.min(1, ratio));
      tUtil.foot.textContent = ratio > 1 ? "demand exceeds capacity" : ratio === 1 ? "no spare capacity" : "idle " + pct(1 - ratio) + " of the time";
      tWait.value.textContent = one(result.averageWait) + " min";
      tWait.foot.textContent = pct(result.shareWaited) + " of " + result.customers.length + " customers waited";
      tLong.value.textContent = result.longest;
      tLong.foot.textContent = result.longest === 1 ? "customer" : "customers";

      table.innerHTML = "";
      var head = html("tr", "", html("thead", "", table));
      ["Hour", "Arrivals", "Average wait (min)", "In line at end of hour"].forEach(function (hd) { html("th", "", head, hd); });
      var body = html("tbody", "", table);
      for (var h = 1; h <= 8; h++) {
        var inHour = result.customers.filter(function (c) { return c.arrive > (h - 1) * 60 && c.arrive <= h * 60; });
        var sum = 0; inHour.forEach(function (c) { sum += c.wait; });
        var tr = html("tr", "", body);
        [String(h), String(inHour.length), inHour.length ? one(sum / inHour.length) : "0.0", String(waitingAt(h * 60))]
          .forEach(function (c) { html("td", "", tr, c); });
      }
    }

    chart.addEventListener("pointermove", function (evt) {
      var r = chart.getBoundingClientRect();
      var px = (evt.clientX - r.left) / r.width * W;
      var t = Math.min(p.horizon, Math.max(0, (px - mg.l) / pw * p.horizon));
      var n = waitingAt(t), cross = chart.querySelector(".cross");
      cross.setAttribute("x1", x(t)); cross.setAttribute("x2", x(t)); cross.setAttribute("visibility", "visible");
      tip.hidden = false;
      tip.innerHTML = clock(t) + " · <b>" + n + "</b> waiting";
      tip.style.left = Math.min(r.width - 80, Math.max(80, x(t) / W * r.width)) + "px";
      tip.style.top = (y(n) / H * r.height) + "px";
    });
    chart.addEventListener("pointerleave", function () {
      var cross = chart.querySelector(".cross");
      if (cross) cross.setAttribute("visibility", "hidden");
      tip.hidden = true;
    });

    run();
  }

  function two(x) { return x.toFixed(2); }
  function fac(x) { var s = x.toFixed(3); return s.charAt(s.length - 1) === "0" ? x.toFixed(2) : s; }
  function addSlider(parent, label, min, max, step, value, fmt, onChange) {
    var row = html("label", "sim-control", parent);
    html("span", "", row, label);
    var input = html("input", "", row);
    input.type = "range"; input.min = min; input.max = max; input.step = step; input.value = value;
    var out = html("output", "", row, fmt(value));
    input.addEventListener("input", function () { var v = +input.value; out.textContent = fmt(v); onChange(v); });
    return input;
  }
  function addTile(parent, label) {
    var t = html("div", "sim-tile", parent);
    html("div", "label", t, label);
    return { value: html("div", "value", t), foot: html("div", "foot", t) };
  }

  /* 3. Time-in-queue calculator (lesson 2):
        <div class="sim queue-calc" data-a="10" data-s="7" data-m="1" data-cva="1" data-cvs="1"></div> */
  function buildCalc(root) {
    var d = root.dataset;
    var p = { a: +d.a, s: +d.s, m: +d.m, cva: +d.cva, cvs: +d.cvs };
    html("p", "sim-title", root, "Time in queue calculator");
    html("p", "sim-sub", root, "Times are in minutes. Results are long-run averages.");
    var controls = html("div", "sim-controls", root);
    function min(v) { return v + " min"; }
    function cv(v) { return v.toFixed(1); }
    addSlider(controls, "Interarrival time, a", 1, 20, 1, p.a, min, function (v) { p.a = v; update(); });
    addSlider(controls, "Service time, s", 1, 20, 1, p.s, min, function (v) { p.s = v; update(); });
    addSlider(controls, "Servers, m", 1, 10, 1, p.m, String, function (v) { p.m = v; update(); });
    addSlider(controls, "CVa (arrivals)", 0, 2, 0.1, p.cva, cv, function (v) { p.cva = v; update(); });
    addSlider(controls, "CVs (service)", 0, 2, 0.1, p.cvs, cv, function (v) { p.cvs = v; update(); });

    var formula = html("div", "sim-margin sim-formula", root);
    var tiles = html("div", "sim-tiles three", root);
    tiles.setAttribute("aria-live", "polite");
    var tU = addTile(tiles, "Utilization, u"), tTq = addTile(tiles, "Time in queue, Tq"), tT = addTile(tiles, "Flow time, T");
    var tIq = addTile(tiles, "In line, Iq"), tIs = addTile(tiles, "In service, Is"), tI = addTile(tiles, "In the system, I");

    function update() {
      var u = utilization(p.a, p.s, p.m);
      if (u >= 1) {
        formula.innerHTML = "Utilization is <b>" + pct(u) + "</b>. Demand is not below capacity, so the formula does not apply. " +
          "Raise the interarrival time, lower the service time, or add servers.";
        [tTq, tT, tIq, tIs, tI].forEach(function (t) { t.value.textContent = "–"; t.foot.textContent = ""; });
        tU.value.textContent = pct(u); tU.foot.textContent = "s ÷ (m × a)";
        return;
      }
      var exponent = Math.sqrt(2 * (p.m + 1));
      var utilFactor = Math.pow(u, exponent) / (1 - u);
      var varFactor = (p.cva * p.cva + p.cvs * p.cvs) / 2;
      var tq = p.a * utilFactor * varFactor, T = tq + p.s;
      formula.innerHTML =
        "T<sub>q</sub> = a × u<sup>√(2(m+1))</sup> / (1 − u) × (CVa² + CVs²) / 2<br>" +
        "= " + p.a + " × " + two(u) + "<sup>" + two(exponent) + "</sup> / " + two(1 - u) +
        " × (" + two(p.cva * p.cva) + " + " + two(p.cvs * p.cvs) + ") / 2<br>" +
        "= " + p.a + " × " + fac(utilFactor) + " × " + fac(varFactor) + " = <b>" + one(tq) + " minutes</b>";
      tU.value.textContent = pct(u); tU.foot.textContent = "s ÷ (m × a)";
      tTq.value.textContent = one(tq) + " min"; tTq.foot.textContent = "average wait in line";
      tT.value.textContent = one(T) + " min"; tT.foot.textContent = "Tq + s";
      tIq.value.textContent = two(tq / p.a); tIq.foot.textContent = "1/a × Tq";
      tIs.value.textContent = two(p.s / p.a); tIs.foot.textContent = "1/a × s = u × m";
      tI.value.textContent = two(T / p.a); tI.foot.textContent = "1/a × T";
    }
    update();
  }

  /* 4. Time in queue against utilization, your system and a baseline (lesson 3):
        <div class="sim queue-levers" data-s="7"></div>
      The service time is fixed. For each utilization the interarrival time is
      a = s / (m × u). The baseline is one server with CVa = CVs = 1. */
  var leverCount = 0;
  function buildLevers(root) {
    var s = +root.dataset.s;
    var p = { m: 1, cva: 1, cvs: 1, u: 0.8 };
    var yMax = 60;
    function tq(u, m, cva, cvs) { return timeInQueue(s / (m * u), s, m, cva, cvs); }
    function yours(u) { return tq(u, p.m, p.cva, p.cvs); }
    function base(u) { return tq(u, 1, 1, 1); }

    html("p", "sim-title", root, "Average time in queue (minutes) by utilization");
    html("p", "sim-sub", root, "Service time " + s + " minutes. Baseline: one server, CVa = CVs = 1.");
    var controls = html("div", "sim-controls", root);
    function cv(v) { return v.toFixed(1); }
    addSlider(controls, "Utilization, u", 10, 99, 1, 80, function (v) { return v + "%"; }, function (v) { p.u = v / 100; update(); });
    addSlider(controls, "Servers, m", 1, 10, 1, 1, String, function (v) { p.m = v; update(); });
    addSlider(controls, "CVa (arrivals)", 0, 2, 0.1, 1, cv, function (v) { p.cva = v; update(); });
    addSlider(controls, "CVs (service)", 0, 2, 0.1, 1, cv, function (v) { p.cvs = v; update(); });

    var legend = html("div", "sim-legend", root);
    legend.innerHTML =
      '<span><svg width="28" height="8" aria-hidden="true"><line class="key" x1="0" x2="28" y1="4" y2="4"/></svg> Your system</span>' +
      '<span><svg width="28" height="8" aria-hidden="true"><line class="key base" x1="0" x2="28" y1="4" y2="4"/></svg> Baseline</span>';

    var W = 640, H = 300, mg = { l: 40, r: 14, t: 14, b: 42 };
    var pw = W - mg.l - mg.r, ph = H - mg.t - mg.b;
    var wrap = html("div", "sim-chart", root);
    var chart = svg("svg", { viewBox: "0 0 " + W + " " + H, role: "img",
      "aria-label": "Line chart of average time in queue against utilization, for your system and the baseline. The values are in the table below the chart." }, wrap);
    var tip = html("div", "sim-tip", wrap); tip.hidden = true;
    function x(u) { return mg.l + u * pw; }
    function y(v) { return mg.t + (yMax - Math.min(v, yMax * 3)) / yMax * ph; }

    var clipId = "queue-levers-clip-" + (leverCount += 1);
    svg("rect", { x: mg.l, y: mg.t, width: pw, height: ph }, svg("clipPath", { id: clipId }, svg("defs", {}, chart)));
    for (var i = 0; i <= 4; i++) {
      var v = yMax * i / 4;
      svg("line", { class: "grid", x1: mg.l, x2: W - mg.r, y1: y(v), y2: y(v) }, chart);
      svg("text", { class: "axis-text", x: mg.l - 8, y: y(v) + 4, "text-anchor": "end" }, chart).textContent = v;
    }
    for (var j = 0; j <= 5; j++) {
      svg("text", { class: "axis-text", x: x(j / 5), y: H - mg.b + 16, "text-anchor": "middle" }, chart).textContent = (j * 20) + "%";
    }
    svg("text", { class: "axis-title", x: mg.l + pw / 2, y: H - 6, "text-anchor": "middle" }, chart).textContent = "Utilization";
    svg("line", { class: "ref", x1: x(1), x2: x(1), y1: mg.t, y2: H - mg.b }, chart);
    var plot = svg("g", { "clip-path": "url(#" + clipId + ")" }, chart);
    var basePath = svg("path", { class: "curve base" }, plot);
    var yourPath = svg("path", { class: "curve" }, plot);
    var cross = svg("line", { class: "cross", y1: mg.t, y2: H - mg.b, visibility: "hidden" }, chart);
    var baseDot = svg("circle", { class: "dot base", r: 5 }, plot);
    var yourDot = svg("circle", { class: "dot", r: 6 }, plot);

    var tiles = html("div", "sim-tiles", root);
    tiles.setAttribute("aria-live", "polite");
    var tU = addTile(tiles, "Utilization"), tYou = addTile(tiles, "Time in queue, your system");
    var tBase = addTile(tiles, "Time in queue, baseline"), tRatio = addTile(tiles, "Your wait as a share of baseline");

    var details = html("details", "", root);
    html("summary", "", details, "Show the numbers as a table");
    var table = html("table", "", details);

    function path(fn) {
      var dd = "";
      for (var k = 1; k <= 199; k++) {
        var u = k / 200;
        dd += (k === 1 ? "M" : " L") + x(u).toFixed(1) + " " + y(fn(u)).toFixed(1);
      }
      return dd;
    }

    function update() {
      basePath.setAttribute("d", path(base));
      yourPath.setAttribute("d", path(yours));
      var a = yours(p.u), b = base(p.u);
      baseDot.setAttribute("cx", x(p.u)); baseDot.setAttribute("cy", y(b));
      yourDot.setAttribute("cx", x(p.u)); yourDot.setAttribute("cy", y(a));
      tU.value.textContent = pct(p.u);
      tU.foot.textContent = "a = " + two(s / (p.m * p.u)) + " min";
      tYou.value.textContent = one(a) + " min";
      tYou.foot.textContent = p.m + (p.m === 1 ? " server" : " servers") + ", CVa " + p.cva.toFixed(1) + ", CVs " + p.cvs.toFixed(1);
      tBase.value.textContent = one(b) + " min";
      tBase.foot.textContent = "1 server, CVa 1.0, CVs 1.0";
      tRatio.value.textContent = pct(a / b);
      tRatio.foot.textContent = a > yMax || b > yMax ? "a point is above the chart" : "";

      table.innerHTML = "";
      var head = html("tr", "", html("thead", "", table));
      ["Utilization", "Your system (min)", "Baseline (min)"].forEach(function (h) { html("th", "", head, h); });
      var body = html("tbody", "", table);
      [0.5, 0.6, 0.7, 0.8, 0.9, 0.95].forEach(function (u) {
        var tr = html("tr", "", body);
        [pct(u), one(yours(u)), one(base(u))].forEach(function (c) { html("td", "", tr, c); });
      });
    }

    chart.addEventListener("pointermove", function (evt) {
      var r = chart.getBoundingClientRect();
      var px = (evt.clientX - r.left) / r.width * W;
      var u = Math.min(0.99, Math.max(0.05, (px - mg.l) / pw));
      cross.setAttribute("x1", x(u)); cross.setAttribute("x2", x(u)); cross.setAttribute("visibility", "visible");
      tip.hidden = false;
      tip.innerHTML = "Utilization " + pct(u) + " · yours <b>" + one(yours(u)) + "</b> · baseline <b>" + one(base(u)) + "</b> min";
      tip.style.left = Math.min(r.width - 150, Math.max(150, x(u) / W * r.width)) + "px";
      tip.style.top = (Math.max(mg.t + 30, y(Math.min(yours(u), yMax))) / H * r.height) + "px";
    });
    chart.addEventListener("pointerleave", function () { cross.setAttribute("visibility", "hidden"); tip.hidden = true; });

    update();
  }

  /* 5. Static figure, time in queue against utilization (lesson 3):
        <div class="sim queue-curve" data-s="7" data-m="1" data-points="50,70,80,90,95"></div>
        <div class="sim queue-curve" data-s="7" data-points="90" data-ymax="80"
             data-sub="Service time 7 minutes, both CVs equal to 1."
             data-series='[{"label":"1 server","m":1},{"label":"2 servers","m":2}]'></div>
      The service time is fixed, and for each utilization the interarrival time
      is a = s / (m × u). Each curve has a number of servers m (default 1) and
      a value cv used for both CVs (default 1). Up to three curves. The
      utilizations in data-points (in percent) are marked with their values. */
  var curveCount = 0;
  function buildCurve(root) {
    var d = root.dataset, s = +d.s;
    var series = d.series ? JSON.parse(d.series) : [{ m: +(d.m || 1), cv: 1 }];
    series.forEach(function (q) { if (q.m == null) q.m = 1; if (q.cv == null) q.cv = 1; });
    var points = (d.points || "").split(",").filter(function (v) { return v !== ""; })
      .map(function (v) { return +v / 100; });
    function tq(q, u) { return timeInQueue(s / (q.m * u), s, q.m, q.cv, q.cv); }
    function cls(base, i) { return base + (i ? " s" + (i + 1) : ""); }
    var top = 60;
    if (points.length) {
      top = 0;
      series.forEach(function (q) { points.forEach(function (u) { top = Math.max(top, tq(q, u)); }); });
    }
    var yMax = d.ymax ? +d.ymax : Math.ceil(top / (top <= 80 ? 10 : 20)) * (top <= 80 ? 10 : 20);
    var step = yMax <= 80 ? 10 : 20;

    html("p", "sim-title", root, "Average time in queue (minutes) by utilization");
    var first = series[0];
    html("p", "sim-sub", root, d.sub ||
      ((first.m === 1 ? "One server" : first.m + " servers") + ", service time " + s + " minutes, CVa = CVs = " + first.cv + "."));

    if (series.length > 1) {
      var legend = html("div", "sim-legend", root);
      series.forEach(function (q, i) {
        var item = html("span", "", legend);
        var key = svg("svg", { width: 28, height: 8, "aria-hidden": "true" }, item);
        svg("line", { class: cls("key", i), x1: 0, x2: 28, y1: 4, y2: 4 }, key);
        item.appendChild(document.createTextNode(" " + q.label));
      });
    }

    var W = 640, H = 320, mg = { l: 40, r: 18, t: 16, b: 42 };
    var pw = W - mg.l - mg.r, ph = H - mg.t - mg.b;
    var wrap = html("div", "sim-chart static", root);
    var label = "Line chart of average time in queue against utilization. The wait rises slowly at low utilization and steeply as utilization approaches 100%.";
    if (points.length) {
      label += " Marked points: " + series.map(function (q) {
        return (series.length > 1 ? q.label + ": " : "") +
          points.map(function (u) { return pct(u) + ", " + one(tq(q, u)) + " minutes"; }).join("; ");
      }).join(". ") + ".";
    }
    var chart = svg("svg", { viewBox: "0 0 " + W + " " + H, role: "img", "aria-label": label }, wrap);
    function x(u) { return mg.l + u * pw; }
    function y(v) { return mg.t + (yMax - Math.min(v, yMax * 3)) / yMax * ph; }

    var clipId = "queue-curve-clip-" + (curveCount += 1);
    svg("rect", { x: mg.l, y: mg.t, width: pw, height: ph }, svg("clipPath", { id: clipId }, svg("defs", {}, chart)));
    for (var v = 0; v <= yMax; v += step) {
      svg("line", { class: "grid", x1: mg.l, x2: W - mg.r, y1: y(v), y2: y(v) }, chart);
      svg("text", { class: "axis-text", x: mg.l - 8, y: y(v) + 4, "text-anchor": "end" }, chart).textContent = v;
    }
    for (var j = 0; j <= 5; j++) {
      svg("text", { class: "axis-text", x: x(j / 5), y: H - mg.b + 16, "text-anchor": "middle" }, chart).textContent = (j * 20) + "%";
    }
    svg("text", { class: "axis-title", x: mg.l + pw / 2, y: H - 6, "text-anchor": "middle" }, chart).textContent = "Utilization";
    svg("line", { class: "ref", x1: x(1), x2: x(1), y1: mg.t, y2: H - mg.b }, chart);

    series.forEach(function (q, i) {
      var dd = "";
      for (var k = 1; k <= 399; k++) {
        var u = k / 400;
        dd += (k === 1 ? "M" : " L") + x(u).toFixed(1) + " " + y(tq(q, u)).toFixed(1);
      }
      svg("path", { class: cls("curve", i), d: dd, "clip-path": "url(#" + clipId + ")" }, chart);
    });
    series.forEach(function (q, i) {
      points.forEach(function (u) {
        var v = tq(q, u);
        if (v > yMax) return;
        svg("circle", { class: cls("dot", i), r: 5, cx: x(u), cy: y(v) }, chart);
        svg("text", { class: "point-label", x: x(u) - 9, y: y(v) - 6, "text-anchor": "end" }, chart).textContent = one(v);
      });
    });
  }

  function init() {
    document.querySelectorAll(".queue-sim").forEach(build);
    document.querySelectorAll(".queue-calc").forEach(buildCalc);
    document.querySelectorAll(".queue-levers").forEach(buildLevers);
    document.querySelectorAll(".queue-curve").forEach(buildCurve);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
