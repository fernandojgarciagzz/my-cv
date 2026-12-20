/* Space layer — a ray-traced, spinning (Kerr) black hole, its accretion disc and a
 * lensed sky, on a fixed canvas behind the whole page. Three.js r128 is loaded in
 * <head>.
 *
 * Every pixel is a light ray traced backwards from the camera through the curved
 * space of a spinning hole. The rays follow exact Kerr null geodesics, integrated
 * with RK4 in Kerr–Schild Cartesian coordinates from the Hamiltonian
 *     H = ½ (ηᵘᵛ pᵤpᵥ − f (l·p)²),   f = 2Mr³/(r⁴ + a²z²)
 * (units: Schwarzschild radius Rs = 2M = 1). That gives, by themselves, the far
 * side of the disc arching over the shadow, the lower arc, the thin photon ring,
 * the lensed stars, and the D-shaped shadow pushed sideways by frame dragging.
 *
 * The disc is a thin sheet with a soft layer of gas above and below; it orbits on Kerr circular orbits from the prograde ISCO out.
 * Each crossing is shaded with the exact redshift for a circular-orbit emitter seen
 * from far away, g = 1 / (uᵗ (1 − Ω λ)), λ the ray's conserved angular momentum:
 * one number holds Doppler shift, beaming and gravitational redshift. Colour is
 * black-body at T(r)·g (T ∝ r^-3/4 with the inner-edge factor), intensity ∝ gᵏ.
 * The texture is domain-warped turbulence, filaments and many fine concentric
 * strands; inner gas orbits faster, and two cross-fading time phases keep the
 * shear from winding into noise, so it flows forever and looks the same an hour on.
 *
 * Pipeline: HDR sky cube (rendered once) → trace (HDR, adaptive resolution) →
 * three-level bloom → composite (ACES filmic tone map, dust, output). Half-float
 * targets where the GPU can render to them, otherwise an encoded 8-bit HDR path.
 * Slow GPUs drop resolution and climb back; if the shader can't compile, or a
 * device stays far too slow at the lowest resolution, the previous particle
 * version (galaxy-particles.js) takes over, so the page never loses its hero.
 *
 * Unchanged contract with the page (index.html, music.html, playground.html,
 * extras.js, tests): canvas#space; html.space-live / html.no-webgl; theme classes
 * .light / .claude-mode retint it; events space:explode → space:exploded and
 * space:implode; data-ambient / data-count / data-dpr on the canvas; dragging in
 * .hero-pin turns the view with inertia, the cursor tilts it; scroll pulls the
 * camera back and the hole drifts up and fades by ~1.9 viewports while the stars
 * and dust stay for the whole page; prefers-reduced-motion renders static
 * frames; window.__space keeps its methods. */
