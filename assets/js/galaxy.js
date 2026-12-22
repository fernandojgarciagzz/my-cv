/* Space layer — a black hole (or a spiral galaxy: see FORM), a star field and a
 * near-field dust layer on a fixed canvas behind the whole page. Three.js r128
 * is loaded in <head>.
 *
 * FORM = 'blackhole': real gravitational lensing in the vertex shader. Every
 * particle is re-projected with the point-mass lens equation
 *   theta = (beta + sqrt(beta^2 + 4 thetaE^2)) / 2,  thetaE^2 = 2 Rs Dls / (Dl Ds)
 * so the far side of the accretion disc bends over and under the shadow by
 * itself, light captured inside the shadow disappears, and a second pass draws
 * the secondary image (the arc under the hole). Doppler beaming brightens the
 * side of the disc coming toward you. The flow is 3D: matter spirals inward
 * through the disc (xz), a tail is flung out along one side, and two polar jets
 * stream out along the axis (xy). The disc and the tail are steady flows: their
 * shapes hold while the matter moves through them, so the view looks the same
 * a second or an hour after the page opens. Same particles, shader family and theme as
 * the galaxy; the galaxy generator is still here behind FORM.
 *
 * Scroll drives the camera: the galaxy opens the page, pulls back through the
 * hero, settles small above the intro and then drifts up and out. The star
 * field and the dust layer stay for the whole page (the dust rides with the
 * camera and streams past as you scroll), so you are always still in space.
 *
 * Interaction: the whole galaxy tilts and turns toward the cursor (a 3D
 * hover, no particle effects), and you can drag anywhere in the hero to spin
 * and tilt it with inertia. Touch devices scroll normally; horizontal drags
 * rotate.
 *
 * Theme classes on <html> retint everything and blend smoothly:
 *   (default)     dark space, additive warm-core / slate-arm galaxy
 *   .light        slate ink on paper, normal blending
 *   .claude-mode  amber galaxy, warm stars and dust (the vinyl easter egg)
 *
 * prefers-reduced-motion: no rotation, twinkle, drag or cursor response; a
 * static frame in two states (hero / settled). No WebGL → html.no-webgl and
 * the CSS/SVG fallback shows instead. */
