// Loads the small mesh packs and shares the shader pieces. Works with three r128, the version the site already uses.
window.K3 = (function () {
  const K = {};
  K.gunzip = async z => { const b = new Uint8Array(z, 0, 2); if (b[0] !== 31 || b[1] !== 139) return z; return new Response(new Blob([z]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer(); };
  // the file holds differences between neighbours, one byte plane after another; put the numbers back where the index says they are
  K.unplane = (idx, src, len) => { let end = 0; for (const k in idx) for (const q of ['p', 'n', 'uv', 'uv2', 'c', 'si', 'sw', 'i']) if (idx[k][q]) end = Math.max(end, idx[k][q][0] + idx[k][q][1] * (q === 'i' ? (idx[k].big ? 4 : 2) : /^(p|uv|uv2)$/.test(q) ? 2 : 1)); const out = new ArrayBuffer((end + 7) & ~3); let at = 0;
    for (const k in idx) { const e = idx[k]; for (const [q, ch, w] of [['p', 4, 2], ['n', 4, 1], ['uv', 2, 2], ['uv2', 2, 2], ['c', 4, 1], ['si', 4, 1], ['sw', 4, 1], ['i', 1, e.big ? 4 : 2]]) { if (!e[q]) continue; const n = e[q][1], m = n / ch, d = w === 1 ? new Uint8Array(out, e[q][0], n) : w === 2 ? new Uint16Array(out, e[q][0], n) : new Uint32Array(out, e[q][0], n); for (let c = 0; c < ch; c++) { let a = 0; for (let i = 0; i < m; i++) { const j = at + c * m + i; a += w === 1 ? src[j] : w === 2 ? src[j] | src[j + n] << 8 : (src[j] | src[j + n] << 8 | src[j + 2 * n] << 16 | src[j + 3 * n] << 24) >>> 0; d[i * ch + c] = a; } } at += n * w; } } return out; };
  K.pack = async (base, get) => {
    const [idx, z] = await Promise.all([get.json(base + '.json'), get.bin(base + '.bin')]), out = {}, raw = await K.gunzip(z), bin = K.unplane(idx, new Uint8Array(raw), raw.byteLength);
    for (const k in idx) {
      const e = idx[k], g = new THREE.BufferGeometry(), n = e.nv, q = new Uint16Array(bin, e.p[0], n * 4), p = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) for (let j = 0; j < 3; j++) p[i * 3 + j] = e.lo[j] + q[i * 4 + j] / 65535 * e.ex;
      g.setAttribute('position', new THREE.BufferAttribute(p, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(new Int8Array(bin, e.n[0], n * 4), 4, true));
      const nn = new Float32Array(n * 3), s = g.attributes.normal.array; for (let i = 0; i < n; i++) for (let j = 0; j < 3; j++) nn[i * 3 + j] = s[i * 4 + j] / 127;
      g.setAttribute('normal', new THREE.BufferAttribute(nn, 3));
      for (const u of ['uv', 'uv2']) if (e[u]) { const a = new Uint16Array(bin, e[u][0], n * 2), r = e[u + 'r'], o = new Float32Array(n * 2); for (let i = 0; i < n; i++) { o[i * 2] = r[0] + a[i * 2] / 65535 * r[2]; o[i * 2 + 1] = r[1] + a[i * 2 + 1] / 65535 * r[3]; } g.setAttribute(u, new THREE.BufferAttribute(o, 2)); }
      if (e.c) { const a = new Uint8Array(bin, e.c[0], n * 4), o = new Float32Array(n * 3), w = new Float32Array(n * 2); for (let i = 0; i < n; i++) { w[i * 2] = a[i * 4 + 3] / 255; w[i * 2 + 1] = Math.max(0, s[i * 4 + 3]) / 127; } g.setAttribute('aSh', new THREE.BufferAttribute(w, 2)); for (let i = 0; i < n; i++) for (let j = 0; j < 3; j++) o[i * 3 + j] = a[i * 4 + j] / 255; g.setAttribute('color', new THREE.BufferAttribute(o, 3)); }
      if (e.si) { g.setAttribute('skinIndex', new THREE.BufferAttribute(new Uint8Array(bin, e.si[0], n * 4), 4)); const a = new Uint8Array(bin, e.sw[0], n * 4), o = new Float32Array(n * 4); for (let i = 0; i < n; i++) { let t = 0; for (let j = 0; j < 4; j++) t += a[i * 4 + j]; for (let j = 0; j < 4; j++) o[i * 4 + j] = a[i * 4 + j] / t; } g.setAttribute('skinWeight', new THREE.BufferAttribute(o, 4)); }
      g.setIndex(new THREE.BufferAttribute(e.big ? new Uint32Array(bin, e.i[0], e.i[1]) : new Uint16Array(bin, e.i[0], e.i[1]), 1));
      g.userData = e; out[k] = g;
    }
    return out;
  };
  K.srgb = (t, rep) => { t.encoding = THREE.sRGBEncoding; if (rep) t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = K.aniso || 4; return t; };
  K.lin = (t, rep) => { if (rep) t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = K.aniso || 4; return t; };
  /* What a surface is like from a hand's width: cloth threads, brushed steel, moulded plastic, paper fibres, skin. Made here
   * as tiling height maps (red and green the slope, blue the height), so no close-up ever runs out of pixels. */
  K.surface = (function () { const made = {}; return kind => { if (made[kind]) return made[kind]; const N = 512, h = new Float32Array(N * N); let sd = 11 + kind.length * 7; const r = () => (sd = (sd * 16807) % 2147483647) / 2147483647;
    const noise = (fx, fy, amp, f) => { const g = new Float32Array(fx * fy); for (let i = 0; i < g.length; i++) g[i] = r() * 2 - 1; for (let y = 0; y < N; y++) { const b = y / N * fy, j = Math.floor(b), v = b - j, w = v * v * (3 - 2 * v), j0 = (j % fy) * fx, j1 = ((j + 1) % fy) * fx; for (let x = 0; x < N; x++) { const a = x / N * fx, i = Math.floor(a), u = a - i, q = u * u * (3 - 2 * u), i0 = i % fx, i1 = (i + 1) % fx, n = (g[j0 + i0] * (1 - q) + g[j0 + i1] * q) * (1 - w) + (g[j1 + i0] * (1 - q) + g[j1 + i1] * q) * w; h[y * N + x] += amp * (f ? f(n) : n); } } };
    if (kind === 'weave') { for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const T = 48, a = x / N * T, b = y / N * T, i = Math.floor(a), j = Math.floor(b), u = (a - i) * 2 - 1, v = (b - j) * 2 - 1, up = (i + j) % 2; h[y * N + x] = up ? Math.sqrt(1 - u * u * .92) * (1 - .55 * v * v) : Math.sqrt(1 - v * v * .92) * (1 - .55 * u * u); } noise(48, 48, .22); noise(256, 256, .16); noise(12, 12, .25); }
    else if (kind === 'brushed') { noise(3, 256, .5); noise(6, 512, .5); noise(14, 512, .35); noise(5, 5, .25); for (let k = 0; k < 110; k++) { const y0 = Math.floor(r() * N), x0 = Math.floor(r() * N), L = 40 + r() * 240, sl = (r() - .5) * .3, d = -.5 - r(); for (let i = 0; i < L; i++) h[((y0 + Math.round(i * sl) + N) % N) * N + (x0 + i) % N] += d; } }
    else if (kind === 'paper') { noise(128, 128, .4); noise(256, 256, .4); noise(24, 24, .3); for (let k = 0; k < 900; k++) { let x = r() * N, y = r() * N, a = r() * 6.28; const L = 10 + r() * 30, d = r() < .5 ? .5 : -.4; for (let i = 0; i < L; i++) { a += (r() - .5) * .35; x += Math.cos(a); y += Math.sin(a); h[((Math.floor(y) + N * 4) % N) * N + (Math.floor(x) + N * 4) % N] += d; } } }
    else if (kind === 'skin') { noise(64, 64, .8, n => -Math.pow(Math.abs(n), .6)); noise(128, 128, .6, n => -Math.pow(Math.abs(n), .7)); noise(256, 256, .3); }
    else { noise(96, 96, .7, n => Math.max(-.25, n)); noise(160, 160, .6); noise(256, 256, .25); noise(10, 10, .2); }
    let lo = 1e9, hi = -1e9; for (const v of h) { if (v < lo) lo = v; if (v > hi) hi = v; } const d = new Uint8Array(N * N * 4), st = { weave: 52, brushed: 20, paper: 26, skin: 46, grain: 40 }[kind] || 40; for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const i = y * N + x, gx = h[y * N + (x + 1) % N] - h[y * N + (x + N - 1) % N], gy = h[((y + 1) % N) * N + x] - h[((y + N - 1) % N) * N + x]; d[i * 4] = Math.max(0, Math.min(255, 128 - gx * st)); d[i * 4 + 1] = Math.max(0, Math.min(255, 128 - gy * st)); d[i * 4 + 2] = (h[i] - lo) / (hi - lo) * 255; d[i * 4 + 3] = 255; }
    const t = new THREE.DataTexture(d, N, N, THREE.RGBAFormat); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = K.aniso || 4; t.needsUpdate = true; return made[kind] = t; }; })();
  /* o: kind, k how many tiles per unit, n slope strength, c how much the height tints, r how much it roughens, wear 0..1, sh shading from the pack */
  K.detail = (m, o) => { const prev = m.onBeforeCompile, tex = K.surface(o.kind), key = 'dt' + JSON.stringify(o) + (o.key || '');
    m.onBeforeCompile = s => { if (prev) prev(s); s.uniforms.uDt = { value: tex };
      s.vertexShader = 'attribute vec2 aSh; varying vec2 vSh; varying vec3 vDp, vDn;\n' + s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vDp=position; vDn=normal; vSh=' + (o.sh === 0 ? 'vec2(1.,0.)' : 'aSh') + ';');
      s.fragmentShader = `uniform sampler2D uDt; uniform mat3 normalMatrix; varying vec2 vSh; varying vec3 vDp, vDn; vec3 dtW, dtH;
        vec3 dtRead(out vec3 nn){ vec3 q=vDp*${o.k.toFixed(2)}, w=pow(abs(normalize(vDn)),vec3(5.)); w/=w.x+w.y+w.z; vec3 a=texture2D(uDt,q.${o.along ? 'yz' : 'zy'}).rgb, b=texture2D(uDt,q.${o.along ? 'zx' : 'xz'}).rgb, c=texture2D(uDt,q.${o.along ? 'yx' : 'xy'}).rgb; vec2 A=a.xy*2.-1., B=b.xy*2.-1., C=c.xy*2.-1.; nn=${o.along ? 'vec3(0.,A.x,A.y)*w.x+vec3(B.y,0.,B.x)*w.y+vec3(C.y,C.x,0.)*w.z' : 'vec3(0.,A.y,A.x)*w.x+vec3(B.x,0.,B.y)*w.y+vec3(C.x,C.y,0.)*w.z'}; return vec3(a.b*w.x+b.b*w.y+c.b*w.z); }
        ` + s.fragmentShader
        .replace('#include <color_fragment>', `#include <color_fragment>\n vec3 dN; float dH=dtRead(dN).x; ${o.mask || 'float dM=1.;'} diffuseColor.rgb*=1.+(dH-.5)*${(o.c || 0).toFixed(3)}*dM; ${o.wear ? `float dW=smoothstep(.40,.86,vSh.y*1.05+(dH-.5)*.5)*${o.wear.toFixed(2)}; diffuseColor.rgb=mix(diffuseColor.rgb,diffuseColor.rgb*1.5+vec3(.075),dW);` : 'float dW=0.;'}`)
        .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n roughnessFactor=clamp(roughnessFactor+(dH-.5)*${(o.r || 0).toFixed(3)}*dM-dW*.12,.04,1.);`)
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n normal=normalize(normal+normalMatrix*dN*${(o.n || .3).toFixed(3)}*dM${m.side === THREE.DoubleSide ? '*faceDirection' : ''});`)
        .replace('#include <aomap_fragment>', `float dO=clamp(vSh.x*1.08,0.,1.); reflectedLight.indirectDiffuse*=dO*dO; reflectedLight.indirectSpecular*=mix(dO*dO,1.,.12); reflectedLight.directDiffuse*=mix(.45,1.,dO); reflectedLight.directSpecular*=mix(.3,1.,dO);`); };
    m.customProgramCacheKey = () => key; return m; };
  // strands for fur: random dots, taller where brighter
  K.strands = big => { const n = big ? 256 : 128, d = new Uint8Array(n * n * 4); let s = 7; const r = () => (s = (s * 16807) % 2147483647) / 2147483647; for (let i = 0; i < n * n; i++) { const v = Math.pow(r(), .7) * 255; d.set([v, r() * 255, r() * 255, 255], i * 4); } const t = new THREE.DataTexture(d, n, n, THREE.RGBAFormat); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true; return t; };
  K.fur = (geo, mat, o) => {
    // o: shells, len, dens, comb(vec3), uv ('vUv'|'uv2'), noise, hook(shader)
    const g = new THREE.InstancedBufferGeometry(); g.index = geo.index; for (const k in geo.attributes) g.setAttribute(k, geo.attributes[k]);
    g.instanceCount = o.shells; const h = new Float32Array(o.shells); for (let i = 0; i < o.shells; i++) h[i] = (i + 1) / o.shells; g.setAttribute('aH', new THREE.InstancedBufferAttribute(h, 1));
    const m = mat.clone(); m.vertexColors = false; m.normalMap = null; m.side = THREE.FrontSide; m.roughness = .95;
    m.onBeforeCompile = s => {
      s.uniforms.uN = { value: o.noise }; o.hook && o.hook(s);
      s.vertexShader = 'attribute float aH; attribute vec3 color; attribute vec2 uv2; varying float vH; varying float vL; varying vec2 vF;\n' + s.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
        vH=aH; vL=color.r; vF=${o.uv || 'uv'}*${o.dens.toFixed(1)};
        vec3 cmb=${o.comb}; transformed += (normal*aH + cmb*aH*aH)*${o.len.toFixed(4)}*color.r;`).replace('#include <project_vertex>', (o.post || '') + '\n#include <project_vertex>');
      s.fragmentShader = 'uniform sampler2D uN; varying float vH; varying float vL; varying vec2 vF;\n' + s.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
        vec4 st=texture2D(uN,vF); if(vL<.06||st.r<vH*.92+.04) discard; diffuseColor.rgb*=mix(.42,1.45,vH)*(.75+.5*st.g);`);
    };
    m.customProgramCacheKey = () => 'fur' + (o.key || '');
    const mesh = new THREE.Mesh(g, m); mesh.frustumCulled = false; return mesh;
  };
  // Real hair: every strand its own ribbon, rooted on the surface, combed, clumped and lit as hair is lit (two highlights along the strand).
  // o: n strands, seg, len, w (width), map, flow(p,n,out) comb direction, long(c,p) length 0..1, col(p) tint, sway (glsl), uT
  K.hair = (geo, o) => {
    const P = geo.attributes.position.array, N = geo.attributes.normal.array, U = (geo.attributes.uv || {}).array, C = geo.attributes.color && geo.attributes.color.array, I = geo.index.array, nt = I.length / 3, cum = new Float32Array(nt); let sd = o.seed || 77; const rn = () => (sd = (sd * 16807) % 2147483647) / 2147483647; let tot = 0;
    const V = (a, i, s) => [a[i * s], a[i * s + 1], a[i * s + 2]], p = [0, 0, 0], nn = [0, 0, 0], fl = [0, 0, 0]; for (let t = 0; t < nt; t++) { const a = V(P, I[t * 3], 3), b = V(P, I[t * 3 + 1], 3), c = V(P, I[t * 3 + 2], 3), ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2]; let ar = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx); const cen = [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3]; ar *= o.dens ? o.dens(cen, C ? (C[I[t * 3] * 3] + C[I[t * 3 + 1] * 3] + C[I[t * 3 + 2] * 3]) / 3 : 1) : 1; tot += ar; cum[t] = tot; }
    const n = o.n, A = new Float32Array(n * 4), B = new Float32Array(n * 4), D = new Float32Array(n * 4), E = new Float32Array(n * 4), cs = o.clump || .012, cell = new Map();
    for (let i = 0; i < n; i++) { const x = rn() * tot; let lo = 0, hi = nt - 1; while (lo < hi) { const m = lo + hi >> 1; if (cum[m] < x) lo = m + 1; else hi = m; } let a = rn(), b = rn(); if (a + b > 1) { a = 1 - a; b = 1 - b; } const c = 1 - a - b, q = [I[lo * 3], I[lo * 3 + 1], I[lo * 3 + 2]]; for (let j = 0; j < 3; j++) { p[j] = P[q[0] * 3 + j] * a + P[q[1] * 3 + j] * b + P[q[2] * 3 + j] * c; nn[j] = N[q[0] * 3 + j] * a + N[q[1] * 3 + j] * b + N[q[2] * 3 + j] * c; }
      const nl = Math.hypot(...nn) || 1; nn[0] /= nl; nn[1] /= nl; nn[2] /= nl; const cl = C ? C[q[0] * 3] * a + C[q[1] * 3] * b + C[q[2] * 3] * c : 1, L = o.long ? o.long(cl, p) : cl; o.flow(p, nn, fl, q[0]); const d = fl[0] * nn[0] + fl[1] * nn[1] + fl[2] * nn[2]; for (let j = 0; j < 3; j++) fl[j] -= nn[j] * d; const f = Math.hypot(...fl) || 1;
      const u = U ? U[q[0] * 2] * a + U[q[1] * 2] * b + U[q[2] * 2] * c : 0, v = U ? U[q[0] * 2 + 1] * a + U[q[1] * 2 + 1] * b + U[q[2] * 2 + 1] * c : 0;
      const i4 = i * 4; A[i4] = p[0]; A[i4 + 1] = p[1]; A[i4 + 2] = p[2]; A[i4 + 3] = L * (.62 + .5 * rn()); B[i4] = nn[0]; B[i4 + 1] = nn[1]; B[i4 + 2] = nn[2]; B[i4 + 3] = rn(); D[i4] = fl[0] / f; D[i4 + 1] = fl[1] / f; D[i4 + 2] = fl[2] / f; D[i4 + 3] = rn(); const key = ((Math.round(p[0] / cs) + 1024) * 2048 + Math.round(p[1] / cs) + 1024) * 2048 + Math.round(p[2] / cs) + 1024; let g = cell.get(key); if (!g) { g = [p[0], p[1], p[2], rn()]; cell.set(key, g); } E[i4] = u; E[i4 + 1] = v; E[i * 4 + 2] = (g[3] * 2 - 1); E[i * 4 + 3] = 0; A[i * 4 + 3] *= .82 + .36 * g[3]; const k = o.pinch === undefined ? .55 : o.pinch; D[i * 4] += (g[0] - p[0]) / cs * k * .5; D[i * 4 + 1] += (g[1] - p[1]) / cs * k * .5; D[i * 4 + 2] += (g[2] - p[2]) / cs * k * .5; }
    const G = new THREE.InstancedBufferGeometry(), S = o.seg, vt = new Float32Array((S + 1) * 2 * 3), ix = []; for (let i = 0; i <= S; i++) { vt.set([-1, i / S, 0, 1, i / S, 0], i * 6); if (i < S) { const a = i * 2; ix.push(a, a + 1, a + 3, a, a + 3, a + 2); } } G.setAttribute('position', new THREE.BufferAttribute(vt, 3)); G.setIndex(ix); [['hA', A], ['hB', B], ['hD', D], ['hE', E]].forEach(([k, a]) => G.setAttribute(k, new THREE.InstancedBufferAttribute(a, 4))); G.instanceCount = n;
    const un = THREE.UniformsUtils.merge([THREE.UniformsLib.lights, { uMap: { value: null }, uLen: { value: o.len }, uW: { value: o.w }, uPx: { value: .001 }, uAmb: { value: new THREE.Vector3(...(o.amb || [.34, .30, .26])) }, uGain: { value: o.gain || 1 }, uBend: { value: o.bend || .8 }, uRoot: { value: o.root === undefined ? .30 : o.root }, uTip: { value: o.tip || 1.25 } }]); un.uMap.value = o.map; un.uT = o.uT || { value: 0 }; un.uE = o.uE || { value: 0 };
    const m = new THREE.ShaderMaterial({ uniforms: un, lights: true, side: THREE.DoubleSide, alphaToCoverage: true, defines: K.hashA ? { HASHA: 1 } : {}, vertexShader: `attribute vec4 hA,hB,hD,hE; uniform float uLen,uW,uPx,uBend,uT,uE; uniform sampler2D uMap; varying vec3 vC,vT2,vP,vN2; varying float vt_,vs_,vAl,vSh;
      vec3 swayed(vec3 transformed, vec3 position){ ${o.sway || ''} return transformed; }
      vec3 at_(float t){ float L=uLen*hA.w*(${o.cut || '1.'}); vec3 n=hB.xyz, c=hD.xyz, s=normalize(cross(n,c)+1e-5); float b=uBend*(.8+.4*hB.w); vec3 q=hA.xyz+L*(n*(t-.62*b*t*t)+c*(b*t*t*.86+.10*t)+s*(hE.z*.34*t*t+(hD.w-.5)*.34*t+.035*sin(t*7.+hB.w*40.)*t)); return swayed(q,hA.xyz); }
      void main(){ float t=position.y; vec3 p=at_(t), p2=at_(t+.06); vec4 mv=modelViewMatrix*vec4(p,1.), m2=modelViewMatrix*vec4(p2,1.); vec3 T=normalize(m2.xyz-mv.xyz), Vw=normalize(-mv.xyz); vec3 sd=normalize(cross(T,Vw)); float w0=uW*(.6+.8*hD.w)*(1.-t*t*.90)*mix(.45,1.,smoothstep(.2,.75,hA.w)), wm=uPx*-mv.z*1.15, w=max(w0,wm); vAl=clamp(pow(w0/w,.55),.20,1.)*smoothstep(1.04,.72,t); mv.xyz+=sd*position.x*w*.5; vC=pow(texture2D(uMap,hE.xy).rgb,vec3(2.2))*(.84+.32*hB.w); vSh=smoothstep(.75,.25,hA.w); vC=mix(vC,vC*vec3(1.08,.99,.90),hD.w*.6); vT2=T; vN2=normalize(normalMatrix*hB.xyz+T*.35); vP=-mv.xyz; vt_=t; vs_=position.x; gl_Position=projectionMatrix*mv; ${o.cut ? `if((${o.cut})<.3) gl_Position=vec4(2.,2.,2.,1.);` : ''} }`,
      fragmentShader: `#include <common>
      #include <packing>
      #include <lights_pars_begin>
      varying vec3 vC,vT2,vP,vN2; varying float vt_,vs_,vAl,vSh; uniform vec3 uAmb; uniform float uGain,uTip,uRoot;
      void main(){ vec3 T=normalize(vT2), V=normalize(vP), N=normalize(vN2); float dep=mix(mix(uRoot,.86,vSh),1.,smoothstep(0.,.62,vt_)); vec3 al=vC*mix(mix(mix(.62,1.,uRoot*uRoot),.95,vSh),mix(uTip,1.05,vSh),vt_); vec3 c=al*uAmb*(.62+.38*N.y)*dep; float hs=vs_*.45;
       #if NUM_DIR_LIGHTS > 0
       DirectionalLight dl; for(int i=0;i<NUM_DIR_LIGHTS;i++){ if(i==0) dl=directionalLights[0];
       #if NUM_DIR_LIGHTS > 1
         if(i==1) dl=directionalLights[1];
       #endif
         vec3 L=dl.direction; float nl=dot(N,L), wr=clamp(nl*.62+.38,0.,1.); wr*=wr; float tl=dot(T,L), sl=sqrt(max(1.-tl*tl,0.)); vec3 H=normalize(L+V); float th=dot(normalize(T+N*(-.10+hs*.12)),H), th2=dot(normalize(T+N*(.16+hs*.2)),H); float s1=pow(sqrt(max(1.-th*th,0.)),110.), s2=pow(sqrt(max(1.-th2*th2,0.)),22.); float back=pow(clamp(dot(-L,V)*.5+.5,0.,1.),5.)*(1.-abs(nl))*.9;
         c+=dl.color*dep*(al*(.30+.55*sl)*wr*.62+(vec3(.055)*s1+al*.42*s2)*smoothstep(-.15,.35,nl)+al*back); }
       #endif
       c+=al*vec3(.32,.33,.34)*max(dot(N,V),0.)*dep; gl_FragColor=vec4(c*uGain,vAl);
      #ifdef HASHA
      if(vAl<fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.5453)) discard;
      #endif
      #include <tonemapping_fragment>
      #include <encodings_fragment>
      }` });
    const mesh = new THREE.Mesh(G, m); mesh.frustumCulled = false; const wp = new THREE.Vector3(), sc = new THREE.Vector3(), vs = new THREE.Vector4(); m.uniformsNeedUpdate = true;
    mesh.onBeforeRender = (r, sn, cam) => { r.getCurrentViewport(vs); mesh.getWorldPosition(wp); mesh.getWorldScale(sc); const d = Math.max(.05, wp.distanceTo(cam.position)), pxs = 2 * Math.tan(cam.fov * Math.PI / 360) / Math.max(1, vs.w), big = (o.size || .3) * sc.x / d / pxs; un.uPx.value = pxs * .95; const k = Math.min(1, Math.max(.06, big / (o.full || 520))); if (o.near && k < o.near) { G.instanceCount = 0; return; } G.instanceCount = Math.max(200, Math.round(n * Math.pow(k, 1.15))); un.uW.value = o.w * sc.x * (1 + (1 - k) * 1.3); m.uniformsNeedUpdate = true; };
    return mesh;
  };
  return K;
})();
