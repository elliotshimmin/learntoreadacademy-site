/* Adult pages: language, local price, the AI helper (voice + text), and the waiting list. */
(function () {
  var local = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  var API = local ? "http://localhost:8790" : "https://ltr-adults-helper.soft-hat-375d.workers.dev";
  var T = window.ADULT_TEXT, NAMES = window.ADULT_LANGS, doc = document.documentElement, body = document.body;
  var $ = function (id) { return document.getElementById(id); };
  var page = body.getAttribute("data-page"), home = body.getAttribute("data-home");
  var KEY = "ltr-lang"; // shared with the main site
  var lang = "en", price = { currency: "GBP", price: 4.99 };
  function save(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function load(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function t(k) { return (T[lang] && T[lang][k]) || T.en[k]; }

  /* ---------- Language ---------- */
  function match(tag) {
    tag = String(tag || "").toLowerCase();
    if (!tag) return null;
    if (tag.indexOf("zh") === 0) return /hant|-tw|-hk|-mo/.test(tag) ? "zh-Hant" : "zh-Hans";
    var b = tag.split("-")[0];
    return T[b] ? b : null;
  }
  function choose() {
    var q = new URLSearchParams(location.search).get("lang");
    if (match(q)) { save(KEY, match(q)); return match(q); }
    if (T[load(KEY)]) return load(KEY);
    var list = navigator.languages || [navigator.language];
    for (var i = 0; i < list.length; i++) if (match(list[i])) return match(list[i]);
    return "en";
  }
  function each(sel, fn) { Array.prototype.forEach.call(document.querySelectorAll(sel), fn); }
  function setLang(code) {
    if (!T[code]) return;
    lang = code;
    doc.lang = code;
    doc.dir = code === "ar" || code === "ur" ? "rtl" : "ltr";
    each("[data-t]", function (e) { e.textContent = t(e.getAttribute("data-t")); });
    each("[data-t-label]", function (e) { e.setAttribute("aria-label", t(e.getAttribute("data-t-label"))); });
    if ($("lang")) $("lang").value = code;
    showPrice();
    voices();
    document.dispatchEvent(new Event("adult-lang"));
  }
  function money(n, whole) {
    try {
      var o = { style: "currency", currency: price.currency, currencyDisplay: "narrowSymbol" };
      if (whole || n % 1 === 0) { o.minimumFractionDigits = 0; o.maximumFractionDigits = 0; }
      return new Intl.NumberFormat(doc.dir === "rtl" ? "en" : lang, o).format(n);
    } catch (e) { return n + " " + price.currency; }
  }
  function showPrice() {
    each("[data-price]", function (e) { e.textContent = money(price.price); });
    each("[data-then]", function (e) { e.textContent = t("then").replace("{p}", money(price.price)); });
    each("[data-zero]", function (e) { e.textContent = money(0, true); });
  }

  /* ---------- Read aloud, using the device's own voices ---------- */
  var synth = window.speechSynthesis;
  function voiceFor() {
    if (!synth) return null;
    var want = lang === "zh-Hans" ? "zh-cn" : lang === "zh-Hant" ? "zh-tw" : lang;
    var v = synth.getVoices().filter(function (x) { return x.lang.toLowerCase().replace("_", "-").indexOf(want) === 0; });
    return v[0] || null;
  }
  function voices() { body.classList.toggle("no-voice", !voiceFor()); }
  if (synth && synth.addEventListener) synth.addEventListener("voiceschanged", voices);
  function say(text) {
    var v = voiceFor();
    if (!v) return;
    synth.cancel();
    var u = new SpeechSynthesisUtterance(text);
    u.voice = v; u.lang = v.lang; u.rate = 0.9;
    synth.speak(u);
  }
  document.addEventListener("click", function (e) {
    var b = e.target.closest("[data-say]");
    if (b) {
      var box = b.closest(".bubble, figure") || b.closest("section");
      var parts = Array.prototype.map.call(box.querySelectorAll(box.classList.contains("bubble") ? ".words" : "[data-read]"), function (x) { return x.textContent; });
      say(parts.join(". "));
    }
    if (e.target.closest("[data-say-page]")) say(["nopay", "nomoney", "nocard", "notready", "list", "tell"].map(t).join(". "));
  });

  /* ---------- Server ---------- */
  function post(path, data) {
    return fetch(API + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data), keepalive: path === "/api/trace" })
      .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || "server"); return j; }); });
  }
  function count(name) { post("/api/event", { name: name, lang: lang }).catch(function () {}); }

  var SPEAKER = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9H4z" fill="currentColor"/><path d="M16 8.5a5 5 0 010 7M18.5 6a8.5 8.5 0 010 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
  function newId() { // one id for each conversation, so its lines stay together
    var b = crypto.getRandomValues(new Uint8Array(16)), h = Array.prototype.map.call(b, function (x) { return ("0" + x.toString(16)).slice(-2); }).join("");
    return h.replace(/^(.{8})(.{4})(.{4})(.{4})/, "$1-$2-$3-$4-");
  }

  /* ---------- The helper ---------- */
  function helper() {
    var box = $("helper"), log = $("log"), state = $("state"), mic = $("mic"), form = $("type"), input = $("msg"), note = $("aiNote");
    var conv = newId(), TALK = "ltr-adult-talk"; // the 5 minutes of voice last one day on this device (not while testing locally)
    var talk = [], busy = false, call = null, started = false, offered = false, over = false, ended = false;
    try { var was = JSON.parse(load(TALK)); if (!local && was && Date.now() - was.until < 864e5) { conv = was.conv; over = was.until - Date.now() < 5000; } } catch (e) {}

    function bubble(who, text) {
      var d = document.createElement("div"), w = document.createElement("span");
      d.className = "bubble " + who; d.dir = "auto"; w.className = "words"; w.textContent = text;
      d.appendChild(w);
      log.appendChild(d);
      down();
      return { set: function (x) { w.textContent = x; down(); }, get: function () { return w.textContent; }, el: d,
        speaker: function () {
          var b = document.createElement("button");
          b.type = "button"; b.className = "say"; b.setAttribute("data-say", ""); b.setAttribute("aria-label", t("listen")); b.innerHTML = SPEAKER;
          d.appendChild(b);
        } };
    }
    function down() { log.scrollTop = log.scrollHeight; }
    function status(k) { state.textContent = k ? t(k) : ""; state.dataset.k = k || ""; }
    function mode(m) { box.dataset.state = m; if (m !== "idle") show(); $("micText").textContent = t(m === "idle" ? "talk" : "stop"); }
    function buyButton() { offered = true; } // the button itself is always there, see show()
    function show() { log.hidden = note.hidden = $("start").hidden = false; box.classList.add("open"); }
    function keys() { show(); form.hidden = false; $("keys").setAttribute("aria-expanded", "true"); input.focus(); }
    function problem(e) {
      var m = e && e.message;
      if (m === "ended") finish(); else if (m === "over") noVoice(); else status(m === "limit" ? "limit" : "err");
    }
    /* Voice time is used up: only writing is left. */
    function noVoice() { over = true; mic.parentNode.hidden = float.hidden = true; if (!ended) { keys(); status("over"); } }
    /* The talk is finished. Writing closes; Talk starts a new one, if there is voice time. */
    function finish() { ended = true; if (call) hang(); form.hidden = true; $("keys").hidden = true; status(""); }
    function fresh() {
      ended = offered = started = false; talk = []; items = {}; conv = newId();
      while (hello.el.nextSibling) hello.el.nextSibling.remove();
      hello.set(t("hello")); hello.el.hidden = false; $("keys").hidden = false;
    }

    var hello = bubble("bot", t("hello")); hello.speaker();
    document.addEventListener("adult-lang", function () {
      if (!started) hello.set(t("hello"));
      mode(box.dataset.state);
      if (state.dataset.k) status(state.dataset.k);
    });

    /* Text */
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var text = input.value.trim();
      if (!text || busy) return;
      input.value = "";
      if (!started) { started = true; talk.push({ role: "assistant", text: hello.get() }); }
      bubble("me", text); talk.push({ role: "user", text: text });
      if (call && call.ready) { // already in a voice call: say it there
        call.send({ type: "conversation.item.create", item: { type: "message", role: "user", content: [{ type: "input_text", text: text }] } });
        call.send({ type: "response.create" });
        return;
      }
      if (talk.length === 2) count("chat");
      busy = true; status("wait");
      post("/api/chat", { conv: conv, lang: lang, offered: offered, messages: talk.slice(-24) }).then(function (r) {
        talk.push({ role: "assistant", text: r.reply });
        if (T[r.lang] && r.lang !== lang) { save(KEY, r.lang); setLang(r.lang); }
        bubble("bot", r.reply).speaker();
        if (r.show_buy) buyButton();
        status("");
        if (r.end) finish();
      }).catch(function (e) { talk.pop(); problem(e); }).then(function () { busy = false; });
    });

    /* Voice */
    function tap() { if (call) hang(); else if (over) noVoice(); else { if (ended) fresh(); count("talk"); ring(); } }
    mic.addEventListener("click", tap);
    $("keys").addEventListener("click", keys);
    $("wave").addEventListener("click", function () { if (!call) tap(); });
    var float = $("float");
    function up() { scrollTo({ top: 0 }); if (!call) tap(); }
    float.addEventListener("click", up);
    each("[data-talk]", function (b) { b.addEventListener("click", up); });
    if (window.IntersectionObserver) new IntersectionObserver(function (e) { float.hidden = over || e[0].isIntersecting; }).observe(box);
    /* The hello beside her changes language every two seconds, starting with the visitor's own. */
    var order = Object.keys(T).filter(function (c) { return c !== "zh-Hant"; }), at = -1;
    function greet() { var c = at < 0 ? lang : order[at % order.length]; at++; $("hi").textContent = T[c].hi; $("hi").lang = c; }
    greet(); setInterval(greet, 2000);
    document.addEventListener("adult-lang", function () { at = -1; greet(); });
    window.addEventListener("pagehide", function () { if (call) hang(); });

    function hang(k) {
      var c = call; call = null;
      if (c) { clearTimeout(c.timer); clearTimeout(c.soon); clearTimeout(c.quiet); clearTimeout(c.bye); if (c.stream) c.stream.getTracks().forEach(function (x) { x.stop(); }); if (c.pc) c.pc.close(); if (c.audio) c.audio.srcObject = null; }
      mode("idle"); status(k);
    }
    function ring() {
      if (synth) synth.cancel();
      var c = call = { ready: false, tools: 0, turns: 0, after: 0, step: 0 };
      if (!started) { hello.el.hidden = true; }
      mode("wait"); status("wait");
      if (!navigator.mediaDevices || !window.RTCPeerConnection) { count("mic_blocked"); hang("mic"); keys(); return; }
      navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }).then(function (stream) {
        if (call !== c) { stream.getTracks().forEach(function (x) { x.stop(); }); return; }
        c.stream = stream;
        setTimeout(function () { if (call === c && !c.ready) hang("err"); }, 15000);
        connect(c).catch(function (e) { if (call === c) { hang(); problem(e); } });
      }, function () { if (call === c) { count("mic_blocked"); hang("mic"); keys(); } });
    }
    function connect(c) {
      var pc = c.pc = new RTCPeerConnection();
      c.audio = new Audio(); c.audio.autoplay = true;
      pc.ontrack = function (e) { c.audio.srcObject = e.streams[0]; c.audio.play().catch(function () {}); };
      pc.onconnectionstatechange = function () { if (call === c && /failed|closed/.test(pc.connectionState)) hang(); };
      c.stream.getTracks().forEach(function (x) { pc.addTrack(x, c.stream); });
      var dc = pc.createDataChannel("oai-events");
      c.send = function (o) { if (dc.readyState === "open") dc.send(JSON.stringify(o)); };
      dc.onopen = function () {
        c.ready = true; started = true; mode("live"); status("speak"); count("voice");
        c.step = Math.min(5, (lang === "en" ? 1 : 2) + talk.filter(function (m) { return m.role === "user"; }).length);
        talk.slice(-12).forEach(function (m) { // calling back: the helper remembers
          c.send({ type: "conversation.item.create", item: { type: "message", role: m.role, content: [{ type: m.role === "user" ? "input_text" : "output_text", text: m.text }] } });
        });
        c.send(c.hello && !talk.length ? { type: "response.create", response: { instructions: c.hello } } : { type: "response.create" }); // the helper says hello first
        alive(c);
      };
      dc.onclose = function () { if (call === c) hang(); };
      dc.onmessage = function (m) { heard(c, JSON.parse(m.data)); };
      return pc.createOffer().then(function (o) { return pc.setLocalDescription(o); })
        .then(function () { return post("/api/call", { sdp: pc.localDescription.sdp, lang: lang, conv: conv }); })
        .then(function (r) {
          if (call !== c) return;
          c.hello = r.hello;
          save(TALK, JSON.stringify({ conv: conv, until: Date.now() + r.seconds * 1000 }));
          c.timer = setTimeout(function () { if (call === c) { hang(); noVoice(); } }, r.seconds * 1000);
          if (r.seconds > 70) c.soon = setTimeout(function () { stage(c, "TIME"); }, (r.seconds - 60) * 1000);
          return pc.setRemoteDescription({ type: "answer", sdp: r.sdp });
        });
    }
    function stage(c, name) { tellStep(c, "STAGE: " + name); }
    function tellStep(c, text) { c.send({ type: "conversation.item.create", item: { type: "message", role: "system", content: [{ type: "input_text", text: text }] } }); }
    function alive(c) { clearTimeout(c.quiet); c.quiet = setTimeout(function () { if (call === c) hang(); }, 45000); } // nobody is talking: stop paying
    function bye(c) { if (call === c) finish(); }
    function heardLine(role, text) {
      talk.push({ role: role, text: text });
      post("/api/trace", { conv: conv, role: role, text: text, lang: lang }).catch(function () {});
    }
    var items = {};
    function heard(c, e) {
      var id = e.item_id;
      if (/speech_st|output_audio_buffer|response\.done/.test(e.type)) alive(c);
      if (e.type === "output_audio_buffer.stopped" && c.ending === "said") bye(c);
      if (e.type === "input_audio_buffer.committed") { items[id] = bubble("me", "…"); c.turns++; if (offered) c.after++; } // keeps the order right while the words arrive
      else if (e.type === "conversation.item.input_audio_transcription.completed") {
        var said = (e.transcript || "").trim();
        if (items[id]) { if (said) items[id].set(said); else items[id].el.remove(); }
        if (said) heardLine("user", said);
      }
      else if (e.type === "conversation.item.input_audio_transcription.failed") { if (items[id]) items[id].set("…"); }
      else if (e.type === "response.output_audio_transcript.delta") {
        if (!items[id]) items[id] = bubble("bot", "");
        items[id].set(items[id].get() + e.delta);
      }
      else if (e.type === "response.output_audio_transcript.done") heardLine("assistant", e.transcript);
      else if (e.type === "response.done") {
        var out = (e.response && e.response.output) || [], spoke = false, used = false, line = false;
        out.forEach(function (o) {
          if (o.type === "message") { line = true; // a short line with no question or number is only "let me tell you"
            var said = (o.content || []).map(function (x) { return x.transcript || ""; }).join("");
            if (/[?؟？0-9]/.test(said) || said.length > 110) spoke = true;
          }
          if (o.type !== "function_call") return;
          used = true;
          var a = {}; try { a = JSON.parse(o.arguments || "{}"); } catch (x) {}
          if (o.name === "set_language" && T[a.code] && a.code !== lang) { save(KEY, a.code); setLang(a.code); }
          if (o.name === "show_buy_button") buyButton();
          if (o.name === "end_conversation") {
            c.ending = c.ending || "asked";
            c.stream.getTracks().forEach(function (x) { x.enabled = false; });
            c.bye = c.bye || setTimeout(function () { bye(c); }, 20000);
          }
          c.send({ type: "conversation.item.create", item: { type: "function_call_output", call_id: o.call_id, output: o.name === "end_conversation" ? "Say one short goodbye now if you have not said it." : o.name === "show_buy_button" ? "The button is on the page. If you have not said it yet, say the free days and the price now, in their language." : "Done. Answer the person now, in their language." } });
        });
        if (c.ending) { if (line) c.ending = "said"; else if (!c.asked) { c.asked = true; c.send({ type: "response.create" }); } return; }
        if (used && !spoke && ++c.tools < 6) c.send({ type: "response.create" });
        else if (line && !offered) tellStep(c, "STEP: " + (c.step < 5 ? c.step++ : 5)); // one step of the talk for each reply
        if (offered && c.after >= 3 && !c.wrap) { c.wrap = true; stage(c, "WRAP_UP"); }
      }
      else if (e.type === "error") console.warn("helper", e.error && e.error.code);
    }
  }

  /* ---------- Checkout ----------
     The card boxes are checked here, on the visitor's own device, and then emptied.
     Nothing typed in them is ever sent, stored or logged. Only the email goes to the server. */
  function buy() {
    var email = $("email"), cc = $("cc"), ex = $("ex"), cv = $("cv"), nm = $("nm"), bad = $("bad"), btn = $("go"), began = false;
    var cards = [cc, ex, cv, nm];
    function digits(e) { return e.value.replace(/\D/g, ""); }
    function empty() { cards.forEach(function (e) { e.value = ""; }); }
    function tidy(e, fn) { e.addEventListener("input", function () {
      if (!began) { began = true; count("card_start"); }
      var end = e.selectionStart === e.value.length, v = fn(digits(e));
      if (end && v !== e.value) e.value = v;
    }); }
    tidy(cc, function (d) { return d.slice(0, 19).replace(/(.{4})(?=.)/g, "$1 "); });
    tidy(ex, function (d) { if (/^[2-9]/.test(d)) d = "0" + d; d = d.slice(0, 4); return d.length > 2 ? d.slice(0, 2) + " / " + d.slice(2) : d; });
    tidy(cv, function (d) { return d.slice(0, 4); });
    function real(d) { // the sum that every card number passes
      for (var i = d.length - 1, x = 0, n; i >= 0; i--) { n = +d[i]; if ((d.length - i) % 2 === 0 && (n *= 2) > 9) n -= 9; x += n; }
      return d.length >= 13 && +d > 0 && x % 10 === 0;
    }
    function wrong() {
      var d = digits(ex), m = +d.slice(0, 2), now = new Date(), y = 2000 + +d.slice(2);
      if (!real(digits(cc))) return cc;
      if (d.length !== 4 || m < 1 || m > 12 || new Date(y, m, 1) <= now || y > now.getFullYear() + 20) return ex;
      if (digits(cv).length < 3) return cv;
      return nm.value.trim().length < 2 ? nm : null;
    }
    function fail(e, k) { bad.textContent = t(k); e.setAttribute("aria-invalid", "true"); e.focus(); }
    function go() {
      bad.textContent = "";
      cards.concat(email).forEach(function (e) { e.removeAttribute("aria-invalid"); });
      var v = email.value.trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v)) return fail(email, "bad");
      var w = passed ? null : wrong();
      if (w) { count("card_bad"); return fail(w, "badcard"); }
      if (!passed) count("card_ok");
      passed = true; empty();
      btn.disabled = true;
      post("/api/join", { email: v, lang: lang, website: $("website").value })
        .then(function () { location.replace(home + "joined/"); })
        .catch(function (x) { btn.disabled = false; if (x.message === "bad_email") fail(email, "bad"); else bad.textContent = t("err"); });
    }
    var passed = false;
    btn.addEventListener("click", go);
    $("buy").addEventListener("keydown", function (e) { if (e.key === "Enter" && e.target.tagName === "INPUT") go(); });
    window.addEventListener("pagehide", empty);
    window.addEventListener("pageshow", empty);
  }

  /* ---------- Start ---------- */
  var sel = $("lang");
  Object.keys(NAMES).forEach(function (c) { var o = document.createElement("option"); o.value = c; o.textContent = NAMES[c]; o.lang = c; sel.appendChild(o); });
  sel.addEventListener("change", function () { save(KEY, sel.value); setLang(sel.value); });
  each("[data-year]", function (e) { e.textContent = new Date().getFullYear(); });
  setLang(choose());
  if (window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches) each("svg.trace", function (e) { e.setCurrentTime(5); e.pauseAnimations(); });
  if (page === "home") helper();
  if (page === "buy") buy();
  fetch(API + "/api/hello").then(function (r) { return r.json(); }).then(function (r) { if (r.currency) { price = r; showPrice(); } }).catch(function () {});
  count("view_" + page);
})();