(function () {
    'use strict';

    var root = document.documentElement;
    var canvas = document.getElementById('space');
    if (!canvas) return;
    var ambient = canvas.hasAttribute('data-ambient');
    if (!window.THREE) { root.classList.add('no-webgl'); return; }
    var THREE = window.THREE;
    var LEGACY_SRC = 'assets/js/galaxy-particles.js?v=1';

    var renderer;
    try {
        renderer = new THREE.WebGLRenderer({ canvas: canvas, alpha: true, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance' });
    } catch (e) {
        root.classList.add('no-webgl');
        return;
    }

    var dead = false;
    function fallBack(reason) {                          // hand the canvas to the particle version
        if (dead) return;
        dead = true;
        try { if (window.console) console.info('[space] particle fallback: ' + reason); } catch (e) {}
        try { renderer.setRenderTarget(null); renderer.clear(); renderer.dispose(); } catch (e) {}
        var s = document.createElement('script');
        s.src = canvas.getAttribute('data-legacy-src') || LEGACY_SRC;
        document.head.appendChild(s);
    }

    var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    var isMobile = window.matchMedia('(max-width: 768px)').matches || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '');
    var DPR = Math.min(window.devicePixelRatio || 1, parseFloat(canvas.dataset.dpr) || 2);
    var lowBudget = !!canvas.dataset.count && parseInt(canvas.dataset.count, 10) < 30000;   // a page sharing the GPU asked for less
    renderer.setPixelRatio(DPR);
    renderer.setClearColor(0x000000, 0);
    renderer.autoClear = false;
    var gl = renderer.getContext();
    var isGL2 = renderer.capabilities.isWebGL2;

    /* ── Quality ─────────────────────────────────────────────────────── */
    var STEPS = isMobile ? 130 : 220;                // RK4 geodesic steps per ray (max; most rays stop far earlier)
    var STEP_K = isMobile ? 0.11 : 0.075;            // step length as a fraction of r
    var OCT = isMobile ? 3 : 5;                      // noise octaves in the disc
    var PRESETS = { auto: null, low: 0.45, high: 1.0, ultra: 1.4 };
    var Q = { mode: 'auto', cur: isMobile ? 0.55 : 0.85, min: 0.34, max: isMobile ? 0.75 : 1.0 };   // trace resolution, in CSS px × min(DPR, 1.5)
    if (lowBudget || ambient) { Q.max = Math.min(Q.max, 0.6); Q.cur = Math.min(Q.cur, 0.5); }
    var SKY_SIZE = isMobile ? 1024 : 2048;

    /* ── Scene units: Rs = 1, M = 0.5 ───────────────────────────────── */
    var SPIN = 0.94;                                 // a/M, as in the Kerr render that set the bar
    var DISC_OUT = 14.0;
    var THICK = 0.04;                               // disc half-thickness as a fraction of radius
    var D0 = 17.0, EL0 = 0.10, AZ0 = -0.6, ROLL = -0.10;   // opening view: just above the disc plane, a little rolled
    var FOV = 50, TAN_HALF = Math.tan(FOV / 2 * Math.PI / 180);
    var TIME_SCALE = 2.2;                            // seconds → Rs/c: the inner disc turns every few seconds

    function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
    function iscoRs(chi) {                           // prograde ISCO (Bardeen–Press–Teukolsky), in Rs
        chi = Math.min(Math.abs(chi), 0.998);
        var z1 = 1 + Math.cbrt(1 - chi * chi) * (Math.cbrt(1 + chi) + Math.cbrt(1 - chi));
        var z2 = Math.sqrt(3 * chi * chi + z1 * z1);
        return 0.5 * (3 + z2 - Math.sqrt((3 - z1) * (3 + z1 + 2 * z2)));
    }

    /* ── Render targets: half-float HDR if the GPU can render to it ──── */
    var HALF = false;
    if (isGL2 && (gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'))) HALF = true;
    function rt(w, h, half) {
        return new THREE.WebGLRenderTarget(w, h, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, format: THREE.RGBAFormat,
            type: half ? THREE.HalfFloatType : THREE.UnsignedByteType, depthBuffer: false, stencilBuffer: false });
    }
    if (HALF) {                                      // make sure the FBO is really complete before trusting it
        var probe = rt(4, 4, true);
        renderer.setRenderTarget(probe);
        if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) HALF = false;
        renderer.setRenderTarget(null); probe.dispose();
    }

    /* ── GLSL ────────────────────────────────────────────────────────── */
    // ENC: 8-bit targets store HDR as c / (1 + c); half-float targets store it as is.
    var GLSL_COMMON = `
float hash11(float p) { p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
float hash13(vec3 p3) { p3 = fract(p3 * 0.1031); p3 += dot(p3, p3.zyx + 31.32); return fract((p3.x + p3.y) * p3.z); }
float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float noise1(float x) { float i = floor(x); float f = fract(x); float u = f * f * (3.0 - 2.0 * f); return mix(hash11(i), hash11(i + 1.0), u); }
float noise3(vec3 x) {
    vec3 i = floor(x); vec3 f = fract(x); vec3 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(hash13(i), hash13(i + vec3(1.0, 0.0, 0.0)), u.x),
                   mix(hash13(i + vec3(0.0, 1.0, 0.0)), hash13(i + vec3(1.0, 1.0, 0.0)), u.x), u.y),
               mix(mix(hash13(i + vec3(0.0, 0.0, 1.0)), hash13(i + vec3(1.0, 0.0, 1.0)), u.x),
                   mix(hash13(i + vec3(0.0, 1.0, 1.0)), hash13(i + vec3(1.0, 1.0, 1.0)), u.x), u.y), u.z);
}
float fbm3(vec3 p) { float s = 0.0; float a = 0.5; for (int i = 0; i < OCT; i++) { s += a * noise3(p); p = p * 2.03 + vec3(1.7, 9.2, 3.1); a *= 0.5; } return s; }
float fbm1(float x) { float s = 0.0; float a = 0.5; for (int i = 0; i < 4; i++) { s += a * noise1(x); x = x * 2.11 + 13.7; a *= 0.5; } return s * 1.0667; }
vec3 blackbody(float t) {                       // Kelvin → roughly linear RGB (Helland fit, squared)
    t = clamp(t, 1000.0, 40000.0) / 100.0;
    float r = t <= 66.0 ? 1.0 : clamp(1.29293618 * pow(t - 60.0, -0.1332047592), 0.0, 1.0);
    float g = t <= 66.0 ? clamp(0.39008158 * log(t) - 0.63184144, 0.0, 1.0) : clamp(1.12989086 * pow(t - 60.0, -0.0755148492), 0.0, 1.0);
    float b = t >= 66.0 ? 1.0 : (t <= 19.0 ? 0.0 : clamp(0.54320679 * log(t - 10.0) - 1.19625409, 0.0, 1.0));
    vec3 c = vec3(r, g, b);
    return c * c;
}
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
vec3 encHDR(vec3 c) {
#ifdef ENC
    return c / (1.0 + c);
#else
    return c;
#endif
}
vec3 decHDR(vec3 c) {
#ifdef ENC
    return c / max(1.0 - c, 0.004);
#else
    return c;
#endif
}
`;

    // The sky: four star layers with black-body colours and a magnitude-like
    // brightness spread (a few bright stars, many faint ones), denser along the
    // galactic band; a Milky Way with a warm core, blue arms, pink emission knots
    // and dark dust lanes. Stored HDR in a mipmapped cube, so lensed stars filter
    // smoothly instead of sparkling. The resolved stars are not in the cube: the
    // tracer draws them as round points wherever lensing puts them.
    var GLSL_SKY = `
vec3 starLayer(vec3 d, float scale, float prob, float pix, float gain) {
    vec3 p = d * scale; vec3 c = floor(p); vec3 f = fract(p);
    float h = hash13(c);
    if (h > prob) return vec3(0.0);
    vec3 sp = vec3(hash13(c + 1.3), hash13(c + 5.7), hash13(c + 9.1)) * 0.5 + 0.25;
    float rad0 = 0.045; float rad = max(rad0, 1.25 * pix * scale);
    float dist = length(f - sp);
    float mag = hash13(c + 2.2);
    float b = gain * (0.12 + 3.0 * pow(mag, 14.0)) * smoothstep(rad, 0.0, dist) * (rad0 * rad0) / (rad * rad) * 10.0;
    float t = 2600.0 + 9000.0 * pow(hash13(c + 4.4), 1.6);
    return blackbody(t) * b;
}
vec3 skyColor(vec3 d, float pix) {
    vec3 gn = normalize(vec3(0.30, 0.86, -0.41));            // galactic pole
    vec3 gc = normalize(vec3(-0.80, 0.30, 0.52));            // galactic centre, in the plane
    gc = normalize(gc - gn * dot(gc, gn));
    float lat = dot(d, gn);
    float core = pow(max(dot(d, gc), 0.0), 5.0);
    float band = exp(-lat * lat / (0.020 + 0.06 * core));
    vec3 w = d + 0.25 * vec3(fbm3(d * 2.0), fbm3(d * 2.0 + 7.1), fbm3(d * 2.0 + 3.3));   // warped, so it reads as clouds, not noise
    float n = fbm3(w * 3.3);
    float n2 = fbm3(w * 9.0 + 4.0);
    float lanes = smoothstep(0.40, 0.70, fbm3(w * 6.5 + 11.0)) * exp(-lat * lat / (0.003 + 0.012 * core));
    vec3 glowCol = mix(vec3(0.50, 0.60, 0.88), vec3(1.0, 0.78, 0.55), core);
    vec3 glow = glowCol * band * (0.20 + 1.2 * n * n + 0.6 * n2 * n2) * (1.0 - 0.85 * lanes) * (0.45 + 2.6 * core);
    float knots = smoothstep(0.62, 0.80, fbm3(w * 14.0 + 2.0)) * band * (1.0 - lanes);
    glow += vec3(1.0, 0.35, 0.45) * knots * 0.6;
    float dens = 1.0 + 2.2 * band;
    vec3 s = starLayer(d, 520.0, min(0.95, 0.32 * dens), pix, 0.35)       // unresolved haze; resolved stars are drawn as points by the tracer
           + starLayer(d, 900.0, min(0.95, 0.30 * dens), pix, 0.2);
    return glow * 0.045 + s;
}
`;

    // The tracer. One ray per pixel, backwards from the camera, in Kerr–Schild
    // coordinates (spin axis = KS z = scene y).
    var GLSL_TRACE = `
uniform vec3 uCamPos; uniform vec3 uCamRight; uniform vec3 uCamUp; uniform vec3 uCamFwd;
uniform float uTanHalf; uniform float uAspect;
uniform float uTime; uniform float uMass; uniform float uA; uniform float uFade; uniform float uExplode;
uniform float uDiscIn; uniform float uDiscOut; uniform float uTemp; uniform float uBeam; uniform float uDensity; uniform float uBright;
uniform float uPixAng; uniform vec3 uTint; uniform float uSkyGain; uniform mat3 uSkyRot;
varying vec2 vUv;

float gA; float gM;                              // spin parameter a and mass M (scaled by the explosion)

float ksR(vec3 x) {                              // Boyer–Lindquist r from Kerr–Schild x
    float a2 = gA * gA; float b = dot(x, x) - a2;
    return sqrt(max(0.5 * (b + sqrt(b * b + 4.0 * a2 * x.z * x.z)), 1e-6));
}
// Hamilton's equations: dx/dλ = ∂H/∂p, dp/dλ = −∂H/∂x (analytic gradients)
void deriv(vec3 x, vec3 p, out vec3 dx, out vec3 dp) {
    float a = gA; float a2 = a * a;
    float r = ksR(x); float r2 = r * r;
    float D = r2 + a2;
    float Q = r2 * r2 + a2 * x.z * x.z;
    float f = 2.0 * gM * r2 * r / Q;
    vec3 l = vec3((r * x.x + a * x.y) / D, (r * x.y - a * x.x) / D, x.z / r);
    float P = dot(l, p) - 1.0;
    dx = p - f * P * l;
    vec3 gr = r * vec3(r2 * x.x, r2 * x.y, D * x.z) / Q;
    vec3 gf = gr * (6.0 * gM * r2 / Q - 8.0 * gM * r2 * r2 * r2 / (Q * Q)) - vec3(0.0, 0.0, 4.0 * gM * r2 * r * a2 * x.z / (Q * Q));
    vec3 glp = gr * ((x.x * p.x + x.y * p.y) / D - 2.0 * r * (l.x * p.x + l.y * p.y) / D - x.z * p.z / r2)
             + vec3((r * p.x - a * p.y) / D, (a * p.x + r * p.y) / D, p.z / r);
    dp = P * (0.5 * P * gf + f * glp);
}

// Emission (rgb, per unit opacity) and opacity (per slab thickness) of the disc gas at x.
vec4 discSample(vec3 x, vec3 dir, float lam, float trav, float rmin) {
    float grow = 1.0 + uExplode * uExplode * 5.0;                    // the explosion flings the disc outward
    float rr = ksR(x);
    float r = rr / grow;
    float rin = uDiscIn; float rout = uDiscOut;
    float rh = gM + sqrt(max(gM * gM - gA * gA, 0.0));
    if (r < rh * 1.05 || r > rout) return vec4(0.0);
    float phi = atan(x.y, x.x);
    float s = gA < 0.0 ? -1.0 : 1.0;                                // the disc turns with the hole
    float aa = abs(gA); float sM = sqrt(max(gM, 1e-4));
    float re = max(rr, rin);                                        // inside the ISCO the gas plunges: keep the edge's orbit numbers
    float r15 = re * sqrt(re);
    float Om = s * sM / (r15 + aa * sM);
    float ut = (r15 + aa * sM) / (pow(re, 0.75) * sqrt(max(r15 - 3.0 * gM * sqrt(re) + 2.0 * aa * sM, 0.04 * r15)));
    float g = clamp(1.0 / max(ut * (1.0 - Om * lam), 0.05), 0.05, 3.5);   // Doppler + beaming + gravitational redshift in one

    // Differential rotation with two cross-fading phases.
    const float PER = 34.0;
    float ph1 = fract(uTime / PER); float ph2 = fract(uTime / PER + 0.5);
    float w1 = 1.0 - abs(2.0 * ph1 - 1.0);
    float a1 = phi - Om * ph1 * PER; float a2 = phi - Om * ph2 * PER;
    float lr = log(r);
    vec3 q1 = vec3(cos(a1), sin(a1), lr * 1.5); vec3 q2 = vec3(cos(a2), sin(a2), lr * 1.5) + vec3(5.2, 1.3, 7.7);
    // domain-warped turbulence: clumps that stretch into arcs
    float wrp1 = fbm3(q1 * 2.0 + 13.0); float wrp2 = fbm3(q2 * 2.0 + 13.0);
    float big = mix(fbm3(q2 * vec3(1.8, 1.8, 1.6) + wrp2 * 2.6), fbm3(q1 * vec3(1.8, 1.8, 1.6) + wrp1 * 2.6), w1);
    float fil = mix(fbm3(vec3(q2.xy * 6.0, lr * 34.0) + wrp2 * 2.0 + 9.0), fbm3(vec3(q1.xy * 6.0, lr * 34.0) + wrp1 * 2.0 + 3.0), w1);

    // fine concentric strands, faded to their average where a pixel covers several
    float fp = uPixAng * trav / ((abs(dir.z) + 0.03) * r);
    fp *= 1.0 + 3.0 * clamp(3.0 / max(rmin, 0.1) - 0.6, 0.0, 3.0);       // rays bent close to the hole squeeze many strands into one pixel
    float aA = clamp(1.0 - (fp * 150.0 - 0.6) / 1.4, 0.0, 1.0);
    float aB = clamp(1.0 - (fp * 62.0 - 0.6) / 1.4, 0.0, 1.0);
    float aC = clamp(1.0 - (fp * 23.0 - 0.6) / 1.4, 0.0, 1.0);
    // the finest strands are short streaks along the orbit, not perfect rings
    // radially kinked by the turbulence, so strands wander, merge and break
    float st1 = fbm3(vec3(q1.xy * 9.0, lr * 150.0 + (wrp1 - 0.5) * 9.0 + big * 4.0) + wrp1 * 2.0);
    float st2 = fbm3(vec3(q2.xy * 9.0, lr * 150.0 + (wrp2 - 0.5) * 9.0 + big * 4.0) + wrp2 * 2.0 + 4.0);
    float sA = mix(0.5, mix(st2, st1, w1) * 1.15, aA);
    float sB = mix(0.5, fbm1(lr * 62.0 + 7.0 + fil * 3.0 + (big - 0.5) * 5.0), aB);
    float sC = mix(0.5, fbm1(lr * 23.0 + 3.0 + big * 1.5), aC);
    float band = smoothstep(0.36, 0.72, sA * 0.5 + sB * 0.32 + sC * 0.18);
    // break the strands into patches along the orbit
    float brk = smoothstep(0.32, 0.68, mix(fbm3(vec3(q2.xy * 3.5, lr * 16.0) + wrp2 * 2.4 + 21.0), fbm3(vec3(q1.xy * 3.5, lr * 16.0) + wrp1 * 2.4 + 17.0), w1));
    band *= 0.4 + 0.85 * brk;
    float gas = (0.55 + 1.3 * big * big) * (0.65 + 0.7 * fil);

    float inner = smoothstep(rh * 1.1, rin * 1.08, r);              // gas thins as it plunges past the ISCO
    float outer = 1.0 - smoothstep(rout * 0.42, rout, r);
    gas *= inner * outer;

    float xx = rin / max(r, rin * 1.3611);                          // T(r) peaks at 49/36 r_in, flat inside
    float fr = xx * xx * xx * (1.0 - sqrt(xx)) / 0.05666;
    float tempK = uTemp * pow(max(fr, 1e-4), 0.25);
    vec3 col = blackbody(tempK * g);
    col /= max(luma(col), 1e-3);
    col = mix(vec3(1.0), col, 0.72);                                 // film-like: hot gas reads cream and copper, not neon orange
    float I = uBright * pow(fr, 0.66) * pow(g, uBeam) * (0.05 + 1.9 * band * band) * (0.55 + 0.9 * big);

    float kappa = gas * (0.5 + 0.5 * band) * uDensity * (1.0 - uExplode) * (1.0 - uExplode);   // opacity per slab thickness
    return vec4(col * I * uTint * (1.0 + 1.5 * uExplode), max(kappa, 0.0));
}

// Resolved stars as true points. Stars sit on a grid on the faces of a cube around
// the sky; each pixel looks at the stars in the nearby cells and measures how many pixels away
// its image lies, using the screen-space derivatives of the (lensed) sky direction.
// So a star stays a round dot of fixed size wherever lensing moves it, instead of
// being smeared into an arc (an artistic choice: real lensing would stretch it).
float erfa(float x) {                           // erf, Winitzki's approximation (|error| < 2e-4)
    float x2 = x * x;
    return sign(x) * sqrt(1.0 - exp(-x2 * (1.2732395 + 0.147 * x2) / (1.0 + 0.147 * x2)));
}
// Share of a gaussian star image (sigma STAR_PX) that falls inside this pixel: the
// pixel's area integral, not a point sample, so a star keeps the same total light
// and a steady centre as it slides between pixels instead of twinkling and hopping.
float pixCover(vec2 sp) {
    float k = 0.70710678 / STAR_PX;
    float gx = 0.5 * (erfa((sp.x + 0.5) * k) - erfa((sp.x - 0.5) * k));
    float gy = 0.5 * (erfa((sp.y + 0.5) * k) - erfa((sp.y - 0.5) * k));
    return gx * gy;
}
vec3 starDot(vec3 d, vec3 ax, vec3 by, float scale, float prob, float gain) {
    vec3 ad = abs(d); vec2 uv; float face;
    if (ad.x >= ad.y && ad.x >= ad.z) { uv = d.yz / ad.x; face = d.x > 0.0 ? 0.0 : 1.0; }
    else if (ad.y >= ad.z) { uv = d.xz / ad.y; face = d.y > 0.0 ? 2.0 : 3.0; }
    else { uv = d.xy / ad.z; face = d.z > 0.0 ? 4.0 : 5.0; }
    float aa = dot(ax, ax); float ab = dot(ax, by); float bb = dot(by, by);
    float det = aa * bb - ab * ab;
    if (det < 1e-24) return vec3(0.0);
    vec2 base = floor(uv * scale);
    vec3 sum = vec3(0.0);
    // look in this cell and its eight neighbours, so a star near a cell edge is never cut off
    for (int j = -1; j <= 1; j++) {
        for (int i = -1; i <= 1; i++) {
            vec2 cell = base + vec2(float(i), float(j)); vec3 key = vec3(cell, face * 131.0);
            vec2 suv = (cell + 0.2 + 0.6 * vec2(hash13(key + 1.3), hash13(key + 5.7))) / scale;
            float k2 = 1.0 + dot(suv, suv);
            if (hash13(key) > prob / (k2 * sqrt(k2))) continue;          // even density over the sky
            vec3 sd;
            if (face < 0.5) sd = vec3(1.0, suv); else if (face < 1.5) sd = vec3(-1.0, suv);
            else if (face < 2.5) sd = vec3(suv.x, 1.0, suv.y); else if (face < 3.5) sd = vec3(suv.x, -1.0, suv.y);
            else if (face < 4.5) sd = vec3(suv, 1.0); else sd = vec3(suv, -1.0);
            vec3 del = normalize(sd) - d;
            vec2 rh = vec2(dot(ax, del), dot(by, del));
            vec2 sp = vec2(bb * rh.x - ab * rh.y, aa * rh.y - ab * rh.x) / det;   // offset to the star's image, in pixels
            if (dot(sp, sp) > 16.0) continue;
            float mag = hash13(key + 2.2);
            float b = gain * (0.6 + 12.0 * pow(mag, 12.0)) * pixCover(sp);
            sum += blackbody(2600.0 + 9000.0 * pow(hash13(key + 4.4), 1.6)) * b;
        }
    }
    return sum;
}
vec3 starsAt(vec3 d, vec3 ax, vec3 by) {
    return starDot(d, ax, by, 26.0, 0.45, 0.9) + starDot(d, ax, by, 60.0, 0.36, 0.55) + starDot(d, ax, by, 130.0, 0.30, 0.35);
}

vec3 toKS(vec3 v) { return vec3(v.x, v.z, v.y); }
vec3 fromKS(vec3 v) { return vec3(v.x, v.z, v.y); }

void main() {
    vec2 uv = vUv * 2.0 - 1.0;
    vec3 dS = normalize(uCamFwd + uv.x * uTanHalf * uAspect * uCamRight + uv.y * uTanHalf * uCamUp);
    vec3 sS = uSkyRot * dS;
    vec3 skyStraight = (SKYC(sS) + starsAt(sS, dFdx(sS), dFdy(sS))) * uSkyGain;
    vec3 hdr = skyStraight;
    float cover = 0.0;
    if (uFade > 0.001) {
        gM = 0.5 * uMass; gA = uA * uMass;
        float rh = gM + sqrt(max(gM * gM - gA * gA, 0.0));
        // inside the prograde photon orbit there is no way back out: call the ray captured there
        float rCap = 0.995 * 2.0 * gM * (1.0 + cos(2.0 / 3.0 * acos(-clamp(abs(gA) / max(gM, 1e-4), 0.0, 1.0))));
        vec3 x = toKS(uCamPos); vec3 n = toKS(dS);
        // scale the starting momentum so the ray is null where the camera sits
        float r0 = ksR(x); float D0 = r0 * r0 + gA * gA;
        float f0 = 2.0 * gM * r0 * r0 * r0 / (r0 * r0 * r0 * r0 + gA * gA * x.z * x.z);
        vec3 l0 = vec3((r0 * x.x + gA * x.y) / D0, (r0 * x.y - gA * x.x) / D0, x.z / r0);
        float c = dot(l0, n); float den = 1.0 - f0 * c * c;
        float k = (-f0 * c + sqrt(max(f0 * f0 * c * c + den * (1.0 + f0), 0.0))) / den;
        vec3 p = n * k;
        float lam = -(x.x * p.y - x.y * p.x);                       // conserved angular momentum of the real photon
        vec3 col = vec3(0.0); float acc = 0.0;
        float rEsc = 1500.0;                                         // follow rays far out: stopping early left stars at the screen edges up to a few pixels off
        float captured = 0.0; float escaped = 0.0; float rmin = 1e5; float trav = 0.0;
        vec3 dirOut = n;
        for (int i = 0; i < STEPS; i++) {
            float r = ksR(x);
            vec3 k1x; vec3 k1p; vec3 k2x; vec3 k2p; vec3 k3x; vec3 k3p; vec3 k4x; vec3 k4p;
            deriv(x, p, k1x, k1p);
            float hs = clamp(STEP_K * r, 0.012, 400.0) * (1.0 + 5.0 * smoothstep(30.0, 150.0, r));   // far from the hole, long steps: bending there is tiny but not zero
            if (abs(x.z) < 2.0 * THICK * max(r, 1.0) && r < uDiscOut * 1.1) hs = min(hs, 0.1 + 0.03 * r);   // shorter steps while skimming the disc, so its soft layer is sampled finely
            float h = hs / max(length(k1x), 1e-3);                      // step in space, not in λ: coordinate speed blows up near the horizon
            deriv(x + 0.5 * h * k1x, p + 0.5 * h * k1p, k2x, k2p);
            deriv(x + 0.5 * h * k2x, p + 0.5 * h * k2p, k3x, k3p);
            deriv(x + h * k3x, p + h * k3p, k4x, k4p);
            vec3 dxs = (k1x + 2.0 * k2x + 2.0 * k3x + k4x) / 6.0;
            vec3 xn = x + h * dxs;
            p += h * (k1p + 2.0 * k2p + 2.0 * k3p + k4p) / 6.0;
            float sl = length(dxs) * h;
            // The disc: a thin sheet where the ray crosses it, plus a soft layer of gas
            // THICK·r above and below, seen where a ray skims past without crossing. That
            // gives the disc its thickness at the edges and over the top arc.
            float hz = THICK * max(r, 1.0);
            if (x.z * xn.z < 0.0) {
                float t = x.z / (x.z - xn.z);
                vec3 dn = normalize(dxs);
                vec4 sm = discSample(mix(x, xn, t), dn, lam, trav + sl * t, min(rmin, ksR(xn)));
                float al = 1.0 - exp(-sm.a / (abs(dn.z) + 0.07));
                col += (1.0 - acc) * al * sm.rgb;
                acc += (1.0 - acc) * al;
            } else if (min(abs(x.z), abs(xn.z)) < hz && abs(dxs.z) < 0.15 * length(dxs)) {   // only rays running nearly flat along the disc
                float t = abs(x.z) < abs(xn.z) ? 0.0 : 1.0;
                float zc = min(abs(x.z), abs(xn.z));
                vec3 dn = normalize(dxs);
                vec4 sm = discSample(mix(x, xn, t), dn, lam, trav + sl * t, min(rmin, ksR(xn)));
                float skim = 1.0 - smoothstep(0.05, 0.15, abs(dn.z));
                float al = 1.0 - exp(-sm.a * 0.45 * skim * sl / (2.0 * hz) * exp(-2.5 * (zc / hz) * (zc / hz)));
                col += (1.0 - acc) * al * sm.rgb;
                acc += (1.0 - acc) * al;
            }
            x = xn; trav += sl; dirOut = dxs;
            float rn = ksR(x);
            rmin = min(rmin, rn);
            if (rn < rCap) { captured = 1.0; break; }
            if (acc > 0.985) break;
            if (rn > rEsc && dot(x, dxs) > 0.0) { escaped = 1.0; break; }
        }
        if (escaped < 0.5 && acc <= 0.985) captured = 1.0;           // never got out: still circling, call it lost
        vec3 dOut = normalize(dirOut);
        vec3 sO = uSkyRot * fromKS(dOut);
        // haze from the cube is dimmed where lensing stretches it most (J < 1 means magnified);
        // resolved stars stay points; where lensing crowds them (J > 1) they fade
        float J = length(dFdx(sO)) * length(dFdy(sO)) / (uPixAng * uPixAng);
        vec3 sk = (SKYC(sO) * mix(0.25, 1.0, smoothstep(0.05, 0.9, J)) + starsAt(sO, dFdx(sO), dFdy(sO)) / max(J * J, 1.0)) * uSkyGain;   // where lensing crowds many stars into a pixel (J > 1), fade them rather than sparkle
        sk *= mix(0.35, 1.0, smoothstep(rCap, 2.6 * rh + 0.01, rmin));
        vec3 traced = col + (1.0 - acc) * (1.0 - captured) * sk;
        hdr = mix(skyStraight, traced, uFade);
        cover = uFade * (acc + (1.0 - acc) * captured);
    }
    gl_FragColor = vec4(encHDR(hdr), cover);
}
`;

    var GLSL_QUAD_VS = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';

    // Bloom: soft-knee bright pass at half size, then blurred at 1/2, 1/4 and 1/8.
    var GLSL_BRIGHT = `
uniform sampler2D uSrc; uniform vec2 uTexel; varying vec2 vUv;
vec3 tap(vec2 o) { vec3 c = decHDR(texture2D(uSrc, vUv + o * uTexel).rgb); float l = luma(c); return c * smoothstep(0.7, 2.2, l); }
void main() {
    vec3 s = tap(vec2(0.0)) * 0.25 + (tap(vec2(-1.0, -1.0)) + tap(vec2(1.0, -1.0)) + tap(vec2(-1.0, 1.0)) + tap(vec2(1.0, 1.0))) * 0.1875;
    gl_FragColor = vec4(encHDR(s), 1.0);
}
`;
    var GLSL_BLUR = `
uniform sampler2D uSrc; uniform vec2 uDir; varying vec2 vUv;
vec3 t(vec2 o) { return decHDR(texture2D(uSrc, vUv + o).rgb); }
void main() {
    vec3 s = t(vec2(0.0)) * 0.2270270;
    s += (t(uDir * 1.3846154) + t(-uDir * 1.3846154)) * 0.3162162;
    s += (t(uDir * 3.2307692) + t(-uDir * 3.2307692)) * 0.0702703;
    gl_FragColor = vec4(encHDR(s), 1.0);
}
`;
    // Composite: trace + bloom, filmic tone map, near-field dust, output.
    var GLSL_COMPOSITE = `
uniform sampler2D uMain; uniform sampler2D uB1; uniform sampler2D uB2; uniform sampler2D uB3; uniform float uBloomK; uniform float uAspect;
uniform float uExposure; uniform float uLight; uniform vec3 uInk;
uniform float uTime; uniform float uScroll; uniform float uDustOp; uniform vec3 uDustCol; uniform float uDrift;
varying vec2 vUv;
float dust(vec2 uv, float scale, float par, float seed) {
    vec2 p = vec2(uv.x * uAspect, uv.y - uScroll * par) * scale;
    p += vec2(sin(uTime * 0.05 + seed), cos(uTime * 0.04 + seed * 1.7)) * 0.35 * uDrift;
    vec2 c = floor(p); vec2 f = fract(p);
    float h = hash12(c + seed);
    if (h < 0.62) return 0.0;
    vec2 pos = vec2(hash12(c + seed + 3.1), hash12(c + seed + 7.7)) * 0.7 + 0.15;
    float rad = 0.035 + 0.09 * hash12(c + seed + 5.5);
    return smoothstep(rad, 0.0, length(f - pos));
}
vec3 aces(vec3 x) { return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
void main() {
    vec4 m = texture2D(uMain, vUv);
    vec3 b = (decHDR(texture2D(uB1, vUv).rgb) * 0.35 + decHDR(texture2D(uB2, vUv).rgb) * 0.6 + decHDR(texture2D(uB3, vUv).rgb) * 0.9) * uBloomK;
    vec3 hdr = decHDR(m.rgb) + b;
    vec3 ldr = pow(aces(hdr * uExposure), vec3(1.0 / 2.2));
    float d = 0.0;
    if (uDustOp > 0.001) d = (dust(vUv, 5.0, 0.6, 1.0) + dust(vUv, 9.0, 0.42, 17.0) * 0.7 + dust(vUv, 16.0, 0.22, 41.0) * 0.45) * uDustOp;
    vec3 c = ldr + uDustCol * d;
    float a = max(m.a, max(max(c.r, max(c.g, c.b)), d));
    float l = luma(ldr);
    vec4 ink = vec4(uInk * l * 0.85, l * 0.85);
    gl_FragColor = mix(vec4(min(c, vec3(a)), a), ink, uLight);
}
`;

    /* ── Compile check: fall back to particles rather than show nothing ─ */
    function defines() {
        return (HALF ? '' : '#define ENC 1\n') + '#define STEPS ' + STEPS + '\n#define OCT ' + OCT + '\n#define STEP_K ' + STEP_K.toFixed(3) +
            '\n#define THICK ' + THICK.toFixed(3) + '\n#define STAR_PX ' + (isMobile ? '0.75' : '0.62') + '\n#define SKYC(d) decHDR(textureCube(uSky, d).rgb)\nuniform samplerCube uSky;\n';
    }
    function precheck() {
        if (!isGL2 && !gl.getExtension('OES_standard_derivatives')) return false;
        // compile it the way three.js will: GLSL ES 3.00 on WebGL2, where derivatives are built in
        var src = (isGL2 ? '#version 300 es\n#define varying in\n#define texture2D texture\n#define textureCube texture\nout highp vec4 pc_fragColor;\n#define gl_FragColor pc_fragColor\n' : '#extension GL_OES_standard_derivatives : enable\n') + 'precision highp float;\n' + defines() + GLSL_COMMON + GLSL_TRACE;
        var sh = gl.createShader(gl.FRAGMENT_SHADER);
        gl.shaderSource(sh, src); gl.compileShader(sh);
        var ok = gl.getShaderParameter(sh, gl.COMPILE_STATUS) || gl.isContextLost();
        gl.deleteShader(sh);
        var hp = gl.getShaderPrecisionFormat && gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT);
        if (hp && hp.precision === 0) ok = false;                 // no highp in fragment shaders: geodesics and hashes would break
        return ok;
    }
    if (!precheck()) { fallBack('shader'); return; }

    /* ── Passes ──────────────────────────────────────────────────────── */
    var quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    var quadGeo = new THREE.PlaneGeometry(2, 2);
    var PRE = 'precision highp float;\n' + (HALF ? '' : '#define ENC 1\n') + '#define OCT ' + OCT + '\n';
    function pass(fs, uniforms) {
        var mat = new THREE.ShaderMaterial({ uniforms: uniforms, vertexShader: GLSL_QUAD_VS, fragmentShader: fs, depthTest: false, depthWrite: false, blending: THREE.NoBlending });
        var sc = new THREE.Scene(); var mesh = new THREE.Mesh(quadGeo, mat); mesh.frustumCulled = false; sc.add(mesh);
        return { mat: mat, scene: sc, u: uniforms };
    }

    // Sky cube, rendered once
    var skyRT = new THREE.WebGLCubeRenderTarget(SKY_SIZE, { format: THREE.RGBAFormat, type: HALF ? THREE.HalfFloatType : THREE.UnsignedByteType,
        generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter });
    (function renderSky() {
        var sc = new THREE.Scene();
        var mat = new THREE.ShaderMaterial({
            side: THREE.BackSide, depthTest: false, depthWrite: false,
            vertexShader: 'varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
            fragmentShader: (HALF ? '' : '#define ENC 1\n') + '#define OCT 5\n' + GLSL_COMMON + GLSL_SKY +
                'varying vec3 vDir; void main() { gl_FragColor = vec4(encHDR(skyColor(normalize(vDir), ' + (1.6 / SKY_SIZE).toFixed(6) + ')), 1.0); }'
        });
        sc.add(new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), mat));
        var cc = new THREE.CubeCamera(0.05, 10, skyRT);
        cc.update(renderer, sc);
        mat.dispose();
    })();

    var traceU = {
        uSky: { value: skyRT.texture }, uSkyRot: { value: new THREE.Matrix3() }, uSkyGain: { value: 1 },
        uCamPos: { value: new THREE.Vector3() }, uCamRight: { value: new THREE.Vector3() }, uCamUp: { value: new THREE.Vector3() }, uCamFwd: { value: new THREE.Vector3() },
        uTanHalf: { value: TAN_HALF }, uAspect: { value: 1 },
        uTime: { value: 0 }, uMass: { value: 1 }, uA: { value: -0.5 * SPIN }, uFade: { value: 1 }, uExplode: { value: 0 },
        uDiscIn: { value: iscoRs(SPIN) }, uDiscOut: { value: DISC_OUT }, uTemp: { value: 7000 }, uBeam: { value: 2.0 }, uDensity: { value: 6.0 }, uBright: { value: 3.0 },
        uPixAng: { value: 0.002 }, uTint: { value: new THREE.Vector3(1, 1, 1) }
    };
    var trace = pass('precision highp float;\n' + defines() + GLSL_COMMON + GLSL_TRACE, traceU);
    trace.mat.extensions = { derivatives: true };          // three.js adds the WebGL1 #extension line itself
    var bright = pass(PRE + GLSL_COMMON + GLSL_BRIGHT, { uSrc: { value: null }, uTexel: { value: new THREE.Vector2() } });
    var blur = pass(PRE + GLSL_COMMON + GLSL_BLUR, { uSrc: { value: null }, uDir: { value: new THREE.Vector2() } });
    var comp = pass(PRE + GLSL_COMMON + GLSL_COMPOSITE, {
        uMain: { value: null }, uB1: { value: null }, uB2: { value: null }, uB3: { value: null }, uBloomK: { value: 0.9 }, uAspect: { value: 1 },
        uExposure: { value: 1.0 }, uLight: { value: 0 }, uInk: { value: new THREE.Vector3(0.16, 0.26, 0.36) },
        uTime: { value: 0 }, uScroll: { value: 0 }, uDustOp: { value: 0 }, uDustCol: { value: new THREE.Vector3(0.62, 0.72, 0.84) }, uDrift: { value: reduce ? 0 : 1 }
    });
    var mainRT = rt(4, 4, HALF);
    var b1A = rt(4, 4, HALF), b1B = rt(4, 4, HALF), b2A = rt(4, 4, HALF), b2B = rt(4, 4, HALF), b3A = rt(4, 4, HALF), b3B = rt(4, 4, HALF);

    var glowEl = document.querySelector('.space-glow');
    if (glowEl) glowEl.style.display = 'none';            // nothing may glow inside the shadow

    /* ── Theme ───────────────────────────────────────────────────────── */
    var THEMES = {
        dark:        { tint: [1.00, 1.00, 1.00], temp: 7000, sky: 1.00, dust: '#9FB8D6', dOp: 0.55, light: 0, ink: '#2A425C' },
        darkClaude:  { tint: [1.14, 0.86, 0.64], temp: 5700, sky: 0.85, dust: '#E8B48F', dOp: 0.55, light: 0, ink: '#9E4A2A' },
        light:       { tint: [1.00, 1.00, 1.00], temp: 7000, sky: 0.00, dust: '#3B5775', dOp: 0.20, light: 1, ink: '#2A425C' },
        lightClaude: { tint: [1.00, 1.00, 1.00], temp: 5700, sky: 0.00, dust: '#B85C3A', dOp: 0.20, light: 1, ink: '#9E4A2A' }
    };
    function themeKey() {
        var l = root.classList.contains('light'), c = root.classList.contains('claude-mode');
        return l ? (c ? 'lightClaude' : 'light') : (c ? 'darkClaude' : 'dark');
    }
    function mk() { return { tint: new THREE.Vector3(1, 1, 1), temp: 7000, sky: 1, dust: new THREE.Color(), dOp: 0.5, light: 0, ink: new THREE.Color() }; }
    var cur = mk(), tgt = mk(), tempK = 1;
    function setTarget() {
        var t = THEMES[themeKey()];
        tgt.tint.set(t.tint[0], t.tint[1], t.tint[2]); tgt.temp = t.temp; tgt.sky = t.sky; tgt.dust.set(t.dust); tgt.dOp = t.dOp; tgt.light = t.light; tgt.ink.set(t.ink);
    }
    function lerpTheme(k) {
        cur.tint.lerp(tgt.tint, k); cur.temp += (tgt.temp - cur.temp) * k; cur.sky += (tgt.sky - cur.sky) * k;
        cur.dust.lerp(tgt.dust, k); cur.dOp += (tgt.dOp - cur.dOp) * k; cur.light += (tgt.light - cur.light) * k; cur.ink.lerp(tgt.ink, k);
        traceU.uTint.value.copy(cur.tint); traceU.uTemp.value = cur.temp * tempK;
        comp.u.uLight.value = cur.light; comp.u.uInk.value.set(cur.ink.r, cur.ink.g, cur.ink.b);
        comp.u.uDustCol.value.set(cur.dust.r, cur.dust.g, cur.dust.b);
    }
    setTarget(); lerpTheme(1);

    /* ── Boring mode: explode on the way out, implode on the way back ─── */
    var explode = root.classList.contains('light') ? 1 : 0;
    var exFrom = explode, exTo = explode, exT0 = 0, EX_DUR = 1100;
    function startExplode(to) {
        if (dead) return;
        if (reduce) { explode = exFrom = exTo = to; if (to === 1) window.dispatchEvent(new CustomEvent('space:exploded')); dirty = true; start(); return; }
        exFrom = explode; exTo = to; exT0 = performance.now(); start();
    }
    function stepExplode(now) {
        if (explode === exTo) return;
        var k = Math.min(1, (now - exT0) / EX_DUR);
        var e = exTo === 1 ? k * k * k : 1 - Math.pow(1 - k, 3);
        explode = exFrom + (exTo - exFrom) * e;
        if (k >= 1) { explode = exTo; if (exTo === 1) window.dispatchEvent(new CustomEvent('space:exploded')); }
    }
    window.addEventListener('space:explode', function () { startExplode(1); });
    window.addEventListener('space:implode', function () { startExplode(0); });

    /* ── Scroll, pointer, drag ──────────────────────────────────────── */
    var scrollP = 0, dirty = true;
    var drag = { on: false, x: 0, y: 0, vx: 0, vy: 0, rx: 0, ry: 0 };
    var mx = 0, my = 0, tiltX = 0, tiltY = 0;
    var SCROLL = { yaw: -0.9, tilt: 0.0 };
    var CAM_K = 1, CAM_SET = null;
    if (!reduce && window.matchMedia('(hover: hover)').matches) {
        window.addEventListener('mousemove', function (e) {
            mx = (e.clientX / window.innerWidth - 0.5) * 2;
            my = (e.clientY / window.innerHeight - 0.5) * 2;
        }, { passive: true });
        document.addEventListener('mouseleave', function () { mx = 0; my = 0; });
        window.addEventListener('blur', function () { mx = 0; my = 0; });
    }

    function readScroll() {
        var p = ambient ? 0.5 + window.scrollY / (window.innerHeight * 1.8) : window.scrollY / (window.innerHeight * 1.4);
        if (reduce) p = ambient ? 0.5 : (window.scrollY > window.innerHeight * 0.6 ? 1.6 : 0);
        if (ambient) p = Math.min(p, 1.4);
        p = Math.min(12, Math.max(0, p));
        if (p !== scrollP) { scrollP = p; dirty = true; }
    }
    window.addEventListener('scroll', readScroll, { passive: true });

    var pin = document.querySelector('.hero-pin');
    if (pin && !reduce) {
        pin.classList.add('grab');
        pin.addEventListener('pointerdown', function (e) {
            if (dead || (e.button !== undefined && e.button !== 0)) return;
            drag.on = true; drag.x = e.clientX; drag.y = e.clientY; drag.vx = 0; drag.vy = 0;
            pin.classList.add('grabbing');
            try { pin.setPointerCapture(e.pointerId); } catch (err) {}
            e.preventDefault();
        });
        pin.addEventListener('pointermove', function (e) {
            if (!drag.on) return;
            var dx = e.clientX - drag.x, dy = e.clientY - drag.y;
            drag.x = e.clientX; drag.y = e.clientY;
            drag.vy = dx * 0.006; drag.vx = dy * 0.0035;
            drag.ry += drag.vy; drag.rx = clamp(drag.rx + drag.vx, -0.75, 0.75);
        });
        function endDrag() { drag.on = false; pin.classList.remove('grabbing'); }
        pin.addEventListener('pointerup', endDrag);
        pin.addEventListener('pointercancel', endDrag);
    }

    var V = THREE.Vector3;
    var camPos = new V(), fwd = new V(), right = new V(), up = new V(), tmp = new V(), WORLD_UP = new V(0, 1, 0);
    var az = AZ0, skyM4 = new THREE.Matrix4(), skyM4b = new THREE.Matrix4();
    function place(t) {
        var p = scrollP;
        var pe = p < 1 ? p * p * (3 - 2 * p) : p;
        var zoom = Math.min(pe, 1.6);
        var after = Math.max(0, p - 1.6);
        var hoverK = drag.on ? 0 : Math.max(0, 1 - after);
        tiltX += (-my * (my > 0 ? 0.06 : 0.2) * hoverK - tiltX) * 0.045;      // mouse up = look more from above; mouse down only dips a little
        tiltY += (mx * 0.32 * hoverK - tiltY) * 0.045;
        if (!drag.on) { drag.ry += drag.vy; drag.rx = clamp(drag.rx + drag.vx, -0.75, 0.75); drag.vy *= 0.94; drag.vx *= 0.9; }

        // Orbit camera around the hole. Dragging right turns the disc the same way it used to.
        az = AZ0 - drag.ry - tiltY + zoom * SCROLL.yaw;
        var el = clamp(EL0 + drag.rx + tiltX + zoom * (0.16 + SCROLL.tilt), -0.55, 1.2);
        var dist = D0 * CAM_K * (1 + zoom * 0.85);
        camPos.set(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)).multiplyScalar(dist);
        tmp.set(0, -(zoom + after * 0.9) * 1.15 * 1.9, 0);                    // look lower as the page scrolls: the hole drifts up and out
        fwd.copy(tmp).sub(camPos).normalize();
        right.crossVectors(fwd, WORLD_UP).normalize();
        up.crossVectors(right, fwd);
        var cr = Math.cos(ROLL), sr = Math.sin(ROLL);
        tmp.copy(right).multiplyScalar(cr).addScaledVector(up, sr);
        up.multiplyScalar(cr).addScaledVector(right, -sr); right.copy(tmp);

        var fade = p < 0.85 ? 1 : Math.max(0, 1 - (p - 0.85) / 1.05);
        if (ambient) fade *= 0.85 - 0.35 * clamp((p - 0.5) / 0.5, 0, 1);
        if (explode >= 1) fade = 0;

        traceU.uCamPos.value.copy(camPos); traceU.uCamFwd.value.copy(fwd); traceU.uCamRight.value.copy(right); traceU.uCamUp.value.copy(up);
        traceU.uFade.value = fade;
        traceU.uMass.value = Math.max(0.0, 1 - explode);
        traceU.uExplode.value = explode;
        traceU.uTime.value = 40 + t * TIME_SCALE;
        traceU.uSkyGain.value = cur.sky * (1 - explode) * (ambient ? 0.85 : 1);

        // stars drift down a little as you scroll, and turn very slowly
        var vps = window.scrollY / window.innerHeight;
        skyM4.makeRotationX(vps * 0.035); skyM4b.makeRotationY(t * 0.002); skyM4.multiply(skyM4b);
        traceU.uSkyRot.value.setFromMatrix4(skyM4);
        var dustIn = clamp((p - 0.75) / 0.6, 0, 1);
        comp.u.uDustOp.value = cur.dOp * (1 - explode) * dustIn;
        comp.u.uScroll.value = vps;
        comp.u.uTime.value = t;
        comp.u.uBloomK.value = 0.9 * fade;
        return fade;
    }

    var W = 1, H = 1;
    function sizeTargets() {
        var base = Math.min(DPR, 1.5) * Q.cur;
        var tw = Math.max(64, Math.round(W * base)), th = Math.max(64, Math.round(H * base));
        mainRT.setSize(tw, th);
        var w1 = Math.max(16, tw >> 1), h1 = Math.max(16, th >> 1), w2 = Math.max(8, tw >> 2), h2 = Math.max(8, th >> 2), w3 = Math.max(4, tw >> 3), h3 = Math.max(4, th >> 3);
        b1A.setSize(w1, h1); b1B.setSize(w1, h1); b2A.setSize(w2, h2); b2B.setSize(w2, h2); b3A.setSize(w3, h3); b3B.setSize(w3, h3);
        bright.u.uTexel.value.set(1 / tw, 1 / th);
        traceU.uPixAng.value = 2 * TAN_HALF / th;
    }
    function resize() {
        if (dead) return;
        W = window.innerWidth; H = window.innerHeight;
        renderer.setSize(W, H, false);
        var aspect = W / H;
        traceU.uAspect.value = aspect; comp.u.uAspect.value = aspect;
        // wide screens get the close view; tall ones back off until the shadow spans ~58% of the width
        if (CAM_SET === null) CAM_K = Math.max(1, 0.62 / aspect);
        sizeTargets();
        dirty = true;
    }
    window.addEventListener('resize', resize);
    resize();
    readScroll();

    /* ── Render ──────────────────────────────────────────────────────── */
    function blurInto(src, tmpRT, dst) {                 // separable 9-tap gaussian: src → tmp (horizontal) → dst (vertical)
        blur.u.uSrc.value = src.texture; blur.u.uDir.value.set(1 / dst.width, 0);
        renderer.setRenderTarget(tmpRT); renderer.render(blur.scene, quadCam);
        blur.u.uSrc.value = tmpRT.texture; blur.u.uDir.value.set(0, 1 / dst.height);
        renderer.setRenderTarget(dst); renderer.render(blur.scene, quadCam);
    }
    function draw(fade) {
        renderer.setRenderTarget(mainRT);
        renderer.render(trace.scene, quadCam);
        var useBloom = fade > 0.01;
        if (useBloom) {
            bright.u.uSrc.value = mainRT.texture;
            renderer.setRenderTarget(b1A); renderer.render(bright.scene, quadCam);
            blurInto(b1A, b1B, b1A);
            blurInto(b1A, b2B, b2A);
            blurInto(b2A, b3B, b3A);
        }
        comp.u.uMain.value = mainRT.texture;
        comp.u.uB1.value = b1A.texture; comp.u.uB2.value = b2A.texture; comp.u.uB3.value = b3A.texture;
        if (!useBloom) comp.u.uBloomK.value = 0;
        renderer.setRenderTarget(null);
        renderer.render(comp.scene, quadCam);
    }

    var visible = !document.hidden, raf = null, live = false;
    var clock = new THREE.Clock();
    function markLive() { if (!live) { live = true; root.classList.add('space-live'); } }

    // Adaptive resolution (quality "auto"); fixed presets skip it
    var perf = { last: 0, ema: 16, n: 0, slow: 0 };
    function adapt(now, fade) {
        if (perf.last) {
            var dt = Math.min(200, now - perf.last);
            perf.ema += (dt - perf.ema) * 0.08; perf.n++;
        }
        perf.last = now;
        if (Q.mode !== 'auto' || perf.n < 40 || fade < 0.05) return;
        perf.n = 0;
        if (perf.ema > 21 && Q.cur > Q.min) { Q.cur = Math.max(Q.min, Q.cur * 0.85); sizeTargets(); }
        else if (perf.ema < 14.5 && Q.cur < Q.max) { Q.cur = Math.min(Q.max, Q.cur * 1.07); sizeTargets(); }
        if (Q.cur <= Q.min + 1e-3 && perf.ema > 45) { if (++perf.slow >= 3) fallBack('too slow'); } else perf.slow = 0;
    }

    function frame(now) {
        raf = null;
        if (!visible || dead) return;
        var t = clock.getElapsedTime();
        stepExplode(performance.now());
        lerpTheme(0.06);
        var fade = place(t);
        draw(fade);
        markLive();
        adapt(now || performance.now(), fade);
        if (explode >= 1 && root.classList.contains('light')) { renderer.setRenderTarget(null); renderer.clear(); perf.last = 0; return; }   // boring mode: nothing to draw, stop the loop
        raf = requestAnimationFrame(frame);
    }
    function renderStatic() {
        if (dead) return;
        lerpTheme(1);
        draw(place(0));
        markLive();
        dirty = false;
    }
    function start() { if (dead) return; if (reduce) { if (dirty) renderStatic(); return; } if (!raf) raf = requestAnimationFrame(frame); }

    document.addEventListener('visibilitychange', function () { visible = !document.hidden; perf.last = 0; start(); });
    new MutationObserver(function () { setTarget(); dirty = true; start(); }).observe(root, { attributes: true, attributeFilter: ['class'] });
    canvas.addEventListener('webglcontextlost', function (e) { e.preventDefault(); }, false);
    canvas.addEventListener('webglcontextrestored', function () { fallBack('context restored'); }, false);
    if (reduce) {
        window.addEventListener('scroll', function () { if (dirty) renderStatic(); }, { passive: true });
        window.addEventListener('resize', function () { renderStatic(); });
    }
    function setSpin(chi) {                                  // a/M from 0 to 0.998; the sign keeps the current spin direction
        chi = clamp(Math.abs(chi), 0, 0.998);
        var sgn = traceU.uA.value < 0 ? -1 : 1;
        traceU.uA.value = sgn * 0.5 * chi;
        traceU.uDiscIn.value = iscoRs(chi);
    }
    window.__space = {
        rotationY: function () { return az; }, explode: function () { return explode; }, form: 'blackhole-kerr',
        pose: function (rx, ry) { drag.rx = rx; drag.ry = ry; drag.vx = 0; drag.vy = 0; dirty = true; start(); },
        scroll: function (yaw, tilt) { SCROLL.yaw = yaw; SCROLL.tilt = tilt; },
        cam: function (k) { CAM_SET = k; CAM_K = k; dirty = true; },
        quality: function () { return { mode: Q.mode, scale: Q.cur, steps: STEPS, hdr: HALF, frameMs: Math.round(perf.ema * 10) / 10 }; },
        setQuality: function (mode) {
            if (!(mode in PRESETS)) return;
            Q.mode = mode;
            if (PRESETS[mode]) Q.cur = PRESETS[mode]; else Q.cur = Math.min(Q.cur, Q.max);
            sizeTargets(); dirty = true; start();
        },
        // tuning hook: uSpin (a/M), uSpinDir (±1), uTemp, uBeam, uDensity, uExposure, uDiscOut, uBright
        set: function (k, v) {
            if (k === 'uTemp') tempK = v / 7000;
            else if (k === 'uSpin') setSpin(v);
            else if (k === 'uSpinDir') traceU.uA.value = Math.abs(traceU.uA.value) * (v < 0 ? -1 : 1);
            else if (k === 'uExposure') comp.u.uExposure.value = v;
            else if (traceU[k]) traceU[k].value = v;
            dirty = true; start();
        }
    };
    start();
})();
