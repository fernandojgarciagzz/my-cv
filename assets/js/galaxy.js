/* Space layer — a black hole drawn from the real paths of light, at the screen's
 * own pixels, on a fixed canvas behind the whole page. Plain WebGL2, no library.
 *
 * One flat, thin disc of hot gas circles the hole. Nothing else is modelled: the
 * arc over the shadow, the thinner one under it and the bright line round the
 * shadow are all that same disc, seen along light that the hole has bent. There
 * is no separate arc to line up, so there is no seam, at any angle.
 *
 * How it stays sharp and cheap. Around a hole that doesn't spin, a light path
 * lies in a plane and depends on one number, its impact parameter b. So the paths
 * are worked out once, when the page opens, into a small table: how far out the
 * light is (as u = 1/r) after it has swept an angle psi. Each pixel then looks up
 * where its ray meets the disc instead of stepping along the ray, and the cost no
 * longer depends on the bending. Units: the hole's Schwarzschild radius is 1.
 *
 * Sharpness. The still picture is always traced at the screen's real pixels, up
 * to 3840 x 2160. Only while it is being turned or scrolled, and only on a device
 * that can't keep up, is it traced a little softer; it sharpens when it rests.
 *
 * Contract with the page (index.html, music.html, playground.html, extras.js):
 * canvas#space; html.space-live / html.no-webgl; .light / .claude-mode retint it;
 * events space:explode -> space:exploded and space:implode; data-ambient,
 * data-count and data-dpr on the canvas; dragging in .hero-pin turns the view with
 * inertia and the cursor leans it; scroll pulls the camera back and the hole drifts
 * up and fades while stars and dust stay; prefers-reduced-motion draws still
 * frames. Without WebGL2 the particle version (data-legacy-src) takes over.
 * hole-controls.js adds the panel that plays with it, through window.__space. */