(function () {
    'use strict';

    var root = document.documentElement;
    var canvas = document.getElementById('space');
    if (!canvas) return;
    var ambient = canvas.hasAttribute('data-ambient');           // a background for another page: pulled back, stays, drifts a little with scroll
    if (!window.THREE) { root.classList.add('no-webgl'); return; }
    var THREE = window.THREE;

    var renderer;
    try {
        renderer = new THREE.WebGLRenderer({ canvas: canvas, alpha: true, antialias: false, powerPreference: 'high-performance' });
    } catch (e) {
        root.classList.add('no-webgl');
        return;
    }

    var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    var isMobile = window.matchMedia('(max-width: 768px)').matches;
    var DPR = Math.min(window.devicePixelRatio || 1, parseFloat(canvas.dataset.dpr) || 3);   // full screen sharpness (3x phones too); a page sharing the GPU can ask for less
    renderer.setPixelRatio(DPR);
    renderer.setClearColor(0x000000, 0);

    var scene = new THREE.Scene();
    var FOV = 50;
    var camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 300);
    scene.add(camera);

    function sgn() { return Math.random() < 0.5 ? -1 : 1; }
    function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
    var SOFT_DISC = 'float d = distance(gl_PointCoord, vec2(0.5)); if (d > 0.5) discard; float a = 1.0 - d * 2.0;';

    /* ── Particle positions: black hole or galaxy ─────────────────────── */
    var FORM = 'blackhole';
    var smallScreen = isMobile || window.innerWidth * window.innerHeight < 600000;   // a phone on its side is wider than 768px but still a small screen: same grain budget as a phone
    var BASE_COUNT = isMobile ? 18000 : (smallScreen ? 40000 : 60000);                                  // the count the look was tuned at
    var COUNT = isMobile ? 36000 : (smallScreen ? 60000 : 90000);                                       // twice as dense on phones, half again on desktop: finer grain, same light
    if (canvas.dataset.count) COUNT = Math.max(2000, parseInt(canvas.dataset.count, 10) || COUNT);
    var DENS_K = Math.min(1, Math.pow(BASE_COUNT / COUNT, 0.8));                // each grain a little dimmer when there are more of them   // a page that needs the frames back can ask for fewer                                       // phones draw the disc twice (second image): keep it light
    var RADIUS = 4.6, BRANCHES = 3, SPIN = 1.15, RANDOM = 0.32, RPOW = 2.6;
    var RS = 0.5, LENS_K = 1.0, SHADOW = 1.3, DISC_IN = 1.33, PLUNGE = 1.15;                    // the disc hugs the shadow; the last stretch plunges in                    // Schwarzschild radius, shadow (= far-disc Einstein radius), inner disc edge, plunge floor
    // The disc is a steady flow. A cycle variable c runs from 1 (born at the rim) down to 0 (the inner edge),
    // then through the plunge to -DISC_CP. Radius r = (al + be c)^(1 / (1 - DISC_S)), so particles spread evenly in c
    // pile up toward the inner edge (density ~ r^-DISC_S). Every particle starts somewhere on its cycle, so the
    // first frame already looks the way the disc looks an hour later.
    var DISC_S = 1.5, DISC_CP = 0.075, DISC_FLOW = 0.01;                        // density slope, plunge share of a cycle, cycles per second
    var DISC_AL = Math.pow(DISC_IN, 1 - DISC_S), DISC_BE = Math.pow(RADIUS, 1 - DISC_S) - DISC_AL;
    function discR(c) { return c >= 0 ? Math.pow(DISC_AL + DISC_BE * c, 1 / (1 - DISC_S)) : DISC_IN + (PLUNGE - DISC_IN) * (-c / DISC_CP); }
    // The stream: a tail of matter flung out along one side on a fixed spiral, angle = STREAM_A - STREAM_K (STREAM_OUT - r)
    // (the shader's angle convention: x = sin(angle) r, z = cos(angle) r). Each particle drifts outward along it for
    // one short life at the disc's own angular speed, fades, and starts again where it was born; births lean
    // toward the disc because the inner particles travel farthest in one life.
    var STREAM_IN = DISC_IN, STREAM_OUT = 7.6, STREAM_K = Math.PI * 2.2 / (STREAM_OUT - DISC_IN), STREAM_A = -Math.PI * 0.35, STREAM_BIRTH = 0.42;
    var gPos = new Float32Array(COUNT * 3), gRnd = new Float32Array(COUNT * 3), gScl = new Float32Array(COUNT), gKind = new Float32Array(COUNT);
    if (FORM === 'blackhole') {
        var nDisc = Math.floor(COUNT * 0.72), nStream = Math.floor(COUNT * 0.07), nCorona = Math.floor(COUNT * 0.10), nJet = COUNT - nDisc - nStream - nCorona;
        for (var i = 0; i < nDisc; i++) {                                         // kind 0: the disc
            var i3 = i * 3;
            var r = discR(-DISC_CP + ((i + Math.random()) / nDisc) * (1 + DISC_CP));        // one per stratum: no radial clumps
            var a = Math.random() * Math.PI * 2;
            gPos[i3] = Math.cos(a) * r; gPos[i3 + 1] = 0; gPos[i3 + 2] = Math.sin(a) * r;
            var t = clamp((r - DISC_IN) / (RADIUS - DISC_IN), 0, 1);
            gRnd[i3]     = sgn() * Math.pow(Math.random(), 2.2) * (0.02 + 0.08 * t);
            gRnd[i3 + 1] = sgn() * Math.pow(Math.random(), 1.6) * (0.012 + 0.09 * t);
            gRnd[i3 + 2] = sgn() * Math.pow(Math.random(), 2.2) * (0.02 + 0.08 * t);
            gScl[i] = Math.random() < 0.012 ? 1.5 + Math.random() * 0.9 : 0.45 + Math.random() * 0.9;
            gKind[i] = 0;
        }
        for (var k = 0; k < nStream; k++) {                                       // kind 1: a tail flung out along one side
            var j = nDisc + k, j3 = j * 3;
            var q = Math.pow(Math.random(), STREAM_BIRTH);                        // where on the tail this particle is born (1 = at the disc)
            var sr = STREAM_OUT - (STREAM_OUT - STREAM_IN) * q, sa = STREAM_A - STREAM_K * (STREAM_OUT - sr), sy = 1.6 * (1 - q) * (1 - q);
            var spread = 0.05 + 0.5 * (1 - q);
            gPos[j3] = Math.sin(sa) * sr; gPos[j3 + 1] = sy; gPos[j3 + 2] = Math.cos(sa) * sr;
            gRnd[j3] = sgn() * Math.pow(Math.random(), 1.5) * spread; gRnd[j3 + 1] = sgn() * Math.pow(Math.random(), 1.5) * spread * 0.6; gRnd[j3 + 2] = sgn() * Math.pow(Math.random(), 1.5) * spread;
            gScl[j] = 0.35 + Math.random() * 0.7;
            gKind[j] = 1;
        }
        for (var m = 0; m < nJet; m++) {                                          // kind 2: polar jets
            var n = nDisc + nStream + m, n3 = n * 3;
            var h = 0.4 + Math.pow(Math.random(), 0.7) * 5.6, dirn = m % 2 === 0 ? 1 : -1, ja = Math.random() * Math.PI * 2;
            gPos[n3] = Math.cos(ja) * 0.01; gPos[n3 + 1] = dirn * h; gPos[n3 + 2] = Math.sin(ja) * 0.01;
            gRnd[n3] = (Math.random() - 0.5) * 0.5; gRnd[n3 + 1] = (Math.random() - 0.5) * 0.3; gRnd[n3 + 2] = (Math.random() - 0.5) * 0.5;
            gScl[n] = 0.35 + Math.random() * 0.8;
            gKind[n] = 2;
        }
        for (var c = 0; c < nCorona; c++) {                                       // kind 3: corona on inclined orbits around the hole
            var ci = nDisc + nStream + nJet + c, c3 = ci * 3;
            var nx = Math.random() * 2 - 1, ny = Math.random() * 2 - 1, nz = Math.random() * 2 - 1;
            var nl = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1; nx /= nl; ny /= nl; nz /= nl;
            var cr = 1.7 + Math.pow(Math.random(), 1.6) * 2.2;
            // a random point on the circle of radius cr in the plane perpendicular to the orbit normal
            var ax = Math.abs(nx) < 0.9 ? 1 : 0, ay = ax ? 0 : 1;
            var ux = ay * nz - 0 * ny, uy = 0 * nx - ax * nz, uz = ax * ny - ay * nx;         // (ax,ay,0) x n
            var ul = Math.sqrt(ux * ux + uy * uy + uz * uz) || 1; ux /= ul; uy /= ul; uz /= ul;
            var vx = ny * uz - nz * uy, vy = nz * ux - nx * uz, vz = nx * uy - ny * ux;      // n x u
            var ca = Math.random() * Math.PI * 2;
            gPos[c3] = (Math.cos(ca) * ux + Math.sin(ca) * vx) * cr;
            gPos[c3 + 1] = (Math.cos(ca) * uy + Math.sin(ca) * vy) * cr;
            gPos[c3 + 2] = (Math.cos(ca) * uz + Math.sin(ca) * vz) * cr;
            gRnd[c3] = nx; gRnd[c3 + 1] = ny; gRnd[c3 + 2] = nz;                            // the orbit normal rides in aRandom
            gScl[ci] = 0.3 + Math.random() * 0.6;
            gKind[ci] = 3;
        }
    } else {
        for (var g = 0; g < COUNT; g++) {
            var g3 = g * 3;
            var core = g < COUNT * 0.18;
            var gr = core ? Math.pow(Math.random(), 1.5) * 0.9 : Math.random() * RADIUS;
            var branch = ((g % BRANCHES) / BRANCHES) * Math.PI * 2;
            var ga = branch + gr * SPIN;
            gPos[g3] = Math.cos(ga) * gr; gPos[g3 + 1] = 0; gPos[g3 + 2] = Math.sin(ga) * gr;
            var rs = core ? 0.55 : RANDOM * gr + 0.05;
            var vy = core ? 0.95 : 0.75 - 0.35 * (gr / RADIUS);
            gRnd[g3]     = sgn() * Math.pow(Math.random(), RPOW) * rs;
            gRnd[g3 + 1] = sgn() * Math.pow(Math.random(), RPOW) * rs * vy;
            gRnd[g3 + 2] = sgn() * Math.pow(Math.random(), RPOW) * rs;
            gScl[g] = Math.random() < 0.025 ? 2.2 + Math.random() * 2.2 : 0.45 + Math.random() * 1.1;
            gKind[g] = 0;
        }
    }
    var gGeo = new THREE.BufferGeometry();
    gGeo.setAttribute('position', new THREE.BufferAttribute(gPos, 3));
    gGeo.setAttribute('aRandom', new THREE.BufferAttribute(gRnd, 3));
    gGeo.setAttribute('aScale', new THREE.BufferAttribute(gScl, 1));
    gGeo.setAttribute('aKind', new THREE.BufferAttribute(gKind, 1));

    var BH = FORM === 'blackhole';
    function makeGalaxyMaterial(secondary) {
        return new THREE.ShaderMaterial({
            transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
            uniforms: {
                uTime: { value: 0 }, uSize: { value: isMobile ? 19 : 22 }, uPixelRatio: { value: DPR }, uDens: { value: DENS_K },
                uSpin: { value: BH ? 0.3 : 0.09 }, uSpinPow: { value: BH ? 1.85 : 1.0 },
                uOpacity: { value: 1 }, uRadius: { value: RADIUS }, uInner: { value: DISC_IN },
                uInside: { value: new THREE.Color('#FFE3C2') }, uOutside: { value: new THREE.Color('#4F78A8') },
                uExplode: { value: 0 },
                uBH: { value: new THREE.Vector3(0, 0, -8) }, uRs: { value: BH ? RS * LENS_K : 0 }, uShadow: { value: SHADOW },
                uSecondary: { value: secondary ? 1 : 0 }, uFlow: { value: BH ? DISC_FLOW : 0 }, uDoppler: { value: BH ? 0.4 : 0 }, uPlunge: { value: PLUNGE }, uUp: { value: new THREE.Vector3(0, 1, 0) }
            },
            vertexShader: [
                'uniform float uTime; uniform float uSize; uniform float uPixelRatio; uniform float uRadius; uniform float uInner; uniform float uSpin; uniform float uSpinPow; uniform float uDens;',
                'uniform vec3 uInside; uniform vec3 uOutside; uniform float uExplode;',
                'uniform vec3 uBH; uniform float uRs; uniform float uShadow; uniform float uSecondary; uniform float uFlow; uniform float uDoppler; uniform float uPlunge; uniform vec3 uUp;',
                'attribute vec3 aRandom; attribute float aScale; attribute float aKind;',
                'varying vec3 vColor; varying float vAlpha;',
                // The disc flow (see DISC_S above). Angles come from integrating the spin along the way in, never
                // from time x spin, so every particle orbits at exactly the speed of its current radius at any hour.
                'const float DS = ' + DISC_S.toFixed(3) + '; const float CP = ' + DISC_CP.toFixed(3) + ';',
                'const float SI = ' + STREAM_IN.toFixed(4) + '; const float SO = ' + STREAM_OUT.toFixed(4) + '; const float SK = ' + STREAM_K.toFixed(6) + '; const float SA = ' + STREAM_A.toFixed(6) + ';',
                'float discBase(float c) { float al = pow(uInner, 1.0 - DS); return al + (pow(uRadius, 1.0 - DS) - al) * c; }',
                'float discR(float c) { return c >= 0.0 ? pow(discBase(c), 1.0 / (1.0 - DS)) : mix(uInner, uPlunge, -c / CP); }',
                'float discC(float r) { float al = pow(uInner, 1.0 - DS); return r >= uInner ? (pow(r, 1.0 - DS) - al) / (pow(uRadius, 1.0 - DS) - al) : -CP * (uInner - r) / (uInner - uPlunge); }',
                'float discTurn(float c) {',                                                    // angle swept from the rim down to c
                '  float be = pow(uRadius, 1.0 - DS) - pow(uInner, 1.0 - DS); float m1 = 1.0 - uSpinPow / (1.0 - DS);',
                '  float k = uSpin / (uFlow * m1 * be);',
                '  if (c >= 0.0) return k * (pow(discBase(1.0), m1) - pow(discBase(c), m1));',
                '  float plunge = 1.0 - smoothstep(uPlunge, uInner, discR(c));',
                '  return k * (pow(discBase(1.0), m1) - pow(discBase(0.0), m1)) - c / uFlow * uSpin / pow(uInner, uSpinPow) + plunge * plunge * 3.0;',
                '}',
                'void main() {',
                '  vec3 p = position; float ang = atan(p.x, p.z); float r0 = length(p.xz);',
                '  vec3 q; vec3 tdir = vec3(0.0); float fade = 1.0; float tcol = 0.0; float plungeK = 0.0;',
                '  if (aKind < 0.5 && uFlow > 0.0) {',
                // disc: accretion inflow that hugs tighter as it goes; below the inner edge matter plunges into
                // the hole (tighter spiral, fading) before it is reborn, fading in, at the rim
                '    float c0 = discC(r0);',
                '    float c = mod(c0 + CP - uTime * uFlow, 1.0 + CP) - CP;',
                '    float r = discR(c);',
                '    fade *= smoothstep(1.0, 0.9, c) * smoothstep(-CP, -CP * 0.6, c);',             // reborn at the rim, gone at the floor: never pops
                '    float plunge = 1.0 - smoothstep(uPlunge, uInner, r);',
                '    ang += discTurn(c) - discTurn(c0);',
                '    float t0 = clamp((r0 - uInner) / (uRadius - uInner), 0.0, 1.0);',
                '    tcol = clamp((r - uInner) / (uRadius - uInner), 0.0, 1.0);',
                '    vec3 thick = (vec3(0.02, 0.012, 0.02) + vec3(0.08, 0.09, 0.08) * tcol) / (vec3(0.02, 0.012, 0.02) + vec3(0.08, 0.09, 0.08) * t0);',   // thin inside, thicker out, wherever it was born
                '    q = vec3(sin(ang) * r, 0.0, cos(ang) * r) + aRandom * thick * vec3(1.0, 0.3, 1.0) * (1.0 - plunge * 0.7);',   // a thin, flat disc
                '    tdir = vec3(cos(ang), 0.0, -sin(ang));',
                '    fade *= (1.0 - plunge * 0.3) * (1.0 - 0.8 * smoothstep(0.55, 1.0, tcol)); plungeK = plunge;',   // the outer rim thins out instead of ending in a hard edge
                '  } else if (aKind < 0.5) {',                                                    // the galaxy: plain rotation
                '    ang += uTime * uSpin / pow(max(r0, 0.6), uSpinPow);',
                '    q = vec3(sin(ang) * r0, 0.0, cos(ang) * r0) + aRandom;',
                '    tdir = vec3(cos(ang), 0.0, -sin(ang));',
                '    tcol = clamp((r0 - uInner) / (uRadius - uInner), 0.0, 1.0);',
                '  } else if (aKind < 1.5) {',
                // the tail keeps its shape while its matter drifts out along it: u = r^(1 + spin power) climbing
                // linearly moves each particle along the spiral at the disc's own angular speed for its radius
                '    float E = 1.0 + uSpinPow;',
                '    float life = 16.0 + 20.0 * fract(aScale * 2.71 + aRandom.y * 19.3);',
                '    float tau = fract(fract(aScale * 5.13 + aRandom.x * 37.1 + aRandom.z * 11.7) + uTime / life);',
                '    float r = pow(pow(r0, E) + E * uSpin / SK * life * tau, 1.0 / E);',
                '    float s = clamp((SO - r) / (SO - SI), 0.0, 1.0), s0 = clamp((SO - r0) / (SO - SI), 0.0, 1.0);',   // 1 at the disc, 0 at the far end
                '    float a1 = SA - SK * (SO - r);',
                '    q = vec3(sin(a1) * r, 1.6 * (1.0 - s) * (1.0 - s), cos(a1) * r) + aRandom * (0.05 + 0.5 * (1.0 - s)) / (0.05 + 0.5 * (1.0 - s0));',   // widening as it leaves
                '    float vr = uSpin / (SK * pow(r, uSpinPow)), vt = uSpin * pow(r, 1.0 - uSpinPow);',                       // outward and orbital speed
                '    tdir = normalize(vec3(cos(a1), 0.0, -sin(a1)) * vt + vec3(sin(a1), 3.2 * (1.0 - s) / (SO - SI), cos(a1)) * vr);',
                '    fade = smoothstep(0.0, 0.12, tau) * (1.0 - smoothstep(0.7, 1.0, tau)) * (1.0 - smoothstep(SO - 0.6, SO + 0.6, r));',
                '    tcol = clamp((r - uInner) / (uRadius - uInner), 0.0, 1.0);',
                '  } else if (aKind > 2.5) {',
                // corona: orbits on inclined planes around the hole (Rodrigues rotation about the orbit normal)
                '    vec3 nrm = normalize(aRandom); float cr = length(p);',
                '    float ca = uTime * 0.32 / pow(max(cr, 0.8), 1.5);',
                '    q = p * cos(ca) + cross(nrm, p) * sin(ca) + nrm * dot(nrm, p) * (1.0 - cos(ca));',
                '    fade = 0.7; tcol = 0.7;',
                '  } else {',
                '    float h0 = abs(p.y); float dn = sign(p.y);',
                '    float h = 0.4 + mod(h0 - 0.4 + uTime * 0.9 * (0.7 + aScale * 0.4), 5.6);',
                '    float rad = 0.05 + 0.15 * h;',
                '    float a2 = ang + uTime * 1.1 + h * 0.5;',
                '    q = vec3(cos(a2) * rad, dn * h, sin(a2) * rad) + aRandom * (0.2 + 0.15 * h);',
                '    fade = (1.0 - h / 6.2) * smoothstep(0.4, 1.1, h); tcol = 1.0;',   // fade in where each jet particle is reborn, instead of popping in
                '  }',
                '  float ex = uExplode * uExplode;',
                '  q += normalize(q + vec3(0.001, 0.0, 0.0)) * ex * 18.0 + aRandom * ex * 12.0;',
                '  vec3 pv = (modelViewMatrix * vec4(q, 1.0)).xyz;',
                '  float dop = 0.0;',
                '  if (aKind < 1.5) { vec3 tv = normalize((modelViewMatrix * vec4(tdir, 0.0)).xyz); dop = dot(tv, -normalize(pv)) * uDoppler; }',
                '  float bright = 1.0 + 0.4 * dop;',
                '  float Ds = length(pv); float Dl = length(uBH);',
                '  vec3 axis = uBH / Dl; vec3 dir = pv / Ds;',
                '  float cb = clamp(dot(dir, axis), -1.0, 1.0); float beta = acos(cb);',
                '  float Dls = Ds - Dl;',
                '  float DlsS = Dls * smoothstep(0.0, 0.6, Dls);',                          // soft start: lensing fades in as matter passes behind the hole, with no corner in its path
                '  float tE2 = 2.0 * uRs * DlsS / (Dl * Ds);',
                '  float root = sqrt(beta * beta + 4.0 * tE2);',
                '  float theta = uSecondary > 0.5 ? 0.5 * (beta - root) : 0.5 * (beta + root);',
                '  vec3 perp = dir - axis * cb; float pl = length(perp);',
                '  vec3 pn = pl > 1e-4 ? perp / pl : normalize(cross(axis, vec3(0.0, 1.0, 0.0)));',
                '  float shadowAng = atan(uShadow, Dl);',
                // ONE rule for every grain: the lens equation above (theta), nothing stitched on. The far side of the
                // disc arches over and under the shadow by itself, and the front of the disc joins it continuously at
                // every angle, because the same smooth map moves every grain. Images that land inside the shadow are
                // simply hidden by it (it writes depth and they sit behind it).
                '  float behind = smoothstep(-0.1, 1.0, Ds - Dl * cb);',
                '  float visible = 1.0;',
                // One lens rule for every grain. Matter behind the hole is seen at
                //   theta = sqrt(beta^2 + thetaE(g)^2),  g = Dls / Ds,
                // and its second image on the far side at thetaE^2 / theta. thetaE grows from zero at the hole's plane
                // (nothing in front is bent, and matter just behind starts out hidden by the shadow) to the shadow's
                // own edge, then a little past it for the far reaches of the disc. So the far side rises out from
                // behind the shadow as a thin arc hugging its edge, the second image makes a thinner arc under it,
                // and because the map is smooth and one-to-one there is nothing to stitch: the arc and the front of
                // the disc flow into each other from any angle. Images that fall inside the shadow are hidden by it.
                '  float g = DlsS / Ds;',
                '  float thR = shadowAng;',
                '  float tEg = thR * smoothstep(0.0, 0.16, g) * (1.0 + 2.1 * max(g - 0.16, 0.0));',
                '  float b2 = beta * beta, t2 = tEg * tEg; float thP = sqrt(sqrt(b2 * b2 + t2 * t2));',   // a smooth max of beta and thetaE: grains already outside the ring barely move, so nothing tears open beside the shadow
                '  float lensOn = smoothstep(0.0, 0.16, g);',
                '  if (uSecondary > 0.5) {',
                '    theta = -(tEg * tEg) / max(thP, 1e-6);',
                '    float r4 = tEg / max(thP, 1e-6); r4 *= r4; r4 *= r4;',          // the second image is squeezed: dimmer per grain
                '    visible = tEg > 1e-6 ? 1.0 : 0.0; fade *= r4 * lensOn;',
                '  } else {',
                '    theta = thP;',
                '    fade *= 1.0 + 0.6 * lensOn;',   // the bent far side is the top of the disc seen face-on: lift it to match the edge-on band
                '  }',
                // almost exactly behind the hole an image swings round the ring as fast as speed / offset: those few
                // grains fade a little, smoothly; none is ever moved
                '  fade *= mix(1.0, smoothstep(0.08, 0.45, beta / thR), lensOn);',   // the disc's surface carries the arc there, so these grains can step aside
                '  fade *= mix(1.0, smoothstep(thR * 0.93, thR * 1.01, abs(theta)), behind);',   // behind the hole and inside its shadow: hidden, with a soft edge that matches the front of the disc
                // matter in front of the hole: keep the void dark, but ramp the dimming in from the rim so the band
                // crossing the shadow has no step where it enters
                '  float inShadow = abs(theta) < shadowAng ? 1.0 : 0.0;',
                '  if (inShadow > 0.5 && behind < 1.0) {',
                '    float deep = smoothstep(shadowAng, shadowAng * 0.55, abs(theta));',
                '    float fF = 1.0;',
                '    if (aKind > 1.5 && aKind < 2.5) fF = mix(1.0, 0.02, deep);',
                '    if (aKind < 0.5) fF = mix(1.0, 1.0 - plungeK * 0.6, deep);',   // the front of the disc stays as bright over the shadow as beside it: no bite where it crosses
                '    fade *= mix(fF, 1.0, behind);',
                '  }',
                '  if (uSecondary > 0.5) fade *= smoothstep(0.15, 0.6, behind) * smoothstep(0.0, 0.25, Dls);',   // the second image only exists for matter behind the hole: it fades in as matter crosses
                '  if (aKind > 2.5) fade *= mix(1.0, smoothstep(0.5, 1.5, beta / thR), lensOn);',   // the corona's steep orbits swing fastest near the ring: keep it off
                '  float edgeK = 0.0;',
                '  vec3 nd = axis * cos(theta) + pn * sin(theta);',
                '  pv = nd * Ds;',
                '  gl_Position = projectionMatrix * vec4(pv, 1.0);',
                '  float sizeK = (aKind < 0.5 ? (0.88 - 0.45 * tcol) : 1.0) * (1.0 + 0.5 * edgeK);',  // hot inside, faint far out, soft at the ring
                '  float ps = 1.2 * uSize * aScale * uPixelRatio * bright * sizeK * (1.0 / max(-pv.z, 0.1));',   // a little bigger: the crisp profile carries less light at the edge
                '  float psMin = 1.8;',                                                   // device pixels: below this a soft dot aliases and shimmers
                '  float nearK = smoothstep(1.6, 4.0, Ds);',   // grains that sweep past the camera fade instead of blooming into orbs
                '  ps = min(ps, 26.0 * uPixelRatio);',
                '  gl_PointSize = max(ps, psMin);',
                '  float areaK = ps < psMin ? (ps * ps) / (psMin * psMin) : 1.0;',
                '  vec3 base = (aKind > 1.5 && aKind < 2.5) ? mix(uOutside, vec3(1.0), 0.55) : mix(uInside, uOutside, pow(tcol, 0.7));',
                '  if (aKind < 0.5) base = mix(mix(uInside, vec3(1.0, 0.97, 0.93), 0.4), base, smoothstep(0.0, 0.16, tcol));',   // white-hot at the inner edge
                '  base *= 0.9 + 0.2 * fract(aScale * 7.31 + aRandom.x * 41.7);',                                             // a little variety grain to grain
                '  vColor = mix(base, dop > 0.0 ? vec3(1.0) : uOutside, abs(dop) * 0.3);',
                '  float depthK = clamp(1.0 + (Dl - Ds) * 0.035, 0.82, 1.12);',                                                   // nearer than the hole: brighter; behind it: dimmer
                '  float kindK = (aKind > 1.5 && aKind < 2.5) ? 0.06 : (aKind > 2.5 ? 0.25 : (aKind > 0.5 ? 0.6 : 1.0));',   // faint jets, quiet corona: the disc carries the look
                '  vAlpha = nearK * visible * fade * uDens * areaK * depthK * kindK * 1.25;',
                '}'
            ].join('\n'),
            fragmentShader: [
                'uniform float uOpacity; varying vec3 vColor; varying float vAlpha;',
                'void main() {', SOFT_DISC,
                '  float d2 = d * d;',
                '  a = (exp(-d2 * 70.0) + 0.3 * exp(-d2 * 14.0)) * 1.08 * smoothstep(0.5, 0.42, d);',   // crisp core, faint halo, no hard rim
                '  gl_FragColor = vec4(vColor, a * uOpacity * vAlpha);',
                '}'
            ].join('\n')
        });
    }
    var gMat = makeGalaxyMaterial(false);
    var gMat2 = BH ? makeGalaxyMaterial(true) : null;
    var gMats = gMat2 ? [gMat, gMat2] : [gMat];
    var galaxy = new THREE.Points(gGeo, gMat);
    var gGroup = new THREE.Group();
    gGroup.add(galaxy);
    gGroup.rotation.z = FORM === 'blackhole' ? 0.16 : 0.14;                      // opening roll: the band rises gently to the right
    scene.add(gGroup);

    /* ── Secondary image (black hole only). The shadow is not an object: it is the
       light that never arrives, handled by the capture rule in every shader. ── */
    var galaxy2 = null, shadowDisc = null, ringGlow = null, arcBand = null, surfMats = [];
    if (BH) {
        galaxy2 = new THREE.Points(gGeo, gMat2);
        galaxy2.renderOrder = 1;
        gGroup.add(galaxy2);
        // The shadow itself: a flat black disc that always faces the camera. No shading, no rim, no volume,
        // only a perfect circle of absence; it writes depth so anything behind it is gone and the near
        // side of the disc still crosses in front of it.
        shadowDisc = new THREE.Mesh(new THREE.CircleGeometry(SHADOW, 96), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 1, depthWrite: false }));   // the grains hide themselves behind it, softly (see the vertex shader)
        shadowDisc.renderOrder = -1;
        scene.add(shadowDisc);
        // A soft glow hugging the shadow's edge: light scattered off the hot inner disc. It faces the camera
        // like the shadow, starts exactly at the shadow's rim (nothing glows inside it) and fades out fast.
        var GLOW_R = SHADOW * 3.2;
        ringGlow = new THREE.Mesh(new THREE.PlaneGeometry(GLOW_R * 2, GLOW_R * 2), new THREE.ShaderMaterial({
            transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
            uniforms: { uColor: { value: new THREE.Color('#FFC088') }, uOpacity: { value: 0 }, uR: { value: GLOW_R }, uShadow: { value: SHADOW } },
            vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
            fragmentShader: [
                'uniform vec3 uColor; uniform float uOpacity; uniform float uR; uniform float uShadow; varying vec2 vUv;',
                'void main() {',
                '  float r = length(vUv - 0.5) * 2.0 * uR;',
                '  float e = max(r - uShadow * 1.02, 0.0);',
                '  float line = 4.5 * exp(-(e * e) / 0.0006);',   // the photon ring: thin and bright
                '  float halo = 0.22 * exp(-e / 0.18) + 0.12 * exp(-e / 0.75);',   // a faint warm halo: no grey band where the grains thin out
                '  float m = smoothstep(uShadow * 1.0, uShadow * 1.025, r) * (1.0 - smoothstep(uR * 0.8, uR, r));',   // starts at the shadow's edge, never inside it
                '  vec3 col = (uColor * halo + mix(uColor, vec3(1.0, 0.97, 0.92), 0.7) * line) / max(halo + line, 1e-4);',
                '  gl_FragColor = vec4(col, (line + halo) * m * uOpacity);',
                '}'
            ].join('\n')
        }));
        ringGlow.renderOrder = -0.5;
        scene.add(ringGlow);
        // The lensed far side of the disc: a smooth band of light arching over the shadow, with a thinner
        // second image under it. It is drawn as one soft, streaked band rather than as grains, because grains
        // there would race round the rim (an image near the ring swings fast when the matter barely moves).
        // It faces the camera, turns with the disc and grows strongest when the disc is seen edge-on.
        arcBand = new THREE.Mesh(new THREE.PlaneGeometry(GLOW_R * 2, GLOW_R * 2), new THREE.ShaderMaterial({
            transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
            uniforms: { uColor: { value: new THREE.Color('#FFD09A') }, uOpacity: { value: 0 }, uR: { value: GLOW_R }, uShadow: { value: SHADOW },
                        uTime: { value: 0 }, uHalf: { value: 1.6 } },
            vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
            fragmentShader: [
                'uniform vec3 uColor; uniform float uOpacity; uniform float uR; uniform float uShadow; uniform float uTime; uniform float uHalf; varying vec2 vUv;',
                'float h(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }',
                'float n(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);',
                '  return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y); }',
                'void main() {',
                '  vec2 p = (vUv - 0.5) * 2.0 * uR;',
                '  float r = length(p) / uShadow;',
                '  float phi = atan(p.x, p.y);',                                       // 0 straight up (toward the disc's far side), +-pi straight down
                '  float up = abs(phi), dn = 3.14159265 - abs(phi);',
                '  float top = smoothstep(uHalf, uHalf - 0.9, up) * smoothstep(1.015, 1.045, r) * exp(-max(r - 1.06, 0.0) / 0.26) * (0.5 + 0.5 * cos(phi * 0.9));',
                '  float bot = smoothstep(uHalf * 0.85, uHalf * 0.85 - 0.8, dn) * smoothstep(1.015, 1.04, r) * exp(-max(r - 1.04, 0.0) / 0.06) * 0.6;',
                // streaks run along the arc and drift with the disc's turn, slowly enough to read as one flow
                '  float phB = phi - sign(phi) * 3.14159265;',   // the angle measured from straight down: no seam where the under-arc crosses +-pi
                '  float s = 0.55 + 0.45 * n(vec2(phi * 9.0 - uTime * 0.05, r * 26.0)) * (0.6 + 0.4 * n(vec2(phi * 23.0 - uTime * 0.08, r * 60.0)));',
                '  float sB = 0.55 + 0.45 * n(vec2(phB * 9.0 + uTime * 0.05 + 17.0, r * 26.0)) * (0.6 + 0.4 * n(vec2(phB * 23.0 + uTime * 0.08 + 5.0, r * 60.0)));',
                '  float g = top * s + bot * sB;',
                '  vec3 col = mix(vec3(1.0, 0.97, 0.92), uColor, smoothstep(1.03, 1.25, r));',  // white-hot at the rim, warm further out
                '  gl_FragColor = vec4(col, g * uOpacity);',
                '}'
            ].join('\n')
        }));
        arcBand.renderOrder = -0.4;
        scene.add(arcBand);
        // The disc's own glowing surface, under the grains: one ring of triangles in the disc plane, bent by exactly
        // the same lens rule as every grain. Seen edge-on it is a thin line inside the band; bent up over the shadow
        // it becomes the bright, smooth arc (the far side of the disc seen face-on). Because it is the same disc moved
        // by the same rule, it lines up with the grains from every angle: there is no separate arc to stitch on.
        function makeSurface(secondary) {
            var geo = new THREE.RingGeometry(DISC_IN, RADIUS, 360, 40);
            geo.rotateX(-Math.PI / 2);                                         // into the disc plane (xz)
            var m = new THREE.ShaderMaterial({
                transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
                uniforms: { uBH: { value: new THREE.Vector3(0, 0, -8) }, uShadow: { value: SHADOW }, uSecondary: { value: secondary ? 1 : 0 },
                            uTime: { value: 0 }, uOpacity: { value: 0 }, uInside: { value: new THREE.Color('#FFD09A') }, uOutside: { value: new THREE.Color('#A86E4E') },
                            uInner: { value: DISC_IN }, uRadius: { value: RADIUS }, uHole: { value: new THREE.Vector2() }, uRingPx: { value: 1 } },
                vertexShader: [
                    'uniform vec3 uBH; uniform float uShadow; uniform float uSecondary; uniform float uInner; uniform float uRadius;',
                    'varying float vT; varying float vAng; varying float vBehind; varying float vFade; varying float vDop;',
                    'void main() {',
                    '  vec3 q = position; float r = length(q.xz);',
                    '  vT = clamp((r - uInner) / (uRadius - uInner), 0.0, 1.0); vAng = atan(q.x, q.z);',
                    '  vec3 pv = (modelViewMatrix * vec4(q, 1.0)).xyz;',
                    '  vec3 tv = normalize((modelViewMatrix * vec4(cos(vAng), 0.0, -sin(vAng), 0.0)).xyz);',
                    '  float Ds = length(pv); float Dl = length(uBH);',
                    '  vDop = dot(tv, -pv / Ds) * 0.4;',
                    '  vec3 axis = uBH / Dl; vec3 dir = pv / Ds;',
                    '  float cb = clamp(dot(dir, axis), -1.0, 1.0); float beta = acos(cb);',
                    '  float Dls = Ds - Dl; float DlsS = Dls * smoothstep(0.0, 0.6, Dls);',
                    '  float g = DlsS / Ds; float thR = atan(uShadow, Dl);',
                    '  float tEg = thR * smoothstep(0.0, 0.16, g) * (1.0 + 2.1 * max(g - 0.16, 0.0));',   // the same rule as the grains
                    '  float b2 = beta * beta, t2 = tEg * tEg; float thP = sqrt(sqrt(b2 * b2 + t2 * t2)); float lensOn = smoothstep(0.0, 0.16, g);',
                    '  vec3 perp = dir - axis * cb; float pl = length(perp);',
                    '  vec3 pn = pl > 1e-5 ? perp / pl : normalize(cross(axis, vec3(0.0, 1.0, 0.0)));',
                    '  float theta; vFade = 1.0;',
                    '  if (uSecondary > 0.5) { theta = -(tEg * tEg) / max(thP, 1e-6); float r4 = tEg / max(thP, 1e-6); r4 *= r4; vFade = r4 * r4 * lensOn; }',
                    '  else { theta = thP; vFade = 1.0 + 0.6 * lensOn; }',
                    '  vBehind = smoothstep(-0.1, 1.0, Ds - Dl * cb);',
                    '  vFade *= mix(1.0, smoothstep(thR * 0.93, thR * 1.01, abs(theta)), vBehind);',
                    '  pv = (axis * cos(theta) + pn * sin(theta)) * Ds;',
                    '  gl_Position = projectionMatrix * vec4(pv, 1.0);',
                    '}'
                ].join('\n'),
                fragmentShader: [
                    'uniform float uTime; uniform float uOpacity; uniform vec3 uInside; uniform vec3 uOutside; uniform vec2 uHole; uniform float uRingPx;',
                    'varying float vT; varying float vAng; varying float vBehind; varying float vFade; varying float vDop;',
                    'float h(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }',
                    'float n(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);',
                    '  return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y); }',
                    'void main() {',
                    // behind the hole, nothing shows inside the shadow, however a triangle near the axis got stretched
                    '  if (vBehind > 0.5 && distance(gl_FragCoord.xy, uHole) < uRingPx) discard;',
                    '  float r = mix(1.0, 3.2, vT);',
                    '  float spun = vAng + uTime * 0.3 / pow(r, 1.5);',                                  // inner orbits turn faster
                    '  float st = 0.45 + 0.55 * n(vec2(spun * 7.0, vT * 22.0)) * (0.55 + 0.45 * n(vec2(spun * 19.0, vT * 61.0)));',
                    '  vec3 col = mix(uInside, uOutside, pow(vT, 0.7));',
                    '  col = mix(mix(uInside, vec3(1.0, 0.97, 0.93), 0.4), col, smoothstep(0.0, 0.16, vT));',
                    '  col = mix(col, vDop > 0.0 ? vec3(1.0) : uOutside, abs(vDop) * 0.3);',
                    '  float a = smoothstep(0.0, 0.04, vT) * (1.0 - smoothstep(0.45, 1.0, vT)) * (1.0 + 0.4 * vDop);',
                    '  gl_FragColor = vec4(col, a * st * vFade * uOpacity);',
                    '}'
                ].join('\n')
            });
            var mesh = new THREE.Mesh(geo, m); mesh.frustumCulled = false; mesh.renderOrder = -0.3;
            gGroup.add(mesh); surfMats.push(m); return mesh;
        }
        var surf1 = makeSurface(false), surf2 = makeSurface(true);

        var glowEl = document.querySelector('.space-glow');
        if (glowEl) glowEl.style.display = 'none';                          // nothing may glow inside the shadow
    }

    /* ── Star field ─────────────────────────────────────────────────── */
    var SC = isMobile ? 900 : 2200;
    var sPos = new Float32Array(SC * 3), sScl = new Float32Array(SC), sSeed = new Float32Array(SC);
    for (var j = 0; j < SC; j++) {
        var j3 = j * 3;
        var rr = 28 + Math.random() * 50;
        var u = Math.random() * 2 - 1, th = Math.random() * Math.PI * 2, s = Math.sqrt(1 - u * u);
        sPos[j3] = rr * s * Math.cos(th); sPos[j3 + 1] = rr * u; sPos[j3 + 2] = rr * s * Math.sin(th);
        sScl[j] = 0.5 + Math.pow(Math.random(), 2.5) * 1.8;
        sSeed[j] = Math.random();
    }
    var sGeo = new THREE.BufferGeometry();
    sGeo.setAttribute('position', new THREE.BufferAttribute(sPos, 3));
    sGeo.setAttribute('aScale', new THREE.BufferAttribute(sScl, 1));
    sGeo.setAttribute('aSeed', new THREE.BufferAttribute(sSeed, 1));
    var sMat = new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, blending: THREE.NormalBlending,
        uniforms: { uTime: { value: 0 }, uPixelRatio: { value: DPR }, uOpacity: { value: 0.85 }, uColor: { value: new THREE.Color('#D8E3F3') }, uTwinkle: { value: reduce ? 0 : 1 },
                    uBH: { value: new THREE.Vector3(0, 0, -8) }, uRs: { value: BH ? RS : 0 }, uShadow: { value: SHADOW } },
        vertexShader: [
            'uniform float uPixelRatio; uniform vec3 uBH; uniform float uRs; uniform float uShadow;',
            'attribute float aScale; attribute float aSeed; varying float vSeed; varying float vVis;',
            'void main() {',
            '  vec3 pv = (modelViewMatrix * vec4(position, 1.0)).xyz;',
            // the background is lensed by the hole too, and captured inside the shadow
            '  float Ds = length(pv); float Dl = length(uBH);',
            '  vec3 axis = uBH / Dl; vec3 dir = pv / Ds;',
            '  float cb = clamp(dot(dir, axis), -1.0, 1.0); float beta = acos(cb);',
            '  float Dls = Ds - Dl;',
            '  float tE2 = max(0.0, 2.0 * uRs * Dls / (Dl * Ds));',
            '  float theta = 0.5 * (beta + sqrt(beta * beta + 4.0 * tE2));',
            '  vec3 perp = dir - axis * cb; float pl = length(perp);',
            '  vec3 pn = pl > 1e-4 ? perp / pl : normalize(cross(axis, vec3(0.0, 1.0, 0.0)));',
            '  float sh = atan(uShadow, Dl); vVis = 1.0;',
            '  if (Dls > 0.0 && theta < sh) vVis = 0.0;',                                              // stars behind the hole are simply gone
            '  pv = (axis * cos(theta) + pn * sin(theta)) * Ds;',
            '  gl_Position = projectionMatrix * vec4(pv, 1.0);',
            '  gl_PointSize = max(0.0, aScale * 2.4 * uPixelRatio * (40.0 / -pv.z));',
            '  vSeed = aSeed;',
            '}'
        ].join('\n'),
        fragmentShader: [
            'uniform float uTime; uniform float uOpacity; uniform vec3 uColor; uniform float uTwinkle; varying float vSeed; varying float vVis;',
            'void main() {', SOFT_DISC, ' a *= a;',
            '  float tw = mix(0.85, 0.55 + 0.45 * sin(uTime * (0.5 + vSeed * 1.5) + vSeed * 50.0), uTwinkle);',
            '  gl_FragColor = vec4(uColor, a * tw * uOpacity * vVis);',
            '}'
        ].join('\n')
    });
    var stars = new THREE.Points(sGeo, sMat);
    scene.add(stars);

    /* ── Dust: near-field particles that ride with the camera ────────── */
    var DC = isMobile ? 240 : 560;
    var dPos = new Float32Array(DC * 3), dScl = new Float32Array(DC), dSeed = new Float32Array(DC);
    var TAN_HALF = Math.tan(FOV / 2 * Math.PI / 180);
    for (var k = 0; k < DC; k++) {
        var k3 = k * 3;
        var z = -(2.5 + Math.random() * 10);                     // in front of the camera
        var hh = TAN_HALF * -z * 1.2, hw = hh * 1.8;
        dPos[k3] = (Math.random() * 2 - 1) * hw; dPos[k3 + 1] = (Math.random() * 2 - 1) * hh; dPos[k3 + 2] = z;
        dScl[k] = 0.6 + Math.pow(Math.random(), 1.8) * 2.4;
        dSeed[k] = Math.random();
    }
    var dGeo = new THREE.BufferGeometry();
    dGeo.setAttribute('position', new THREE.BufferAttribute(dPos, 3));
    dGeo.setAttribute('aScale', new THREE.BufferAttribute(dScl, 1));
    dGeo.setAttribute('aSeed', new THREE.BufferAttribute(dSeed, 1));
    var dMat = new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, blending: THREE.NormalBlending,
        uniforms: {
            uTime: { value: 0 }, uPixelRatio: { value: DPR }, uOpacity: { value: 0.5 }, uColor: { value: new THREE.Color('#9FB8D6') },
            uScroll: { value: 0 }, uAspect: { value: 1 }, uTanHalf: { value: TAN_HALF }, uDrift: { value: reduce ? 0 : 1 }
        },
        vertexShader: [
            'uniform float uTime; uniform float uPixelRatio; uniform float uScroll; uniform float uAspect; uniform float uTanHalf; uniform float uDrift;',
            'attribute float aScale; attribute float aSeed; varying float vA;',
            'void main() {',
            '  vec3 p = position;',
            '  float near = 1.0 - clamp((-p.z - 2.5) / 10.0, 0.0, 1.0);',
            '  float H = uTanHalf * -p.z; float W = H * uAspect;',
            '  p.x += sin(uTime * 0.15 + aSeed * 6.283) * 0.25 * uDrift;',
            '  p.y += cos(uTime * 0.12 + aSeed * 9.0) * 0.2 * uDrift;',
            // parallax: uScroll is viewports scrolled; the page moves 2H per viewport, dust moves 22–60% of that
            '  p.y += uScroll * 2.0 * H * (0.22 + 0.38 * near);',
            '  H *= 1.2; W *= 1.2;',
            '  p.x = mod(p.x + W, 2.0 * W) - W; p.y = mod(p.y + H, 2.0 * H) - H;',
            '  vec4 mv = modelViewMatrix * vec4(p, 1.0);',
            '  gl_Position = projectionMatrix * mv;',
            '  gl_PointSize = aScale * uPixelRatio * (13.0 / -mv.z);',
            '  vA = 0.35 + 0.65 * near;',
            '}'
        ].join('\n'),
        fragmentShader: [
            'uniform float uOpacity; uniform vec3 uColor; varying float vA;',
            'void main() {', SOFT_DISC, ' a = pow(a, 1.8);',
            '  gl_FragColor = vec4(uColor, a * uOpacity * vA);',
            '}'
        ].join('\n')
    });
    var dust = new THREE.Points(dGeo, dMat);
    dust.frustumCulled = false;
    camera.add(dust);

    /* ── Theme ───────────────────────────────────────────────────────── */
    var THEMES = {
        dark:        { inside: '#FFD09A', outside: '#A86E4E', star: '#D8E3F3', dust: '#9FB8D6', gOp: 1.00, sOp: 0.85, dOp: 0.66, add: true },
        darkClaude:  { inside: '#FFAE6A', outside: '#B8532E', star: '#F0D6BE', dust: '#E8B48F', gOp: 1.00, sOp: 0.80, dOp: 0.66, add: true },
        light:       { inside: '#2A425C', outside: '#7EA0BB', star: '#3B5775', dust: '#3B5775', gOp: 0.80, sOp: 0.22, dOp: 0.24, add: false },
        lightClaude: { inside: '#9E4A2A', outside: '#E5A785', star: '#B85C3A', dust: '#B85C3A', gOp: 0.80, sOp: 0.22, dOp: 0.24, add: false }
    };
    function themeKey() {
        var l = root.classList.contains('light'), c = root.classList.contains('claude-mode');
        return l ? (c ? 'lightClaude' : 'light') : (c ? 'darkClaude' : 'dark');
    }
    function mk() { return { inside: new THREE.Color(), outside: new THREE.Color(), star: new THREE.Color(), dust: new THREE.Color(), gOp: 1, sOp: 0.85, dOp: 0.5 }; }
    var cur = mk(), tgt = mk(), glowTheme = 1, glowTgt = 1, GLOW_K = 0.26, ARC_K = 1.1, SURF_K = 0.22, arcN = new THREE.Vector3(), arcQ = new THREE.Quaternion();
    function setTarget() {
        var t = THEMES[themeKey()];
        tgt.inside.set(t.inside); tgt.outside.set(t.outside); tgt.star.set(t.star); tgt.dust.set(t.dust);
        tgt.gOp = t.gOp; tgt.sOp = t.sOp; tgt.dOp = t.dOp;
        glowTgt = t.add ? 1 : 0;
        var blend = t.add ? THREE.AdditiveBlending : THREE.NormalBlending;
        if (gMat.blending !== blend) { gMat.blending = blend; gMat.needsUpdate = true; }
    }
    function lerpTheme(k) {
        cur.inside.lerp(tgt.inside, k); cur.outside.lerp(tgt.outside, k); cur.star.lerp(tgt.star, k); cur.dust.lerp(tgt.dust, k);
        cur.gOp += (tgt.gOp - cur.gOp) * k; glowTheme += (glowTgt - glowTheme) * k; cur.sOp += (tgt.sOp - cur.sOp) * k; cur.dOp += (tgt.dOp - cur.dOp) * k;
        gMats.forEach(function (m) { m.uniforms.uInside.value.copy(cur.inside); m.uniforms.uOutside.value.copy(cur.outside); });
        sMat.uniforms.uColor.value.copy(cur.star);
        dMat.uniforms.uColor.value.copy(cur.dust);
    }
    setTarget(); lerpTheme(1);

    /* ── Boring mode: explode on the way out, implode on the way back ─── */
    var explode = root.classList.contains('light') ? 1 : 0;
    var exFrom = explode, exTo = explode, exT0 = 0, EX_DUR = 1100;
    function startExplode(to) {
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
    var drag = { on: false, x: 0, y: 0, vx: 0, vy: 0, rx: FORM === 'blackhole' ? -0.08 : 0, ry: FORM === 'blackhole' ? 2.8 : 0 };   // opening pose: a little above the disc, turned so the infall stream's far end drifts past the lens
    var mx = 0, my = 0, tiltX = 0, tiltY = 0;                   // cursor-driven tilt of the whole galaxy
    var SCROLL = BH ? { yaw: -1.1, tilt: 0.0 } : { yaw: 1.1, tilt: 0.0 };  // from the opening pose, this turn keeps the disc open from above and sweeps the stream across
    var CAM_K = BH ? 0.88 : 1, CAM_SET = null;                         // opening camera distance: close enough that the outer disc sweeps past the lens   // how the view moves as the hero scrolls away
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
        if (ambient) p = Math.min(p, 1.4);                      // it climbs out of the way of the page but never leaves
        p = Math.min(12, Math.max(0, p));
        if (p !== scrollP) { scrollP = p; dirty = true; }
    }
    window.addEventListener('scroll', readScroll, { passive: true });

    var pin = document.querySelector('.hero-pin');
    if (pin && !reduce) {
        pin.classList.add('grab');
        pin.addEventListener('pointerdown', function (e) {
            if (e.button !== undefined && e.button !== 0) return;
            drag.on = true; drag.x = e.clientX; drag.y = e.clientY; drag.vx = 0; drag.vy = 0;
            pin.classList.add('grabbing');
            try { pin.setPointerCapture(e.pointerId); } catch (err) {}
            e.preventDefault();
        });
        pin.addEventListener('pointermove', function (e) {
            if (!drag.on) return;
            var dx = e.clientX - drag.x, dy = e.clientY - drag.y;
            drag.x = e.clientX; drag.y = e.clientY;
            // on a touch screen a vertical swipe is a scroll: it must never tilt the disc (it used to, and the
            // tilt stayed, so the page showed the disc from above as a dome); only sideways drags turn it
            var touch = e.pointerType === 'touch' || e.pointerType === 'pen';
            drag.vy = dx * 0.006; drag.vx = touch ? 0 : dy * 0.0035;
            drag.ry += drag.vy; drag.rx = clamp(drag.rx + drag.vx, -0.75, 0.75);
        });
        function endDrag() { drag.on = false; pin.classList.remove('grabbing'); }
        pin.addEventListener('pointerup', endDrag);
        pin.addEventListener('pointercancel', endDrag);
    }

    var bhView = new THREE.Vector3(), upView = new THREE.Vector3(), holeV = new THREE.Vector3(), dbs = new THREE.Vector2(1, 1);
    function syncMats() {
        camera.updateMatrixWorld();
        camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
        bhView.set(0, 0, 0).applyMatrix4(camera.matrixWorldInverse);
        upView.set(0, 1, 0).applyQuaternion(gGroup.quaternion).transformDirection(camera.matrixWorldInverse);   // the disc's axis in view space
        sMat.uniforms.uBH.value.copy(bhView);
        sMat.uniforms.uRs.value = RS * (1 - explode);                 // the hole's pull dies with the explosion
        for (var i = 0; i < gMats.length; i++) {
            var u = gMats[i].uniforms;
            u.uBH.value.copy(bhView); u.uUp.value.copy(upView);

            u.uRs.value = RS * LENS_K * (1 - explode);   // the disc is bent harder than the stars: the far side arches well over and under the shadow
            u.uTime.value = gMat.uniforms.uTime.value;
            u.uOpacity.value = gMat.uniforms.uOpacity.value;
            u.uExplode.value = gMat.uniforms.uExplode.value;
        }
        for (var si = 0; si < surfMats.length; si++) {             // the disc surface gets the same lens, and the hole's place on screen
            var su = surfMats[si].uniforms; su.uBH.value.copy(bhView);
            holeV.copy(bhView).applyMatrix4(camera.projectionMatrix);
            if (renderer.getDrawingBufferSize) renderer.getDrawingBufferSize(dbs); else dbs.set(window.innerWidth * DPR, window.innerHeight * DPR);
            su.uHole.value.set((holeV.x * 0.5 + 0.5) * dbs.x, (holeV.y * 0.5 + 0.5) * dbs.y);
            su.uRingPx.value = SHADOW / bhView.length() * camera.projectionMatrix.elements[5] * 0.5 * dbs.y * 0.995;
            su.uShadow.value = SHADOW * (1 - explode) + 0.001;
        }
    }

    var lastT = 0;
    function place(t) {
        var dt = Math.min(Math.max(t - lastT, 0), 0.1); lastT = t;
        var k60 = dt * 60;                                       // frames' worth of time at 60 fps
        var p = scrollP;
        var pe = p < 1 ? p * p * (3 - 2 * p) : p;
        var zoom = Math.min(pe, 1.6);
        var after = Math.max(0, p - 1.6);                       // how far past the intro we are
        var hoverK = drag.on ? 0 : Math.max(0, 1 - after);      // full in the hero, gone once past the intro
        var ease = 1 - Math.pow(1 - 0.045, k60);
        tiltX += (-my * (my > 0 ? 0.06 : 0.2) * hoverK - tiltX) * ease;   // mouse up = look more from above; mouse down never dips below the disc
        tiltY += (mx * 0.38 * hoverK - tiltY) * ease;
        if (!drag.on) { drag.ry += drag.vy * k60; drag.rx = clamp(drag.rx + drag.vx * k60, -0.75, 0.75); drag.vy *= Math.pow(0.94, k60); drag.vx *= Math.pow(0.9, k60); }

        // Camera: opens a little further out (cleaner start), pulls back through the hero,
        // then keeps looking lower so the galaxy drifts up and out while the stars and dust remain.
        camera.position.set(0, (FORM === 'blackhole' ? 1.0 : 3.5) * CAM_K + zoom * 2.6, 7.6 * CAM_K + zoom * 5.6);   // ~20° above the disc; CAM_K brings the opening in
        camera.lookAt(0, -(zoom + after * 0.9) * 1.15, 0);
        gGroup.rotation.y = (BH ? 0.0 : t * 0.018) + zoom * SCROLL.yaw + drag.ry + tiltY;   // the black hole keeps its pose; only the disc spins
        gGroup.rotation.x = clamp(drag.rx + tiltX + zoom * SCROLL.tilt, -0.9, 0.9);
        gGroup.updateMatrixWorld();

        var fade = p < 0.85 ? 1 : Math.max(0, 1 - (p - 0.85) / 1.05);          // fully gone by p ≈ 1.9, before the morph section
        if (ambient) fade *= 0.85 - 0.35 * clamp((p - 0.5) / 0.5, 0, 1);      // a background: quieter still once the page scrolls over it
        galaxy.visible = fade > 0.002 && explode < 1;
        gMat.uniforms.uOpacity.value = cur.gOp * fade;
        if (BH) { galaxy2.visible = galaxy.visible; shadowDisc.visible = galaxy.visible && explode < 0.999; shadowDisc.material.opacity = fade * (1 - explode); shadowDisc.scale.setScalar(Math.max(0.001, 1 - explode)); shadowDisc.lookAt(camera.position);
            ringGlow.visible = shadowDisc.visible; ringGlow.scale.setScalar(Math.max(0.001, 1 - explode)); ringGlow.lookAt(camera.position);
            ringGlow.material.uniforms.uOpacity.value = GLOW_K * fade * (1 - explode) * glowTheme; ringGlow.material.uniforms.uColor.value.copy(cur.inside);
            for (var sj = 0; sj < surfMats.length; sj++) { var sv = surfMats[sj].uniforms; sv.uOpacity.value = SURF_K * fade * (1 - explode) * glowTheme; sv.uTime.value = gMat.uniforms.uTime.value; sv.uInside.value.copy(cur.inside); sv.uOutside.value.copy(cur.outside); }
            arcBand.visible = false;   // the arc comes from the grains themselves now: no separate layer to join arcBand.scale.setScalar(Math.max(0.001, 1 - explode)); arcBand.lookAt(camera.position);
            arcN.set(0, 1, 0).applyQuaternion(gGroup.quaternion);                 // the disc's axis, as this band sees it
            arcQ.copy(arcBand.quaternion).invert(); arcN.applyQuaternion(arcQ);
            arcBand.rotateZ(Math.atan2(-arcN.x, arcN.y));
            var edgeOn = 1 - Math.min(1, Math.abs(arcN.z) / Math.max(1e-3, Math.hypot(arcN.x, arcN.y, arcN.z)));
            var au = arcBand.material.uniforms;
            au.uOpacity.value = ARC_K * fade * (1 - explode) * glowTheme * clamp((edgeOn - 0.55) / 0.3, 0, 1);
            au.uHalf.value = 1.35 + 1.2 * (1 - edgeOn);
            au.uTime.value = gMat.uniforms.uTime.value; au.uColor.value.copy(cur.inside); }
        gMat.uniforms.uExplode.value = explode;
        sMat.uniforms.uOpacity.value = cur.sOp * (1 - explode);
        var dustIn = Math.max(0, Math.min(1, (p - 0.75) / 0.6));   // dust only once the galaxy has receded
        dMat.uniforms.uOpacity.value = cur.dOp * (1 - explode) * dustIn;

        var vps = window.scrollY / window.innerHeight;         // viewports scrolled
        stars.position.y = -vps * 2.2;
        stars.rotation.y = t * 0.003;
        dMat.uniforms.uScroll.value = vps;

        gMat.uniforms.uTime.value = t;
        sMat.uniforms.uTime.value = t;
        dMat.uniforms.uTime.value = t;
        syncMats();
    }

    function resize() {
        var w = window.innerWidth, h = window.innerHeight;
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        // wide screens get the close view; on tall ones the hole would fill the width, so the camera
        // backs off until the shadow spans about 58% of the screen's width
        if (BH && CAM_SET === null) CAM_K = Math.max(0.88, 0.595 / camera.aspect);
        dMat.uniforms.uAspect.value = camera.aspect;
        dirty = true;
    }
    window.addEventListener('resize', resize);
    resize();
    readScroll();

    /* ── Render ──────────────────────────────────────────────────────── */
    var visible = !document.hidden, raf = null, live = false;
    var clock = new THREE.Clock();
    function markLive() { if (!live) { live = true; root.classList.add('space-live'); } }

    // Sharpness guard: if frames stay slow at full screen sharpness, step down (3 → 2 → 1.5) and never back up.
    var perf = { last: 0, ema: 16, n: 0 };
    function guard(now) {
        if (perf.last) { perf.ema += (Math.min(200, now - perf.last) - perf.ema) * 0.05; perf.n++; }
        perf.last = now;
        if (perf.n < 90 || perf.ema < 24 || DPR <= 1.5) return;
        perf.n = 0;
        DPR = DPR > 2 ? 2 : 1.5;
        renderer.setPixelRatio(DPR);
        renderer.setSize(window.innerWidth, window.innerHeight, false);
        gMats.forEach(function (m) { m.uniforms.uPixelRatio.value = DPR; });
        sMat.uniforms.uPixelRatio.value = DPR; dMat.uniforms.uPixelRatio.value = DPR;
    }

    var lastFrameT = 0;
    function frame() {
        raf = null;
        if (!visible) return;
        var t = clock.getElapsedTime();
        var fdt = Math.min(Math.max(t - lastFrameT, 0), 0.1); lastFrameT = t;
        stepExplode(performance.now());
        lerpTheme(1 - Math.pow(0.94, fdt * 60));
        place(t);
        renderer.render(scene, camera);
        markLive();
        guard(performance.now());
        if (explode >= 1 && root.classList.contains('light')) { perf.last = 0; return; }   // boring mode: nothing to draw, stop the loop
        raf = requestAnimationFrame(frame);
    }
    function renderStatic() {
        lerpTheme(1);
        place(0);
        renderer.render(scene, camera);
        markLive();
        dirty = false;
    }
    function start() { if (reduce) { if (dirty) renderStatic(); return; } if (!raf) raf = requestAnimationFrame(frame); }

    document.addEventListener('visibilitychange', function () { visible = !document.hidden; perf.last = 0; start(); });
    new MutationObserver(function () { setTarget(); dirty = true; start(); }).observe(root, { attributes: true, attributeFilter: ['class'] });
    if (reduce) {
        window.addEventListener('scroll', function () { if (dirty) renderStatic(); }, { passive: true });
        window.addEventListener('resize', function () { renderStatic(); });
    }
    window.__space = { rotationY: function () { return gGroup.rotation.y; }, explode: function () { return explode; }, form: FORM,
        pose: function (rx, ry, rz) { drag.rx = rx; drag.ry = ry; drag.vx = 0; drag.vy = 0; if (rz !== undefined) gGroup.rotation.z = rz; },
        scroll: function (yaw, tilt) { SCROLL.yaw = yaw; SCROLL.tilt = tilt; },
        cam: function (k) { CAM_SET = k; CAM_K = k; dirty = true; } };
    start();
})();
