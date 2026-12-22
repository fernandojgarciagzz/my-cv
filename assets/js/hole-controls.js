/* Controls for the black hole: one small button in the corner of the hero, and a
 * panel that opens from it. Closed, nothing about the page changes. Open, the hole
 * moves into the room beside the panel, and a swipe on either one still scrolls the
 * page. Scrolling away hides it. Everything goes through window.__space (galaxy.js):
 * without it, on a device that shows the particle version, no button appears.
 * Nothing is stored, so every visit opens with the original look. */
(function () {
    'use strict';
    var root = document.documentElement, hero = document.querySelector('.hero'), tries = 0;
    if (!hero) return;
    (function wait() {
        if (window.__space && window.__space.look) init(window.__space);
        else if (tries++ < 60) setTimeout(wait, 150);
    })();

    function init(S) {
        var css = document.createElement('style');
        css.textContent = `
.bh-open, .bh-panel { position: fixed; z-index: 95; color: var(--ink, #EEF2F7); font: 500 13px/1.2 Inter, system-ui, sans-serif; transition: opacity .25s ease, visibility .25s; }
.bh-open { right: calc(16px + env(safe-area-inset-right)); bottom: calc(20px + env(safe-area-inset-bottom)); min-height: 44px; padding: 0 16px 0 13px; display: inline-flex; align-items: center; gap: 8px; border-radius: 999px; border: 1px solid var(--line, rgba(255,255,255,.12)); background: rgba(var(--bg-rgb, 6, 8, 11), .6); color: var(--ink-2, #B4BECB); cursor: pointer; }
.bh-open svg { width: 16px; height: 16px; }
.bh-open:hover { color: var(--ink, #EEF2F7); border-color: var(--ink-2, #B4BECB); }
.bh-panel { right: calc(16px + env(safe-area-inset-right)); bottom: calc(16px + env(safe-area-inset-bottom)); width: 324px; max-height: calc(100vh - 72px); max-height: calc(100dvh - 72px); overflow-y: auto; box-sizing: border-box; padding: 6px 14px 14px; border-radius: 18px; border: 1px solid var(--line, rgba(255,255,255,.12)); background: rgba(var(--bg-rgb, 6, 8, 11), .9); -webkit-user-select: none; user-select: none; touch-action: pan-y; scrollbar-width: none; }
.bh-panel::-webkit-scrollbar { display: none; }
.bh-off { opacity: 0; visibility: hidden; pointer-events: none; }
.bh-panel * { box-sizing: border-box; }
.bh-head { display: flex; align-items: center; justify-content: space-between; min-height: 44px; }
.bh-head b { font-weight: 600; font-size: 14px; }
.bh-head span { display: flex; gap: 2px; margin-right: -10px; }
.bh-panel button { font: inherit; color: inherit; cursor: pointer; margin: 0; -webkit-tap-highlight-color: transparent; }
.bh-head button { min-height: 44px; min-width: 44px; padding: 0 10px; border: 0; background: none; color: var(--ink-2, #B4BECB); }
.bh-head button:hover { color: var(--ink, #EEF2F7); }
.bh-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 2px 18px; }
.bh-row { display: block; min-width: 0; }
.bh-row > span { display: flex; justify-content: space-between; gap: 6px; padding-top: 4px; white-space: nowrap; }
.bh-row output { color: var(--ink-2, #B4BECB); font-variant-numeric: tabular-nums; }
.bh-row input { -webkit-appearance: none; appearance: none; display: block; width: 100%; height: 34px; margin: 0; background: none; cursor: pointer; touch-action: pan-y; --p: 50%; }
.bh-row input::-webkit-slider-runnable-track { height: 4px; border-radius: 2px; background: linear-gradient(to right, var(--bh-a) var(--p), rgba(255,255,255,.18) var(--p)); }
.bh-row input::-moz-range-track { height: 4px; border-radius: 2px; background: linear-gradient(to right, var(--bh-a) var(--p), rgba(255,255,255,.18) var(--p)); }
.bh-row input::-webkit-slider-thumb { -webkit-appearance: none; width: 22px; height: 22px; margin-top: -9px; border-radius: 50%; background: #fff; border: 0; box-shadow: 0 1px 4px rgba(0,0,0,.5); }
.bh-row input::-moz-range-thumb { width: 22px; height: 22px; border-radius: 50%; background: #fff; border: 0; }
.bh-cols { display: flex; align-items: center; justify-content: space-between; margin-top: 2px; }
.bh-cols button { width: 44px; height: 44px; padding: 0; border: 0; background: none; display: grid; place-items: center; }
.bh-cols i { width: 26px; height: 26px; border-radius: 50%; box-shadow: 0 0 0 2px transparent; }
.bh-cols button[aria-checked=true] i { box-shadow: 0 0 0 2px rgb(var(--bg-rgb, 6, 8, 11)), 0 0 0 4px #fff; }
.bh-two { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; margin-top: 6px; }
.bh-two button { min-height: 44px; padding: 0 8px; border-radius: 12px; border: 1px solid var(--line, rgba(255,255,255,.12)); background: rgba(255,255,255,.05); }
.bh-two button[aria-pressed=true] { background: var(--bh-a); border-color: var(--bh-a); color: #120C08; }
.bh-open:focus-visible, .bh-panel button:focus-visible, .bh-panel input:focus-visible { outline: 2px solid #fff; outline-offset: 2px; border-radius: 12px; }
.hero-name, .hero-hint, .hint { transition: opacity .3s ease; }
html.bh-playing .hero-name, html.bh-playing .hero-hint, html.bh-playing .hint { opacity: 0; }
html.light .bh-open, html.light .bh-panel, html.no-webgl .bh-open { display: none; }
@media (max-width: 640px) and (orientation: portrait) { .bh-panel { left: 10px; right: 10px; bottom: calc(10px + env(safe-area-inset-bottom)); width: auto; } }
@media (max-height: 430px) { .bh-panel { bottom: 8px; padding: 4px 14px 8px; } .bh-head, .bh-head button { min-height: 34px; } .bh-row > span { padding-top: 2px; } .bh-row input { height: 29px; } .bh-cols { margin-top: 0; } .bh-cols button { height: 38px; } .bh-two { margin-top: 2px; } .bh-two button { min-height: 38px; } }
@media print { .bh-open, .bh-panel { display: none; } }
@media (prefers-reduced-motion: reduce) { .bh-open, .bh-panel { transition: none; } }`;
        document.head.appendChild(css);

        var R = S.ranges, DEG = 180 / Math.PI, pct = function (v) { return Math.round(v * 100) + '%'; };
        var ROWS = [
            ['angle', 'Angle', -90, 90, 1, function (v) { v = Math.round(v); return v === 0 ? 'Level' : Math.abs(v) + '° ' + (v > 0 ? 'above' : 'below'); }],
            ['zoom', 'Zoom', R.zoom[0], R.zoom[1], 0.01, pct],
            ['spin', 'Spin', R.spin[0], R.spin[1], 0.05, function (v) { return v === 0 ? 'Still' : (Math.round(v * 10) / 10) + '×'; }],
            ['disc', 'Disc size', R.disc[0], R.disc[1], 0.01, pct],
            ['glow', 'Glow', R.glow[0], R.glow[1], 0.02, pct],
            ['grain', 'Loose grains', R.grain[0], R.grain[1], 0.05, pct]
        ];
        var COL = [['original', 'Original', '#FFB56C'], ['ember', 'Ember', '#FF6E32'], ['ice', 'Ice', '#86BEFF'], ['violet', 'Violet', '#C08AFF'], ['silver', 'Silver', '#DDE2EA']];

        var box = document.createElement('div');
        box.innerHTML = '<button class="bh-open" type="button" aria-expanded="false" aria-controls="bhPanel" aria-label="Black hole controls"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M4 7h9M19 7h1M4 17h1M11 17h9"/><circle cx="16" cy="7" r="2.6"/><circle cx="8" cy="17" r="2.6"/></svg>Controls</button>' +
            '<div class="bh-panel bh-off" id="bhPanel" role="group" aria-label="Black hole controls"><div class="bh-head"><b>Black hole</b><span><button type="button" data-reset>Reset</button><button type="button" data-close aria-label="Close the controls">Close</button></span></div><div class="bh-grid">' +
            ROWS.map(function (r) { return '<label class="bh-row"><span>' + r[1] + '<output></output></span><input type="range" data-k="' + r[0] + '" min="' + r[2] + '" max="' + r[3] + '" step="' + r[4] + '"></label>'; }).join('') +
            '</div><div class="bh-cols" role="radiogroup" aria-label="Gas color">' + COL.map(function (c) { return '<button type="button" role="radio" data-c="' + c[0] + '" aria-label="' + c[1] + '" title="' + c[1] + '"><i style="background:' + c[2] + '"></i></button>'; }).join('') +
            '</div><div class="bh-two"><button type="button" data-bend>Bend light</button><button type="button" data-tint>Color front, back</button></div></div>';
        hero.appendChild(box);
        var open = box.firstChild, panel = box.lastChild, inputs = {}, isOpen = false, away = false, held = null;
        panel.querySelectorAll('input').forEach(function (i, n) { inputs[i.dataset.k] = { el: i, out: i.parentNode.querySelector('output'), say: ROWS[n][5] }; });

        function show(k, v) {
            var o = inputs[k], t = o.say(v); o.out.textContent = t; o.el.setAttribute('aria-valuetext', t);
            o.el.style.setProperty('--p', (100 * (v - o.el.min) / (o.el.max - o.el.min)).toFixed(1) + '%');
        }
        function sync() {                                        // the panel always says what the hole is doing, also while it is dragged
            var l = S.look(), k;
            for (k in inputs) if (held !== k) { var v = k === 'angle' ? l.angle * DEG : l[k]; inputs[k].el.value = v; show(k, v); }
            panel.querySelectorAll('[data-c]').forEach(function (b) { var on = b.dataset.c === l.colour; b.setAttribute('aria-checked', String(on)); b.tabIndex = on ? 0 : -1; if (on) panel.style.setProperty('--bh-a', b.firstChild.style.background); });
            panel.querySelector('[data-bend]').setAttribute('aria-pressed', String(l.bend > 0.5));
            panel.querySelector('[data-tint]').setAttribute('aria-pressed', String(l.tint > 0.5));
        }
        function room() {
            if (!isOpen || away) { S.room(); return; }
            var r = panel.getBoundingClientRect(), nav = 56;
            if (r.width > window.innerWidth * 0.8) S.room(0, nav, 0, window.innerHeight - r.top); else S.room(0, nav, window.innerWidth - r.left, 0);
        }
        function paint() {
            panel.classList.toggle('bh-off', !isOpen || away); open.classList.toggle('bh-off', isOpen || away);
            open.setAttribute('aria-expanded', String(isOpen)); root.classList.toggle('bh-playing', isOpen && !away); room();
        }
        function set(on, focus) { isOpen = on; sync(); paint(); if (focus) (on ? panel.querySelector('[data-close]') : open).focus({ preventScroll: true }); }

        open.addEventListener('click', function () { set(true, true); });
        panel.addEventListener('input', function (e) {
            var k = e.target.dataset.k; if (!k) return;
            var v = +e.target.value, o = {}; held = k; show(k, v);
            if (k === 'angle') S.pose(v / DEG); else { o[k] = v; S.look(o); }
        });
        ['change', 'pointerup', 'pointercancel', 'touchend', 'touchcancel'].forEach(function (n) { panel.addEventListener(n, function () { held = null; }); });
        panel.addEventListener('click', function (e) {
            var b = e.target.closest('button'), l = S.look(); if (!b) return;
            if (b.hasAttribute('data-close')) { set(false, true); return; }
            if (b.hasAttribute('data-reset')) { held = null; S.reset(); }
            else if (b.dataset.c) S.look({ colour: b.dataset.c });
            else if (b.hasAttribute('data-bend')) S.look({ bend: l.bend > 0.5 ? 0 : 1 });
            else if (b.hasAttribute('data-tint')) S.look({ tint: l.tint > 0.5 ? 0 : 1 });
            sync();
        });
        panel.addEventListener('keydown', function (e) {
            if (e.key === 'Escape') { set(false, true); return; }
            var c = e.target.dataset && e.target.dataset.c, d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
            if (!c || !d) return;
            e.preventDefault();
            var all = Array.prototype.slice.call(panel.querySelectorAll('[data-c]')), n = all[(all.indexOf(e.target) + d + all.length) % all.length];
            S.look({ colour: n.dataset.c }); sync(); n.focus();
        });
        function onScroll() { var a = window.scrollY > window.innerHeight * 0.22; if (a !== away) { away = a; paint(); } }
        window.addEventListener('scroll', onScroll, { passive: true });
        window.addEventListener('resize', function () { room(); });
        setInterval(function () { if (isOpen && !away && !document.hidden) sync(); }, 200);
        sync(); onScroll(); paint();
    }
})();