(function () {
    'use strict';

    var root = document.documentElement;
    var canvas = document.getElementById('space');
    if (!canvas) return;
    var ambient = canvas.hasAttribute('data-ambient');           // a background for another page
    var LEGACY = canvas.getAttribute('data-legacy-src') || 'assets/js/galaxy-particles.js?v=3';
    var dead = false;
    function fallBack(why) {                                     // hand over to the particle version, on a fresh canvas
        if (dead) return;
        dead = true;
        if (window.console) console.info('[space] particle version: ' + why);
        var fresh = canvas.cloneNode(false);
        if (canvas.parentNode) canvas.parentNode.replaceChild(fresh, canvas);
        var s = document.createElement('script'); s.src = LEGACY;
        document.head.appendChild(s);
    }

    var gl = null;
    try { gl = canvas.getContext('webgl2', { alpha: true, antialias: false, depth: false, stencil: false, premultipliedAlpha: true, powerPreference: 'high-performance' }); } catch (e) {}
    if (!gl) { fallBack('no WebGL2'); return; }

    function mq(q) { return !!window.matchMedia && window.matchMedia(q).matches; }
    function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
    var reduce = mq('(prefers-reduced-motion: reduce)');
    var isMobile = mq('(max-width: 768px)') || mq('(pointer: coarse)') && Math.min(window.innerWidth, window.innerHeight) < 600;
    var lowBudget = !!canvas.dataset.count && parseInt(canvas.dataset.count, 10) < 30000;     // a page sharing the GPU
    var MAX_PIXELS = 3840 * 2160;

    /* ── The table of light paths ─────────────────────────────────────── */
    var CAM_D = 28;                                              // how far the eye is from the hole
    var R_IN = 2.5, R_OUT = 15, U_IN = 1 / R_IN, U_OUT = 1 / R_OUT;   // the disc lies between these radii
    var B_C = 1.5 * Math.sqrt(3);                                // light aimed closer than this falls in: the shadow's edge
    var B_IN = R_IN / Math.sqrt(1 - U_IN);                       // light aimed here just grazes R_IN
    var B_MAX = R_OUT / Math.sqrt(1 - U_OUT);                    // light aimed wider never meets the disc
    var NQ = 96, NX = 512, NL = 512, L0 = Math.log(1e-6), L1 = Math.log(B_IN / B_C - 1);

    // u'' = -u + 1.5 u^2 along the sweep psi, and w = du/db alongside it (w'' = -w + 3 u w)
    function step(s, h) {
        var u = s[0], p = s[1], w = s[2], q = s[3], hh = h / 2;
        var a1 = -u + 1.5 * u * u, c1 = -w + 3 * u * w;
        var u2 = u + hh * p, p2 = p + hh * a1, w2 = w + hh * q, q2 = q + hh * c1, a2 = -u2 + 1.5 * u2 * u2, c2 = -w2 + 3 * u2 * w2;
        var u3 = u + hh * p2, p3 = p + hh * a2, w3 = w + hh * q2, q3 = q + hh * c2, a3 = -u3 + 1.5 * u3 * u3, c3 = -w3 + 3 * u3 * w3;
        var u4 = u + h * p3, p4 = p + h * a3, w4 = w + h * q3, q4 = q + h * c3, a4 = -u4 + 1.5 * u4 * u4, c4 = -w4 + 3 * u4 * w4;
        s[0] = u + h / 6 * (p + 2 * p2 + 2 * p3 + p4); s[1] = p + h / 6 * (a1 + 2 * a2 + 2 * a3 + a4);
        s[2] = w + h / 6 * (q + 2 * q2 + 2 * q3 + q4); s[3] = q + h / 6 * (c1 + 2 * c2 + 2 * c3 + c4);
    }
    function sweep(b, uEnd) {                                    // angle to reach U_OUT, and to reach uEnd or the closest point
        var s = [0, 1 / b, 0, -1 / (b * b)], psi = 0, out = 0, h = Math.min(0.012, 0.012 * b), i, d;
        for (i = 0; i < 9000; i++) {
            var pu = s[0], pp = s[1];
            step(s, h); psi += h;
            if (!out && s[0] >= U_OUT) out = psi - (s[0] - U_OUT) / (0.5 * (s[1] + Math.max(pp, s[1])));
            if (s[0] >= uEnd && pu < uEnd && s[1] > 0) {         // settle on the crossing
                for (d = 0; d < 4; d++) { var e = (uEnd - s[0]) / Math.max(s[1], 1e-7); e = clamp(e, -h, h); step(s, e); psi += e; }
                return [psi, out];
            }
            if (s[1] <= 0) {                                     // settle on the closest point, where u' = 0
                for (d = 0; d < 4; d++) { var g = -s[1] / (-s[0] + 1.5 * s[0] * s[0]); g = clamp(g, -h, h); step(s, g); psi += g; }
                return [psi, out || psi];
            }
        }
        return [psi, out || psi];
    }
    function buildTables() {
        var U = new Float32Array(NQ * NX * 2 * 4), P = new Float32Array(NL * 3 * 4), k, i, j, b, x, r, s, n;
        for (k = 0; k < 2; k++) {
            for (i = 0; i < NX; i++) {
                x = i / (NX - 1); x = 1 - (1 - x) * (1 - x);     // rows bunch up where the paths turn over quickly
                b = k === 0 ? Math.max(0.002, B_IN * x * (1 - 1e-9)) : B_IN + (B_MAX - B_IN) * x * (1 - 1e-9) + 1e-9;
                r = sweep(b, k === 0 ? U_IN : 9);
                s = [0, 1 / b, 0, -1 / (b * b)]; n = r[0] / (NQ - 1);
                for (j = 0; j < NQ; j++) {
                    var o = ((k * NX + i) * NQ + j) * 4;
                    U[o] = s[0]; U[o + 1] = s[1]; U[o + 2] = s[2]; U[o + 3] = s[3];
                    step(s, n / 3); step(s, n / 3); step(s, n / 3);
                }
                P[(k * NL + i) * 4] = r[0]; P[(k * NL + i) * 4 + 1] = r[1];
            }
        }
        for (i = 0; i < NL; i++) { b = B_C * (1 + Math.exp(L0 + (L1 - L0) * i / (NL - 1))); P[(2 * NL + i) * 4] = sweep(b, 9)[0]; P[(2 * NL + i) * 4 + 1] = b; }
        for (i = 0; i < NL; i++) {                               // how fast the closest point swings with b
            var a = Math.max(0, i - 1), c = Math.min(NL - 1, i + 1), A = (2 * NL + a) * 4, C = (2 * NL + c) * 4;
            P[(2 * NL + i) * 4 + 2] = (P[C] - P[A]) / (B_C * (Math.exp(L0 + (L1 - L0) * c / (NL - 1)) - Math.exp(L0 + (L1 - L0) * a / (NL - 1))));
        }
        return { U: U, P: P };
    }

    /* ── Shaders ──────────────────────────────────────────────────────── */
    var HEAD = '#version 300 es\nprecision highp float; precision highp int; precision highp sampler2D;\n';
    function f(v) { var s = v.toPrecision(9); return /[.e]/.test(s) ? s : s + '.0'; }
    var QUAD = HEAD + 'void main() { vec2 p = vec2(float((gl_VertexID & 1) << 2), float((gl_VertexID & 2) << 1)) - 1.0; gl_Position = vec4(p, 0.0, 1.0); }';

    // The gas, drawn once into a texture: across = once round the disc, up = outward (log r).
    // R strands, G clouds, B the finest strands, A the large wisps that shape the outer edge.
    var BAKE = HEAD + `
uniform vec2 uSize; out vec4 o;
uvec2 h2(uvec2 v) { v = v * 1664525u + 1013904223u; v.x += v.y * 1664525u; v.y += v.x * 1664525u; v ^= v >> 16u; v.x += v.y * 1664525u; v.y += v.x * 1664525u; v ^= v >> 16u; return v; }
vec2 rnd(ivec2 c, int per, int s) { c.x = ((c.x % per) + per) % per; return vec2(h2(uvec2(c.x + s * 7919, c.y + 4096 + s * 131))) / 4294967296.0; }
vec2 grd(ivec2 c, int per, int s) { float a = rnd(c, per, s).x * 6.2831853; return vec2(cos(a), sin(a)); }
float ns(vec2 p, int per, int s) {
    vec2 i = floor(p), q = p - i; ivec2 c = ivec2(i); vec2 w = q * q * q * (q * (q * 6.0 - 15.0) + 10.0);
    return 1.414 * mix(mix(dot(grd(c, per, s), q), dot(grd(c + ivec2(1, 0), per, s), q - vec2(1, 0)), w.x),
                       mix(dot(grd(c + ivec2(0, 1), per, s), q - vec2(0, 1)), dot(grd(c + ivec2(1, 1), per, s), q - vec2(1, 1)), w.x), w.y);
}
float fb(vec2 uv, vec2 fr, int oct, float gain, int s) {
    float a = 1.0, t = 0.0, n = 0.0; int per = int(fr.x); vec2 q = fr;
    for (int i = 0; i < oct; i++) { t += a * ns(uv * q, per, s + i); n += a; a *= gain; per *= 2; q = vec2(float(per), q.y * 2.0); }
    return t / n;
}
void main() {
    vec2 uv = gl_FragCoord.xy / uSize;
    float w1 = fb(uv, vec2(3.0, 5.0), 4, 0.5, 11), w2 = fb(uv + vec2(0.0, w1 * 0.05), vec2(7.0, 13.0), 4, 0.5, 23);
    vec2 q = uv + vec2(0.0, w1 * 0.030 + w2 * 0.012);            // the strands wander, merge and part
    float s1 = fb(q, vec2(5.0, 26.0), 4, 0.60, 37), s2 = fb(q, vec2(13.0, 110.0), 3, 0.66, 53), s3 = fb(q + vec2(0.0, w2 * 0.004), vec2(29.0, 400.0), 2, 0.7, 71);
    float strands = 0.5 + 1.10 * s1 + 0.80 * s2 + 0.60 * s3;
    float ridge = 1.0 - abs(fb(q, vec2(9.0, 44.0), 3, 0.55, 91)) * 3.2;      // thin bright filaments
    strands = mix(strands, strands + 0.45 * max(ridge, 0.0) - 0.12, 0.75);
    vec2 c = uv + vec2(w1 * 0.05, w2 * 0.05);
    float clouds = 0.5 + 1.45 * fb(c, vec2(7.0, 9.0), 6, 0.58, 113);
    float micro = 0.5 + 1.2 * fb(q + vec2(0.0, w2 * 0.006), vec2(23.0, 760.0), 2, 0.8, 131);
    float wisps = 0.5 + 1.1 * fb(uv + vec2(w2 * 0.03, w1 * 0.06), vec2(4.0, 7.0), 5, 0.6, 173);
    o = clamp(vec4(strands, clouds, micro, wisps), 0.0, 1.0);
}`;

    var TRACE = HEAD + `
uniform sampler2D tU, tP, tGas, tBloom;
uniform vec2 uRes, uCen; uniform float uPx, uK;                  // canvas, hole centre, shadow radius in pixels, slope per pixel
uniform vec4 uView;                                              // sin/cos elevation, cos/sin roll
uniform float uAz, uT, uFade, uExplode, uGain, uBloomK; uniform vec3 uHot, uMid, uCool; uniform int uMode, uN;
uniform float uBend, uTint, uOut;                                // light bending, front/back colouring, size of the disc
out vec4 o;
const float PI = 3.14159265359, D = ${f(CAM_D)}, BC = ${f(B_C)}, BI = ${f(B_IN)}, BM = ${f(B_MAX)}, RI = ${f(R_IN)}, RO = ${f(R_OUT)};
const float LV = ${f(Math.log(R_OUT / R_IN))}, H = 0.0065;       // the disc's half-thickness, as a share of its radius
const float PER = 26.0, SPIN = 1.75;

float gPsiE, gPsiP, gdP, gB; int gK; float gRow;                 // this ray: sweep to the table's end, to its closest point, and its row
vec4 P1(int row, float x) { x = clamp(x, 0.0, 1.0) * float(${NL - 1}); float i = min(floor(x), float(${NL - 2})); return mix(texelFetch(tP, ivec2(int(i), row), 0), texelFetch(tP, ivec2(int(i) + 1, row), 0), x - i); }
// u, du/dpsi and du/db after sweeping psi, before the closest point
vec3 path(float psi) {
    float q = clamp(psi / gPsiE, 0.0, 1.0) * float(${NQ - 1}), j = min(floor(q), float(${NQ - 2})), t = q - j, h = gPsiE / float(${NQ - 1});
    float x = gRow * float(${NX - 1}), i = min(floor(x), float(${NX - 2})); int c = int(j), r = int(i) + gK * ${NX};
    vec4 a = mix(texelFetch(tU, ivec2(c, r), 0), texelFetch(tU, ivec2(c, r + 1), 0), x - i), b = mix(texelFetch(tU, ivec2(c + 1, r), 0), texelFetch(tU, ivec2(c + 1, r + 1), 0), x - i);
    float t2 = t * t, t3 = t2 * t;
    vec2 v = (2.0 * t3 - 3.0 * t2 + 1.0) * a.xz + (t3 - 2.0 * t2 + t) * h * a.yw + (3.0 * t2 - 2.0 * t3) * b.xz + (t3 - t2) * h * b.yw;
    return vec3(v.x, mix(a.y, b.y, t), v.y);
}
vec3 light(float psi) {                                          // the same along the whole path: it is a mirror image about the closest point
    if (psi <= gPsiE || gB < BC) return path(psi);
    vec3 v = path(2.0 * gPsiP - psi); return vec3(v.x, -v.y, v.z + v.y * 2.0 * gdP);
}
// With the bending turned down, the same sweep along a straight line, or anything in between. th: angle between the ray and the hole.
vec3 ray(float psi, float s, float so, float th, float dsc) {
    if (uBend >= 1.0) return light(psi);
    vec3 v = vec3(0.0); bool out2 = gK == 1 || gB > BC;
    if (psi > so && !(out2 && psi > 2.0 * gPsiP - so)) v = psi > gPsiE && (!out2 || psi < 2.0 * gPsiP - gPsiE) ? vec3(1.0 / RI + (out2 ? min(psi - gPsiE, 2.0 * gPsiP - gPsiE - psi) : psi - gPsiE) / gB, 0.0, 0.0) : light(psi);
    float e = sqrt(1.0 - 1.0 / D), bs = gB * e, sn = sin(s + th), cn = cos(s + th);
    vec3 l = vec3(sn / bs, cn / bs, 0.0); l.z = cn * e / (D * cos(th) * bs) - sn * e / (bs * bs) - l.y * dsc;
    return mix(l, v, uBend);
}
// The gas at radius r, angle phi; g1 and g2 say how far one pixel right and up reaches on the disc (dr, dphi).
void gas(float r, float phi, vec2 g1, vec2 g2, out vec3 S, out float tau) {
    float om = SPIN * inversesqrt(r * r * r), dom = -1.5 * om / r, ph = uT / PER;
    float f1 = fract(ph), f2 = fract(ph + 0.5), w = abs(2.0 * f1 - 1.0), t1 = (f1 - 0.5) * PER, t2 = (f2 - 0.5) * PER;
    float v = log(r / RI) / LV; vec2 k = vec2(1.0 / 6.2831853, 1.0 / (r * LV));
    vec4 a = textureGrad(tGas, vec2((phi - om * t1) * k.x, v), vec2((g1.y - dom * t1 * g1.x) * k.x, g1.x * k.y), vec2((g2.y - dom * t1 * g2.x) * k.x, g2.x * k.y));
    vec4 b = textureGrad(tGas, vec2((phi - om * t2) * k.x + 0.37, v), vec2((g1.y - dom * t2 * g1.x) * k.x, g1.x * k.y), vec2((g2.y - dom * t2 * g2.x) * k.x, g2.x * k.y));
    vec4 n = mix(a, b, w); n = 0.5 + (n - 0.5) * inversesqrt(w * w + (1.0 - w) * (1.0 - w));      // two layers trade places without the picture going flat
    float calm = 1.0 - smoothstep(3.0, 4.5, r);                  // close to the inner edge the strands run into even rings, so the edge is clean
    if (calm > 0.0) { vec4 e = textureGrad(tGas, vec2(0.137, v), vec2(0.0, g1.x * k.y), vec2(0.0, g2.x * k.y)); n.xz = mix(n.xz, e.xz, 0.9 * calm); n.y = mix(n.y, 0.5 * e.y + 0.32, 0.72 * calm); }
    float fp = length(vec2(g1.x, g2.x));                         // the edges widen with the pixel, so far images never sparkle
    float edge = r + (n.w - 0.5) * 3.4;
    float inner = smoothstep(2.85 - fp, 3.45 + fp, r + (n.y - 0.5) * 0.12), outer = 1.0 - smoothstep(5.2 * uOut, 11.6 * uOut, edge);
    outer *= outer * (1.0 - smoothstep(12.0, 15.0, r));
    float st = clamp(n.x + 0.75 * (n.z - 0.5), 0.0, 1.4), cl = clamp(n.y, 0.0, 1.2);
    float x = 3.3 / r, heat = clamp(x * sqrt(x) * (0.36 + 0.85 * st) * (0.45 + 0.55 * inner), 0.0, 1.4);
    float dens = inner * outer * (0.16 + 0.3 * st + 1.35 * st * st) * (0.42 + 0.95 * cl * cl + 0.45 * cl);
    tau = 2.6 * dens * (0.55 + 0.45 * x);
    float I = pow(x, 1.05) * (0.20 + 0.25 * st + 1.75 * st * st) * (0.45 + 1.05 * cl) * inner;
    vec3 c = heat < 0.55 ? mix(uCool, uMid, heat / 0.55) : mix(uMid, uHot, min((heat - 0.55) / 0.5, 1.0) * smoothstep(0.35, 1.3, I));
    S = c * I;
}
void main() {
    vec2 q0 = gl_FragCoord.xy - uCen; q0 = vec2(uView.z * q0.x + uView.w * q0.y, -uView.w * q0.x + uView.z * q0.y);
    float q = max(length(q0), 1e-3), ta = q * uK, ca = inversesqrt(1.0 + ta * ta), fac = D / sqrt(1.0 - 1.0 / D);
    float b = max(fac * ta * ca, 0.003), db = fac * uK * ca * ca * ca;       // aim of this pixel's light, and the change per pixel
    vec3 col = vec3(0.0); float acc = 0.0, cap = clamp((mix(1.0, BC, uBend) - b) / db + 0.5, 0.0, 1.0), th = atan(ta);
    if (b < BM - 1e-3 && uFade > 0.0) {
        gB = b; gdP = 0.0;
        float so;
        if (b < BI) {
            gK = 0; gRow = 1.0 - sqrt(max(1.0 - b / BI, 0.0)); vec4 p = P1(0, gRow); gPsiE = p.x; so = p.y; gPsiP = 0.0;
            if (b > BC) { vec4 l = P1(2, (log(max(b / BC - 1.0, 1e-6)) - ${f(L0)}) / ${f(L1 - L0)}); gPsiP = l.x; gdP = l.z; }
        } else { gK = 1; gRow = 1.0 - sqrt(max(1.0 - (b - BI) / (BM - BI), 0.0)); vec4 p = P1(1, gRow), p2 = P1(1, gRow + 0.004); gPsiE = gPsiP = p.x; so = p.y;
            float g2 = min(gRow + 0.004, 1.0); gdP = (p2.x - p.x) / max((BM - BI) * ((1.0 - gRow) * (1.0 - gRow) - (1.0 - g2) * (1.0 - g2)), 1e-4); }
        // where the eye sits on the path: straight-line angle plus the first bit of bending
        float ib = 1.0 / b, w2 = max(ib * ib - 1.0 / (D * D), 1e-9), rw = sqrt(w2), sc = asin(min(b / D, 1.0)) - 0.5 * (ib * ib / rw + rw - 2.0 * ib), dsc = 1.0 / sqrt(D * D - b * b);
        float se = uView.x, ce = uView.y, cx = q0.x / q, sx = q0.y / q;
        vec3 C = vec3(0.0, se, ce), X = vec3(1.0, 0.0, 0.0), Y = vec3(0.0, ce, -se), T = cx * X + sx * Y, T2 = -sx * X + cx * Y;
        float si = max(sqrt(se * se + sx * sx * ce * ce), 1e-4), s0 = atan(-se, sx * ce);         // tilt of this ray's plane, and where it cuts the disc
        float w = si > 2.3 * H ? asin(2.3 * H / si) : 0.5 * PI;
        float N = float(uN);
        for (int seg = 0; seg < 2; seg++) {
            float a, z;
            if (seg == 0) { a = max(so, sc); z = gK == 1 ? 2.0 * gPsiP - so : gPsiE; }
            else { if (gK == 1 || b <= BC || uBend < 1.0) break; a = 2.0 * gPsiP - gPsiE; z = 2.0 * gPsiP - so; }
            if (uBend < 1.0) { z = max(gK == 1 || b > BC ? 2.0 * gPsiP - so : gPsiE, sc + PI); a = sc; }
            float k0 = ceil((a - w - s0 - sc) / PI);
            for (int j = 0; j < 3; j++) {
                float pk = s0 + sc + (k0 + float(j)) * PI;
                float lo = max(a, pk - w), hi = min(z, pk + w);
                if (hi <= lo) { if (pk - w > z) break; continue; }
                float dp = (hi - lo) / N;
                for (int i = 0; i < uN; i++) {
                    float psi = lo + (float(i) + 0.5) * dp, s = psi - sc; vec3 L = ray(psi, s, so, th, dsc); float r = 1.0 / max(L.x, 1e-3);
                    if (r > RO || r < RI) continue;
                    vec3 p = C * cos(s) + T * sin(s), dpds = -C * sin(s) + T * cos(s);
                    float lat = p.y / H, ys = dpds.y, dchi = 1.0 / q;
                    float ds = -(cx * ce * sin(s)) * ys / (ys * ys + H * H);
                    vec3 dT = dpds * ds + T2 * sin(s); float pl = max(dot(p.xz, p.xz), 1e-4);
                    vec2 g2 = vec2(-r * r * L.y * ds, (p.x * dT.z - p.z * dT.x) / pl) * dchi;
                    vec2 g1 = vec2(-r * r * (L.z + L.y * dsc) * db, 0.0);
                    vec2 st = vec2(-r * r * L.y, (p.x * dpds.z - p.z * dpds.x) / pl) * dp;             // blur to the distance between samples
                    g1 = st + (st.x * g1.x < 0.0 ? -g1 : g1);
                    vec3 S; float tau; gas(r, atan(p.z, p.x) + uAz, g1, g2, S, tau);
                    if (uTint > 0.0) { float m = max(S.r, max(S.g, S.b)); S = mix(S, (mix(vec3(0.10, 0.36, 1.0), vec3(1.0, 0.42, 0.09), smoothstep(-0.18, 0.18, p.z / r)) + 0.22 * smoothstep(0.7, 2.6, m)) * m, uTint); }
                    if (uBend < 1.0 && s + th > 0.5 * PI) tau *= 1.0 - cap;                               // behind the bare hole
                    float al = 1.0 - exp(-tau * r / (1.7724539 * H * b) * exp(-lat * lat) * dp);
                    col += (1.0 - acc) * al * S; acc += (1.0 - acc) * al;
                }
                acc = 1.0 - (1.0 - acc) * (1.0 - smoothstep(0.08, 0.55, acc));                       // what lies behind the gas shows only where the gas is thin
                if (acc > 0.995) break;
            }
            if (acc > 0.995) break;
            if (seg == 0) {                                      // light that circled the hole many times: a hair-thin line on the shadow's edge
                float lw = max(0.0085, 1.1 * db), e = (b - BC - 0.012) / lw;
                col += (1.0 - acc) * uBend * uBend * uBend * mix(uMid, uHot, 0.5) * (0.0085 / lw) * exp(-e * e);
            }
        }
    }
    col *= uGain;
    float a = 1.0 - (1.0 - acc) * (1.0 - cap);
    float k = uFade * (1.0 - uExplode) * (1.0 - uExplode);
    if (uMode == 1) { o = vec4(col * k, 1.0); return; }           // the glow is made from a small copy of the same picture
    col *= k; a *= k;
    vec3 bl = texture(tBloom, gl_FragCoord.xy / uRes).rgb * uBloomK; bl *= 1.0 - 0.9 * cap * (1.0 - acc);
    col += bl * mix(vec3(1.0), uMid / max(max(uMid.r, uMid.b), 1e-3), 0.5 * (1.0 - uTint));
    col = 1.0 - exp(-col); col = pow(col, vec3(1.0 / 2.2));
    float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5;
    col = max(col + n / 255.0 * step(1e-4, max(col.r, a)), 0.0);
    o = vec4(col, clamp(max(a, max(col.r, max(col.g, col.b))), 0.0, 1.0));
}`;

    var DOWN = HEAD + `uniform sampler2D t; uniform vec2 uTo; uniform float uFirst; out vec4 o;
void main() { vec2 uv = gl_FragCoord.xy / uTo, d = 0.5 / uTo;
    vec3 c = texture(t, uv).rgb * 4.0 + texture(t, uv + d).rgb + texture(t, uv - d).rgb + texture(t, uv + vec2(d.x, -d.y)).rgb + texture(t, uv + vec2(-d.x, d.y)).rgb; c /= 8.0;
    if (uFirst > 0.5) c *= smoothstep(0.35, 2.2, max(c.r, max(c.g, c.b))); o = vec4(c, 1.0); }`;
    var UP = HEAD + `uniform sampler2D t; uniform vec2 uTo; uniform float uW; out vec4 o;
void main() { vec2 uv = gl_FragCoord.xy / uTo, d = 1.0 / uTo; vec3 c = vec3(0.0);
    c += texture(t, uv + vec2(-2.0 * d.x, 0.0)).rgb + texture(t, uv + vec2(2.0 * d.x, 0.0)).rgb + texture(t, uv + vec2(0.0, 2.0 * d.y)).rgb + texture(t, uv - vec2(0.0, 2.0 * d.y)).rgb;
    c += 2.0 * (texture(t, uv + d).rgb + texture(t, uv - d).rgb + texture(t, uv + vec2(d.x, -d.y)).rgb + texture(t, uv + vec2(-d.x, d.y)).rgb);
    o = vec4(c / 12.0 * uW, 1.0); }`;
    // Enlarge the softer picture used while moving on a slow device (Catmull-Rom, 5 taps)
    var BLIT = HEAD + `uniform sampler2D t; uniform vec2 uTo, uFrom; out vec4 o;
void main() { vec2 p = gl_FragCoord.xy / uTo * uFrom, c = floor(p - 0.5) + 0.5, f = p - c;
    vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f)), w1 = 1.0 + f * f * (-2.5 + 1.5 * f), w2 = f * (0.5 + f * (2.0 - 1.5 * f)), w3 = f * f * (-0.5 + 0.5 * f);
    vec2 w = w1 + w2, m = (c + w2 / w) / uFrom, a = (c - 1.0) / uFrom, b = (c + 2.0) / uFrom;
    vec4 s = texture(t, m) * w.x * w.y + texture(t, vec2(a.x, m.y)) * w0.x * w.y + texture(t, vec2(b.x, m.y)) * w3.x * w.y + texture(t, vec2(m.x, a.y)) * w.x * w0.y + texture(t, vec2(m.x, b.y)) * w.x * w3.y;
    o = max(s / (w.x * w.y + (w0.x + w3.x) * w.y + w.x * (w0.y + w3.y)), 0.0); }`;

    var STAR_V = HEAD + `
layout(location = 0) in vec4 aPos; layout(location = 1) in float aSeed;       // xyz, size
uniform vec4 uCam, uProj; uniform vec2 uSpin; uniform float uPR, uSh, uPull; out float vSeed; out float vVis; out float vK;
void main() {
    vec3 p = aPos.xyz; p = vec3(uSpin.x * p.x + uSpin.y * p.z, p.y + uCam.w, -uSpin.y * p.x + uSpin.x * p.z);
    p -= vec3(0.0, uCam.xy); vec3 F = vec3(0.0, uProj.zw), U = vec3(0.0, -uProj.w, uProj.z);             // look direction and up
    vec3 v = vec3(p.x, dot(p, U), -dot(p, F));
    vec3 hc = vec3(0.0, uCam.x, uCam.y); vec3 hv = vec3(0.0, -dot(hc, U), dot(hc, F));                   // the hole, seen by the camera
    float Ds = length(v), Dl = length(hv); vec3 ax = hv / Dl, d = v / Ds; float cb = clamp(dot(ax, d), -1.0, 1.0), be = acos(cb), Dls = max(Ds - Dl, 0.0);
    float e2 = 7.3 * uSh * uSh * uPull * Dls / Ds, th = 0.5 * (be + sqrt(be * be + 4.0 * e2)); vec3 pp = d - ax * cb; float pl = length(pp);
    vec3 pn = pl > 1e-4 ? pp / pl : vec3(1.0, 0.0, 0.0);
    v = (ax * cos(th) + pn * sin(th)) * Ds; vVis = 1.0;
    gl_Position = vec4(v.x * uProj.x, v.y * uProj.y, 0.0, -v.z);
    float s = aPos.w * 2.4 * uPR * (40.0 / max(-v.z, 1.0)); vK = min(1.0, s * s / 4.0); gl_PointSize = max(s, 2.0); vSeed = aSeed;
}`;
    var STAR_F = HEAD + `uniform float uT, uOp, uTw; uniform vec3 uCol; in float vSeed; in float vVis; in float vK; out vec4 o;
void main() { float d = length(gl_PointCoord - 0.5) * 2.0; if (d > 1.0) discard; float a = (1.0 - d) * (1.0 - d);
    a *= mix(0.85, 0.55 + 0.45 * sin(uT * (0.5 + vSeed * 1.5) + vSeed * 50.0), uTw) * uOp * vVis * vK; o = vec4(uCol * a, a); }`;
    var DUST_V = HEAD + `
layout(location = 0) in vec4 aPos; layout(location = 1) in float aSeed;
uniform vec2 uProj; uniform float uT, uPR, uScroll, uDrift; out float vA;
void main() {
    vec3 p = aPos.xyz; float near = 1.0 - clamp((-p.z - 2.5) / 10.0, 0.0, 1.0), H = -p.z / uProj.y, W = -p.z / uProj.x;
    p.x += sin(uT * 0.15 + aSeed * 6.283) * 0.25 * uDrift; p.y += cos(uT * 0.12 + aSeed * 9.0) * 0.2 * uDrift + uScroll * 2.0 * H * (0.22 + 0.38 * near);
    H *= 1.2; W *= 1.2; p.x = mod(p.x + W, 2.0 * W) - W; p.y = mod(p.y + H, 2.0 * H) - H;
    gl_Position = vec4(p.x * uProj.x, p.y * uProj.y, 0.0, -p.z); gl_PointSize = aPos.w * uPR * (13.0 / -p.z); vA = 0.35 + 0.65 * near;
}`;
    var DUST_F = HEAD + `uniform float uOp; uniform vec3 uCol; in float vA; out vec4 o;
void main() { float d = length(gl_PointCoord - 0.5) * 2.0; if (d > 1.0) discard; float a = pow(1.0 - d, 1.8) * uOp * vA; o = vec4(uCol * a, a); }`;
    // The easter egg: the disc bursts into grains, and gathers itself again on the way back
    var BURST_V = HEAD + `
layout(location = 0) in vec4 aPos; layout(location = 1) in float aSeed;       // r, angle, and two random numbers
uniform vec4 uView; uniform vec2 uRes, uCen; uniform float uK, uAz, uE, uPR; out float vA; out float vH;
void main() {
    float e = uE * uE, r = aPos.x, a = aPos.y - uAz + e * 1.5 / r; vec3 p = vec3(cos(a) * r, (aPos.z - 0.5) * 0.1 * r, sin(a) * r);
    p += normalize(p + vec3(0.0, (aPos.z - 0.5) * 6.0, 0.0)) * e * (16.0 + 34.0 * aPos.w) + (vec3(aSeed, aPos.z, aPos.w) - 0.5) * e * 26.0;
    vec3 C = vec3(0.0, uView.xy), Y = vec3(0.0, uView.y, -uView.x); float z = ${f(CAM_D)} - dot(p, C); vec2 s = vec2(p.x, dot(p, Y)) / max(z, 0.5) / uK;
    s = vec2(uView.z * s.x - uView.w * s.y, uView.w * s.x + uView.z * s.y) + uCen;
    gl_Position = z < 1.0 ? vec4(3.0, 3.0, 0.0, 1.0) : vec4(s / uRes * 2.0 - 1.0, 0.0, 1.0);
    gl_PointSize = clamp((1.6 + 2.6 * aSeed) * uPR * ${f(CAM_D)} / max(z, 4.0), 2.0, 22.0 * uPR); vA = smoothstep(0.0, 0.12, uE) * (1.0 - smoothstep(0.55, 1.0, uE)); vH = clamp(3.4 / r, 0.0, 1.0);
}`;
    var BURST_F = HEAD + `uniform vec3 uHot, uMid; in float vA; in float vH; out vec4 o;
void main() { float d = length(gl_PointCoord - 0.5); if (d > 0.5) discard; float a = exp(-d * d * 22.0) * vA; vec3 c = pow(mix(uMid, uHot, vH), vec3(1.0 / 2.2)); o = vec4(c * a, 0.0); }`;

    // Loose grains beyond the gas. Each one circles at its own speed and is put where its bent light arrives,
    // by searching the same table for the aim b whose path passes through it.
    var LOOK = TRACE.slice(TRACE.indexOf('float gPsiE'), TRACE.indexOf('// With the bending'));
    var GRAIN_V = HEAD + `
layout(location = 0) in vec4 aPos; layout(location = 1) in float aSeed;       // r, angle, height, size
uniform sampler2D tU, tP; uniform vec4 uView; uniform vec2 uRes, uCen; uniform float uK, uAz, uT, uPR, uBend, uOut, uBoost; out float vA; out float vH; out float vF;
` + TRACE.slice(TRACE.indexOf('const float PI'), TRACE.indexOf('float gPsiE')) + LOOK + `
float reach(float b, float s) {                                  // how deep (1/r) the light aimed at b is after sweeping s
    gB = b; gdP = 0.0;
    if (b < BI) { gK = 0; gRow = 1.0 - sqrt(max(1.0 - b / BI, 0.0)); gPsiE = P1(0, gRow).x; gPsiP = b > BC ? P1(2, (log(max(b / BC - 1.0, 1e-6)) - ${f(L0)}) / ${f(L1 - L0)}).x : 99.0; }
    else { gK = 1; gRow = 1.0 - sqrt(max(1.0 - (b - BI) / (BM - BI), 0.0)); gPsiE = gPsiP = P1(1, gRow).x; }
    float ib = 1.0 / b, rw = sqrt(max(ib * ib - 1.0 / (D * D), 1e-9)), psi = s + asin(min(b / D, 1.0)) - 0.5 * (ib * ib / rw + rw - 2.0 * ib);
    if (psi > 2.0 * gPsiP) return -1.0;
    if (psi > gPsiE && (b < BC || psi < 2.0 * gPsiP - gPsiE)) return 1.0;
    return light(psi).x;
}
void main() {
    float r = aPos.x, a = aPos.y - uAz + (uT * SPIN) * inversesqrt(r * r * r); vec3 p = vec3(cos(a) * r, aPos.z, sin(a) * r);
    vec3 C = vec3(0.0, uView.xy), Y = vec3(0.0, uView.y, -uView.x), n = normalize(p); float R = length(p), cs = clamp(dot(n, C), -1.0, 1.0), s = acos(cs), lo = 0.004, hi = BM - 0.01, u = 1.0 / R;
    for (int i = 0; i < 17; i++) { float m = 0.5 * (lo + hi); if (reach(m, s) > u) lo = m; else hi = m; }
    float b = 0.5 * (lo + hi), sa = b * sqrt(1.0 - 1.0 / D) / D, q = sa / sqrt(1.0 - sa * sa) / uK; vec2 d = vec2(n.x, dot(n, Y));
    float dc = dot(p, C), pr = length(vec2(p.x, dot(p, Y))); q = mix(pr / (D - dc) / uK, q, uBend); d = d / max(length(d), 1e-5) * q;
    d = vec2(uView.z * d.x - uView.w * d.y, uView.w * d.x + uView.z * d.y) + uCen;
    gl_Position = vec4(d / uRes * 2.0 - 1.0, 0.0, 1.0);
    float ro = r / min(uOut, 1.0), z = (D - dc) / D, sz = aPos.w * uBoost * uPR / max(z, 0.3); vA = min(1.0, sz * sz / 4.0) * (0.35 + 0.65 * aSeed) * smoothstep(15.0, 12.0, ro) * smoothstep(4.0, 6.5, r) * step(0.0, BM - 0.02 - b) * (dc < 0.0 && pr < 1.0 ? uBend : 1.0);
    gl_PointSize = max(sz, 2.0); vH = clamp(6.0 / r, 0.0, 1.0); vF = smoothstep(-0.18, 0.18, p.z / r);
}`;
    var GRAIN_F = HEAD + `uniform vec3 uMid, uCool; uniform float uOp, uTint; in float vA; in float vH; in float vF; out vec4 o;
void main() { float d = length(gl_PointCoord - 0.5) * 2.0; if (d > 1.0) discard; float a = exp(-d * d * 3.5) * (1.0 - d * d) * vA * uOp; o = vec4(pow(mix(mix(uCool, uMid, vH), mix(vec3(0.12, 0.4, 1.0), vec3(1.0, 0.46, 0.12), vF), uTint), vec3(1.0 / 2.2)) * a, 0.0); }`;

    /* ── GL plumbing ──────────────────────────────────────────────────── */
    var G = null;
    function program(vs, fs) {
        var p = gl.createProgram();
        [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]].forEach(function (d) {
            var s = gl.createShader(d[0]); gl.shaderSource(s, d[1]); gl.compileShader(s);
            if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error('shader: ' + gl.getShaderInfoLog(s));
            gl.attachShader(p, s);
        });
        gl.linkProgram(p);
        if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error('link: ' + gl.getProgramInfoLog(p));
        var u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
        for (var i = 0; i < n; i++) { var a = gl.getActiveUniform(p, i); u[a.name] = gl.getUniformLocation(p, a.name); }
        return { p: p, u: u };
    }
    function tex(w, h, inner, fmt, type, data, filter, wrapS) {
        var t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
        gl.texImage2D(gl.TEXTURE_2D, 0, inner, w, h, 0, fmt, type, data);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrapS || gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        return t;
    }
    function target(w, h, hdr) {
        var t = hdr ? tex(w, h, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, null, gl.LINEAR) : tex(w, h, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, null, gl.LINEAR);
        var fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
        var ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        return { t: t, fb: fb, w: w, h: h, ok: ok };
    }
    function drop(r) { if (r) { gl.deleteFramebuffer(r.fb); gl.deleteTexture(r.t); } }
    function points(data, seeds) {
        var v = gl.createVertexArray(); gl.bindVertexArray(v);
        [[data, 4], [seeds, 1]].forEach(function (d, i) { gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, d[0], gl.STATIC_DRAW); gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, d[1], gl.FLOAT, false, 0, 0); });
        gl.bindVertexArray(null);
        return { v: v, n: seeds.length };
    }
    function use(p) { gl.useProgram(p.p); return p.u; }
    function bind(unit, t) { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t); }

    var FOV = 50, TAN = Math.tan(FOV / 2 * Math.PI / 180);
    var starData = null, dustData = null, burstData = null, grainData = null, GRAINS = 0, tables = null;
    function scatter() {                                         // the same sky for the whole visit
        var i, n = isMobile ? 1200 : 2600, a = new Float32Array(n * 4), s = new Float32Array(n);
        for (i = 0; i < n; i++) {
            var rr = 28 + Math.random() * 50, u = Math.random() * 2 - 1, th = Math.random() * Math.PI * 2, q = Math.sqrt(1 - u * u);
            a[i * 4] = rr * q * Math.cos(th); a[i * 4 + 1] = rr * u; a[i * 4 + 2] = rr * q * Math.sin(th); a[i * 4 + 3] = 0.5 + Math.pow(Math.random(), 2.5) * 1.8; s[i] = Math.random();
        }
        starData = [a, s]; n = isMobile ? 240 : 560; a = new Float32Array(n * 4); s = new Float32Array(n);
        for (i = 0; i < n; i++) {
            var z = -(2.5 + Math.random() * 10), hh = TAN * -z * 1.2, hw = hh * 1.8;
            a[i * 4] = (Math.random() * 2 - 1) * hw; a[i * 4 + 1] = (Math.random() * 2 - 1) * hh; a[i * 4 + 2] = z; a[i * 4 + 3] = 0.6 + Math.pow(Math.random(), 1.8) * 2.4; s[i] = Math.random();
        }
        dustData = [a, s]; n = isMobile ? 9000 : 22000; a = new Float32Array(n * 4); s = new Float32Array(n);
        for (i = 0; i < n; i++) { a[i * 4] = 3 + 9 * Math.pow(Math.random(), 1.7); a[i * 4 + 1] = Math.random() * Math.PI * 2; a[i * 4 + 2] = Math.random(); a[i * 4 + 3] = Math.random(); s[i] = Math.random(); }
        burstData = [a, s]; GRAINS = lowBudget ? 4000 : isMobile ? 14000 : 34000; n = ambient ? GRAINS : GRAINS * 3; a = new Float32Array(n * 4); s = new Float32Array(n);
        for (i = 0; i < n; i++) {
            // grains gather along loose spiral streams
            var gr = 5 + 9.6 * Math.pow(Math.random(), 1.15), ga = Math.random() * Math.PI * 2;
            a[i * 4] = gr; a[i * 4 + 1] = ga; a[i * 4 + 2] = (Math.random() + Math.random() + Math.random() - 1.5) * 0.030 * gr; a[i * 4 + 3] = 0.7 + 1.3 * Math.pow(Math.random(), 4); s[i] = Math.pow(Math.random(), 2.2);
        }
        grainData = [a, s];
    }
    function build() {
        if (!tables) { tables = buildTables(); scatter(); }
        var hdr = !!(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));
        var g = { hdr: hdr, chain: [], lo: null, w: 0, h: 0 };
        g.trace = program(QUAD, TRACE); g.down = program(QUAD, DOWN); g.up = program(QUAD, UP); g.blit = program(QUAD, BLIT);
        g.star = program(STAR_V, STAR_F); g.dust = program(DUST_V, DUST_F); g.burst = program(BURST_V, BURST_F); g.grain = program(GRAIN_V, GRAIN_F);
        g.empty = gl.createVertexArray();
        g.tU = tex(NQ, NX * 2, gl.RGBA32F, gl.RGBA, gl.FLOAT, tables.U, gl.NEAREST);
        g.tP = tex(NL, 3, gl.RGBA32F, gl.RGBA, gl.FLOAT, tables.P, gl.NEAREST);
        g.stars = points(starData[0], starData[1]); g.dusts = points(dustData[0], dustData[1]); g.bursts = points(burstData[0], burstData[1]); g.grains = points(grainData[0], grainData[1]);
        // the gas texture
        var max = gl.getParameter(gl.MAX_TEXTURE_SIZE), tw = Math.min(max, lowBudget || ambient ? 2048 : isMobile ? 2048 : 4096), th = Math.min(max, lowBudget || ambient ? 1024 : 2048);
        var bake = program(QUAD, BAKE), t = target(tw, th, false);
        if (!t.ok) throw new Error('no render target');
        gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb); gl.viewport(0, 0, tw, th); gl.disable(gl.BLEND); gl.bindVertexArray(g.empty);
        var u = use(bake); gl.uniform2f(u.uSize, tw, th); gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.deleteFramebuffer(t.fb); gl.deleteProgram(bake.p);
        g.gas = t.t; gl.bindTexture(gl.TEXTURE_2D, g.gas); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.generateMipmap(gl.TEXTURE_2D);
        var an = gl.getExtension('EXT_texture_filter_anisotropic');
        if (an) gl.texParameterf(gl.TEXTURE_2D, an.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(isMobile ? 4 : 8, gl.getParameter(an.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
        G = g;
    }

    /* ── Theme ────────────────────────────────────────────────────────── */
    function lin(hex) { var n = parseInt(hex.slice(1), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255].map(function (v) { return Math.pow(v / 255, 2.2); }); }
    function srgb(hex) { var n = parseInt(hex.slice(1), 16); return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255]; }
    var THEMES = {
        dark:   { hot: lin('#FFD9A6'), mid: lin('#FFB56C'), cool: lin('#B8622A'), star: srgb('#D8E3F3'), dust: srgb('#9FB8D6'), k: [1, 0.85, 0.66] },
        claude: { hot: lin('#FFD9B8'), mid: lin('#FF9A5C'), cool: lin('#B8472A'), star: srgb('#F0D6BE'), dust: srgb('#E8B48F'), k: [1, 0.80, 0.66] },
        light:  { hot: lin('#8FA6BC'), mid: lin('#5F7E9A'), cool: lin('#3B5775'), star: srgb('#3B5775'), dust: srgb('#3B5775'), k: [0.8, 0.22, 0.24] }
    };
    function theme() { var l = root.classList.contains('light'), c = root.classList.contains('claude-mode'); return THEMES[c ? 'claude' : l ? 'light' : 'dark']; }
    var cur = JSON.parse(JSON.stringify(theme()));
    /* ── What the controls change. LOOK0 is the look the site opens with, and what reset returns to ── */
    var LOOK0 = { spin: 1, glow: 1, disc: 1, grain: 1, zoom: 1, bend: 1, tint: 0 }, want = {}, now_ = {}, colour = 'original', gasT = 0, elTo = null;
    var RANGE = { spin: [0, 3], glow: [0, 2], disc: [0.75, 1.2], grain: [0, 3], zoom: [0.6, 1.5], bend: [0, 1], tint: [0, 1] };
    for (var lk in LOOK0) want[lk] = now_[lk] = LOOK0[lk];
    var COLOURS = {
        ember:  { hot: lin('#FFC08A'), mid: lin('#FF6E32'), cool: lin('#9A2412') },
        ice:    { hot: lin('#E6F2FF'), mid: lin('#86BEFF'), cool: lin('#2C5FB4') },
        violet: { hot: lin('#F4E2FF'), mid: lin('#C08AFF'), cool: lin('#5A31B4') },
        silver: { hot: lin('#FFFFFF'), mid: lin('#DDE2EA'), cool: lin('#727C8C') }
    };
    var frameTo = { x: 0, y: 0, k: 1 }, fr = { x: 0, y: 0, k: 1 };                        // room left beside an open panel
    function stepLook(k60) {
        var e = reduce ? 1 : 1 - Math.pow(0.8, k60), slow = reduce ? 1 : 1 - Math.pow(0.88, k60), n, busy = false;
        for (n in want) { var d = want[n] - now_[n]; if (Math.abs(d) < 0.002) now_[n] = want[n]; else { now_[n] += d * (n === 'bend' || n === 'tint' ? slow : e); busy = true; } }
        for (n in fr) { var g = frameTo[n] - fr[n]; if (Math.abs(g) < 0.0008) fr[n] = frameTo[n]; else { fr[n] += g * slow; busy = true; } }
        if (elTo !== null) { drag.el += (elTo - drag.el) * slow; busy = true; if (Math.abs(elTo - drag.el) < 0.002) { drag.el = elTo; elTo = null; } }
        if (busy) moved();
    }
    function lerpTheme(k) { var t = theme(); if (COLOURS[colour] && t !== THEMES.light) t = { hot: COLOURS[colour].hot, mid: COLOURS[colour].mid, cool: COLOURS[colour].cool, star: t.star, dust: t.dust, k: t.k }; for (var n in cur) for (var i = 0; i < 3; i++) cur[n][i] += (t[n][i] - cur[n][i]) * k; }

    /* ── Boring mode: explode on the way out, implode on the way back ─── */
    var explode = root.classList.contains('light') ? 1 : 0, exFrom = explode, exTo = explode, exT0 = 0, EX_DUR = 1100;
    function exploded() { window.dispatchEvent(new CustomEvent('space:exploded')); }
    function startExplode(to) {
        if (reduce) { explode = exFrom = exTo = to; if (to === 1) exploded(); dirty = true; start(); return; }
        exFrom = explode; exTo = to; exT0 = performance.now(); start();
    }
    function stepExplode(now) {
        if (explode === exTo) return;
        var k = Math.min(1, (now - exT0) / EX_DUR), e = exTo === 1 ? k * k * k : 1 - Math.pow(1 - k, 3);
        explode = exFrom + (exTo - exFrom) * e;
        if (k >= 1) { explode = exTo; if (exTo === 1) exploded(); }
    }
    window.addEventListener('space:explode', function () { startExplode(1); });
    window.addEventListener('space:implode', function () { startExplode(0); });

    /* ── Scroll, pointer, drag ────────────────────────────────────────── */
    var HALF = Math.PI / 2, EL0 = 0.085, ROLL = -0.13;           // the opening view: about 5 degrees above the disc, leaning a little
    var scrollP = 0, dirty = true, movedAt = -1e9;
    var drag = { on: false, x: 0, y: 0, vx: 0, vy: 0, el: EL0, az: 0.6, far: 0, free: false };
    var mx = 0, my = 0, leanE = 0, leanA = 0;
    function moved() { movedAt = performance.now(); }
    if (!reduce && mq('(hover: hover)')) {
        window.addEventListener('mousemove', function (e) { mx = (e.clientX / window.innerWidth - 0.5) * 2; my = (e.clientY / window.innerHeight - 0.5) * 2; }, { passive: true });
        document.addEventListener('mouseleave', function () { mx = 0; my = 0; });
        window.addEventListener('blur', function () { mx = 0; my = 0; });
    }
    function readScroll() {
        var p = ambient ? 0.5 + window.scrollY / (window.innerHeight * 1.8) : window.scrollY / (window.innerHeight * 1.4);
        if (reduce) p = ambient ? 0.5 : (window.scrollY > window.innerHeight * 0.6 ? 1.6 : 0);
        if (ambient) p = Math.min(p, 1.4);
        p = clamp(p, 0, 12);
        if (window.__space && window.__space.hold) p = window.__space.hold(p);              // the fall below the intro keeps the hole in sight
        if (p !== scrollP) { scrollP = p; dirty = true; moved(); }
    }
    window.addEventListener('scroll', readScroll, { passive: true });
    var pin = document.querySelector('.hero-pin');
    if (pin && !reduce) {
        pin.classList.add('grab');
        pin.addEventListener('pointerdown', function (e) {
            if (e.button !== undefined && e.button !== 0) return;
            elTo = null; drag.on = true; drag.x = e.clientX; drag.y = e.clientY; drag.vx = drag.vy = 0; drag.far = 0;
            drag.free = !(e.pointerType === 'touch' || e.pointerType === 'pen');
            pin.classList.add('grabbing');
            try { pin.setPointerCapture(e.pointerId); } catch (err) {}
            e.preventDefault();
        });
        pin.addEventListener('pointermove', function (e) {
            if (!drag.on) return;
            var dx = e.clientX - drag.x, dy = e.clientY - drag.y;
            drag.x = e.clientX; drag.y = e.clientY;
            // on a touch screen a swipe up or down scrolls the page. A drag that sets off sideways belongs to the
            // hole, and from then on it turns it in every direction
            if (!drag.free) { drag.far += Math.abs(dx); if (drag.far > 14) drag.free = true; dy = 0; }
            drag.vx = dx * 0.006; drag.vy = dy * 0.0065;
            drag.az += drag.vx; drag.el = clamp(drag.el + drag.vy, -HALF, HALF); moved();
        });
        var endDrag = function () { drag.on = false; pin.classList.remove('grabbing'); };
        pin.addEventListener('pointerup', endDrag); pin.addEventListener('pointercancel', endDrag);
    }

    /* ── Where everything is this frame ───────────────────────────────── */
    var W = 1, H = 1, DPR = 1, CAM_K = 0.92, CAM_SET = null, SHADOW = 1.3, lastT = 0, V = {};
    function place(t) {
        var dt = Math.min(Math.max(t - lastT, 0), 0.1), k60 = dt * 60; lastT = t;
        stepLook(k60); gasT += dt * now_.spin;
        var p = scrollP, pe = p < 1 ? p * p * (3 - 2 * p) : p, zoom = Math.min(pe, 1.6), after = Math.max(0, p - 1.6);
        var hover = drag.on ? 0 : Math.max(0, 1 - after), ease = 1 - Math.pow(1 - 0.045, k60);
        leanE += (-my * (my > 0 ? 0.045 : 0.16) * hover - leanE) * ease; leanA += (mx * 0.38 * hover - leanA) * ease;
        if (!drag.on) { drag.az += drag.vx * k60; drag.el = clamp(drag.el + drag.vy * k60, -HALF, HALF); drag.vx *= Math.pow(0.94, k60); drag.vy *= Math.pow(0.9, k60); if (Math.abs(drag.vx) + Math.abs(drag.vy) > 0.0006) moved(); }
        var cy = 1.0 * CAM_K + zoom * 2.6, cz = 7.6 * CAM_K + zoom * 5.6, ty = -(zoom + after * 0.9) * 1.15;
        var fl = Math.hypot(ty - cy, cz), fy = (ty - cy) / fl, fz = -cz / fl;                  // look direction (0, fy, fz)
        var hy = -(cy * -fz + cz * fy), hz = -(cy * fy + cz * fz);                             // the hole, up and ahead of the camera
        var dist = Math.hypot(cy, cz), sh = Math.asin(SHADOW / dist), foc = H / 2 / TAN;
        V.cy = cy; V.cz = cz; V.fy = fy; V.fz = fz; V.sh = sh; V.t = t;
        V.cx = W / 2 + fr.x * DPR; V.sy = H / 2 + hy / hz * foc + fr.y * DPR; V.px = Math.tan(sh) * foc * (1 - 0.5 * explode) * now_.zoom * fr.k;
        V.k = Math.tan(Math.asin(B_C * Math.sqrt(1 - 1 / CAM_D) / CAM_D)) / V.px;               // slope of the light per pixel
        V.el = clamp(drag.el + (leanE + Math.min(zoom, 1.2) * 0.13) * Math.cos(drag.el), -HALF, HALF); V.az = drag.az + leanA + zoom * 0.9;
        var fade = p < 0.85 ? 1 : Math.max(0, 1 - (p - 0.85) / 1.05);
        if (ambient) fade *= 0.85 - 0.35 * clamp((p - 0.5) / 0.5, 0, 1);
        V.fade = explode < 1 && fade > 0.002 ? fade : 0;
        V.dust = cur.k[2] * (1 - explode) * clamp((p - 0.75) / 0.6, 0, 1); V.star = cur.k[1] * (1 - explode); V.vps = window.scrollY / window.innerHeight;
    }

    /* ── Drawing ──────────────────────────────────────────────────────── */
    function trace(w, h, s, mode) {                              // s: this target's pixels per canvas pixel
        var u = use(G.trace);
        bind(0, G.tU); bind(1, G.tP); bind(2, G.gas); bind(3, mode === 1 ? G.tP : G.chain[1].t);
        gl.uniform1i(u.tU, 0); gl.uniform1i(u.tP, 1); gl.uniform1i(u.tGas, 2); gl.uniform1i(u.tBloom, 3);
        gl.uniform2f(u.uRes, w, h); gl.uniform2f(u.uCen, V.cx * s, V.sy * s); gl.uniform1f(u.uPx, V.px * s); gl.uniform1f(u.uK, V.k / s);
        gl.uniform4f(u.uView, Math.sin(V.el), Math.cos(V.el), Math.cos(ROLL), Math.sin(ROLL));
        gl.uniform1f(u.uAz, V.az); gl.uniform1f(u.uT, gasT + 400); gl.uniform1f(u.uBend, now_.bend); gl.uniform1f(u.uTint, now_.tint); gl.uniform1f(u.uOut, now_.disc); gl.uniform1f(u.uFade, V.fade); gl.uniform1f(u.uExplode, explode);
        gl.uniform1f(u.uGain, 1.5 * cur.k[0]); gl.uniform1f(u.uBloomK, (G.hdr ? 0.24 : 0.42) * now_.glow);
        gl.uniform3fv(u.uHot, cur.hot); gl.uniform3fv(u.uMid, cur.mid); gl.uniform3fv(u.uCool, cur.cool);
        gl.uniform1i(u.uMode, mode); gl.uniform1i(u.uN, mode === 1 || lowBudget ? 3 : isMobile ? 4 : 5);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    function view(u) {                                           // what the point sprites need to land on the traced picture
        gl.uniform4f(u.uView, Math.sin(V.el), Math.cos(V.el), Math.cos(ROLL), Math.sin(ROLL)); gl.uniform2f(u.uRes, W, H); gl.uniform2f(u.uCen, V.cx, V.sy);
        gl.uniform1f(u.uK, V.k); gl.uniform1f(u.uAz, V.az); gl.uniform1f(u.uPR, DPR);
    }
    function sizeTargets() {
        if (G.w === W && G.h === H) return;
        G.w = W; G.h = H; G.chain.forEach(drop); G.chain = []; drop(G.lo); G.lo = null;
        for (var i = 0, s = 4; i < 6; i++, s *= 2) G.chain.push(target(Math.max(2, Math.round(W / s)), Math.max(2, Math.round(H / s)), G.hdr));
        if (!G.chain[0].ok && G.hdr) { G.hdr = false; G.w = 0; sizeTargets(); }
    }
    function draw(scale) {
        sizeTargets();
        gl.disable(gl.BLEND); gl.bindVertexArray(G.empty);
        var i, u, c = G.chain, hole = V.fade > 0;
        if (hole) {                                              // the glow: a small copy, spread out in widening steps
            gl.bindFramebuffer(gl.FRAMEBUFFER, c[0].fb); gl.viewport(0, 0, c[0].w, c[0].h); trace(c[0].w, c[0].h, c[0].w / W, 1);
            u = use(G.down); gl.uniform1i(u.t, 0);
            for (i = 1; i < c.length; i++) { gl.bindFramebuffer(gl.FRAMEBUFFER, c[i].fb); gl.viewport(0, 0, c[i].w, c[i].h); bind(0, c[i - 1].t); gl.uniform2f(u.uTo, c[i].w, c[i].h); gl.uniform1f(u.uFirst, i === 1 ? 1 : 0); gl.drawArrays(gl.TRIANGLES, 0, 3); }
            u = use(G.up); gl.uniform1i(u.t, 0); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
            for (i = c.length - 2; i > 0; i--) { gl.bindFramebuffer(gl.FRAMEBUFFER, c[i].fb); gl.viewport(0, 0, c[i].w, c[i].h); bind(0, c[i + 1].t); gl.uniform2f(u.uTo, c[i].w, c[i].h); gl.uniform1f(u.uW, 0.72); gl.drawArrays(gl.TRIANGLES, 0, 3); }
            gl.disable(gl.BLEND);
        }
        var lo = hole && scale < 0.995;
        if (lo) {
            var lw = Math.round(W * scale), lh = Math.round(H * scale);
            if (!G.lo || G.lo.w !== lw || G.lo.h !== lh) { drop(G.lo); G.lo = target(lw, lh, false); }
            gl.bindFramebuffer(gl.FRAMEBUFFER, G.lo.fb); gl.viewport(0, 0, lw, lh); trace(lw, lh, lw / W, 0);
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, W, H); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
        gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        if (V.star > 0.002) {
            u = use(G.star); gl.bindVertexArray(G.stars.v);
            gl.uniform4f(u.uCam, V.cy, V.cz, 0, -V.vps * 2.2); gl.uniform4f(u.uProj, H / W / TAN, 1 / TAN, V.fy, V.fz); gl.uniform2f(u.uSpin, Math.cos(V.t * 0.003), Math.sin(V.t * 0.003));
            gl.uniform1f(u.uPR, DPR); gl.uniform1f(u.uSh, V.sh); gl.uniform1f(u.uPull, (1 - explode) * now_.bend); gl.uniform1f(u.uT, V.t); gl.uniform1f(u.uOp, V.star); gl.uniform1f(u.uTw, reduce ? 0 : 1); gl.uniform3fv(u.uCol, cur.star);
            gl.drawArrays(gl.POINTS, 0, G.stars.n);
        }
        gl.bindVertexArray(G.empty);
        if (lo) { u = use(G.blit); bind(0, G.lo.t); gl.uniform1i(u.t, 0); gl.uniform2f(u.uTo, W, H); gl.uniform2f(u.uFrom, G.lo.w, G.lo.h); gl.drawArrays(gl.TRIANGLES, 0, 3); }
        else if (hole) trace(W, H, 1, 0);
        if (hole) {
            u = use(G.grain); gl.bindVertexArray(G.grains.v); bind(0, G.tU); bind(1, G.tP); gl.uniform1i(u.tU, 0); gl.uniform1i(u.tP, 1);
            view(u); gl.uniform1f(u.uT, gasT + 400); gl.uniform1f(u.uBend, now_.bend); gl.uniform1f(u.uTint, now_.tint); gl.uniform1f(u.uOut, now_.disc); gl.uniform1f(u.uBoost, 1 + 0.3 * Math.max(0, now_.grain - 1)); gl.uniform1f(u.uOp, (0.85 + 0.45 * Math.max(0, now_.grain - 1)) * V.fade * (1 - explode) * (1 - explode)); gl.uniform3fv(u.uMid, cur.mid); gl.uniform3fv(u.uCool, cur.cool); gl.drawArrays(gl.POINTS, 0, Math.min(G.grains.n, Math.round(GRAINS * now_.grain)));
        }
        if (explode > 0 && explode < 1 && V.fade > 0) {
            u = use(G.burst); gl.bindVertexArray(G.bursts.v); view(u); gl.uniform1f(u.uE, explode); gl.uniform3fv(u.uHot, cur.hot); gl.uniform3fv(u.uMid, cur.mid); gl.drawArrays(gl.POINTS, 0, G.bursts.n);
        }
        if (V.dust > 0.002) {
            u = use(G.dust); gl.bindVertexArray(G.dusts.v); gl.uniform2f(u.uProj, H / W / TAN, 1 / TAN); gl.uniform1f(u.uT, V.t); gl.uniform1f(u.uPR, DPR); gl.uniform1f(u.uScroll, V.vps); gl.uniform1f(u.uDrift, reduce ? 0 : 1);
            gl.uniform1f(u.uOp, V.dust); gl.uniform3fv(u.uCol, cur.dust); gl.drawArrays(gl.POINTS, 0, G.dusts.n);
        }
        gl.bindVertexArray(null);
    }

    function resize() {
        var w = Math.max(1, window.innerWidth), h = Math.max(1, window.innerHeight), want = window.devicePixelRatio || 1, cap = parseFloat(canvas.dataset.dpr);
        if (cap) want = Math.min(want, cap); else if (ambient) want = Math.min(want, 2);
        DPR = Math.min(want, Math.sqrt(MAX_PIXELS / (w * h)));    // every real pixel of the screen, up to 4K
        W = Math.round(w * DPR); H = Math.round(h * DPR);
        if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
        if (CAM_SET === null) CAM_K = Math.max(0.92, 0.595 / (w / h));
        dirty = true;
    }
    window.addEventListener('resize', function () { resize(); moved(); start(); });

    /* ── The loop, and what gives when a device can't keep up ─────────── */
    var STEPS = [1, 0.85, 0.72, 0.6, 0.5], Q = { move: 0, rest: 0, ema: 16, n: 0, last: 0, moving: false };
    function tune(now) {
        var moving = now - movedAt < 180 || drag.on && now - movedAt < 400 || explode !== exTo;
        if (moving !== Q.moving) { Q.moving = moving; Q.n = 0; Q.ema = moving ? 16 : 24; }
        if (Q.last && now - Q.last < 400 && V.fade > 0) { Q.ema += (now - Q.last - Q.ema) * 0.12; Q.n++; }
        Q.last = now;
        if (moving && Q.n > 8 && Q.ema > 23 && Q.move < STEPS.length - 1) { Q.move++; Q.n = 0; Q.ema = 16; }
        // at rest the picture keeps every pixel down to about 20 frames a second; the gas moves slowly enough for that
        if (!moving && Q.n > 40 && Q.ema > 52 && Q.rest < 2) { Q.rest++; Q.n = 0; Q.ema = 24; }
        return STEPS[moving ? Math.max(Q.move, Q.rest) : Q.rest];
    }
    var visible = !document.hidden, raf = null, live = false, t0 = performance.now(), lastFrame = 0, lastDraw = 0;
    function markLive() { if (!live) { live = true; root.classList.add('space-live'); } }
    function frame() {
        raf = null;
        if (!visible || dead || !G || root.classList.contains('way-in')) return;
        raf = requestAnimationFrame(frame);
        var now = performance.now();
        if (now - lastDraw < 11) return;                          // 60 frames a second is plenty, also on a 120 Hz screen
        lastDraw = now;
        var t = (now - t0) / 1000, dt = Math.min(Math.max(t - lastFrame, 0), 0.1); lastFrame = t;
        stepExplode(now); lerpTheme(1 - Math.pow(0.9, dt * 60)); place(t); draw(tune(now)); markLive();
        if (explode >= 1 && root.classList.contains('light')) { cancelAnimationFrame(raf); raf = null; Q.last = 0; }        // boring mode: nothing to draw
    }
    function renderStill() { lerpTheme(1); lastT = 0; place(0); draw(1); markLive(); dirty = false; }
    function start() { if (dead || !G) return; if (reduce) { if (dirty) renderStill(); return; } if (!raf) raf = requestAnimationFrame(frame); }

    canvas.addEventListener('webglcontextlost', function (e) { e.preventDefault(); G = null; });
    canvas.addEventListener('webglcontextrestored', function () { try { build(); dirty = true; start(); } catch (e) { fallBack(e.message); } });
    document.addEventListener('visibilitychange', function () { visible = !document.hidden; Q.last = 0; start(); });
    new MutationObserver(function () { dirty = true; start(); }).observe(root, { attributes: true, attributeFilter: ['class'] });
    if (reduce) window.addEventListener('scroll', start, { passive: true });

    try { build(); } catch (e) { fallBack(e.message); return; }
    if (G) { var glow = document.querySelector('.space-glow'); if (glow) glow.style.display = 'none'; }
    window.__space = {
        // for the fall (way/fall.js), which goes on from exactly this picture: where the hole is in CSS pixels, how it is seen, its colours, and how far the gas has turned
        view: function () { return { x: V.cx / DPR, y: (H - V.sy) / DPR, k: V.k * DPR, el: V.el, az: V.az, roll: ROLL, T: gasT, spin: now_.spin, glow: now_.glow, disc: now_.disc, tint: now_.tint, hot: cur.hot, mid: cur.mid, cool: cur.cool }; },
        sync: function (T) { gasT = T; },
        form: 'blackhole', rotationY: function () { return V.az || 0; }, explode: function () { return explode; },
        pose: function (el, az) { elTo = null; drag.el = clamp(el, -HALF, HALF); if (az !== undefined) drag.az = az; drag.vx = drag.vy = 0; moved(); dirty = true; start(); },
        // the controls: look() reads, look({ glow: 1.4 }) sets, reset() goes back to the opening look
        look: function (o) {
            if (o) { for (var n in o) if (n === 'colour') colour = COLOURS[o[n]] ? o[n] : 'original'; else if (RANGE[n] && isFinite(o[n])) want[n] = clamp(+o[n], RANGE[n][0], RANGE[n][1]); moved(); dirty = true; start(); }
            var r = { colour: colour, angle: elTo === null ? drag.el : elTo }; for (var m in want) r[m] = want[m]; return r;
        },
        ranges: RANGE,
        reset: function () { colour = 'original'; for (var n in LOOK0) want[n] = LOOK0[n]; elTo = EL0; drag.vx = drag.vy = 0; moved(); dirty = true; start(); },
        // room(l, t, r, b): CSS pixels taken up at each side, so the hole moves into what is left; room() gives it all back
        room: function (l, t, r, b) {
            var w = window.innerWidth, h = window.innerHeight, on = arguments.length > 0, fw = w - (l || 0) - (r || 0), fh = h - (t || 0) - (b || 0), d = Math.tan(Math.asin(SHADOW / (Math.hypot(1, 7.6) * CAM_K))) * h / 2 / TAN * 3.75;
            frameTo.x = on ? ((l || 0) - (r || 0)) / 2 : 0; frameTo.y = on ? ((b || 0) - (t || 0)) / 2 : 0; frameTo.k = on ? Math.min(1, 0.94 * fw / d, 0.94 * fh / d) : 1;
            moved(); dirty = true; start();
        },
        elevation: function () { return V.el; }, cam: function (k) { CAM_SET = k; CAM_K = k; dirty = true; },
        quality: function () { var s = STEPS[Q.moving ? Math.max(Q.move, Q.rest) : Q.rest]; return { width: Math.round(W * s), height: Math.round(H * s), scale: s, moving: Q.moving, ms: Q.ema }; }
    };
    resize(); readScroll(); movedAt = -1e9; start();
})();
