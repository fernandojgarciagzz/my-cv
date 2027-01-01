/* The fall. It starts as the very same hole that opens the page: same gas, same colours, same angle, same spot on
 * the screen (galaxy.js hands them over through __space.view()), and from there the eye lets go.
 *
 * Every pixel follows its light back along its true path round a hole that doesn't spin. The path law
 * u'' = -u + 3/2 u^2 (u = 1/r, horizon at r = 1) holds on both sides of the horizon, so the same code carries the
 * eye outside, through, and down to the centre. The eye starts at rest and ends in free fall, so the bending
 * forward of the sky and the shift of the colours come in as they would.
 * Past the horizon the full solution also has light from a second outside, straight ahead: a point that grows to
 * fill the view as r goes to 0. That is where this page puts the inside. */
window.Fall = function (r, opt) {
  const L = opt.lite, HEAD = 'precision highp float; precision highp int; precision highp sampler2D;\n', G3 = THREE.GLSL3, VS = 'void main(){ gl_Position=vec4(position.xy,0.,1.); }';
  const cam = new THREE.Camera(), quad = m => { const q = new THREE.Mesh(new THREE.PlaneBufferGeometry(2, 2), m), s = new THREE.Scene(); q.frustumCulled = false; s.add(q); return s; };
  // the gas, painted once: the opening's own recipe. R strands, G clouds, B the finest strands, A the wisps of the outer edge
  const mx = r.capabilities.maxTextureSize, gw = Math.min(mx, L ? 2048 : 4096), gh = L ? 1024 : 2048;
  const gas = new THREE.WebGLRenderTarget(gw, gh, { minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true, depthBuffer: false, wrapS: THREE.RepeatWrapping, wrapT: THREE.ClampToEdgeWrapping, anisotropy: L ? 4 : 8 });
  const bake = new THREE.ShaderMaterial({ glslVersion: G3, depthTest: false, depthWrite: false, uniforms: { uSize: { value: new THREE.Vector2(gw, gh) } }, vertexShader: VS, fragmentShader: HEAD + `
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
    vec2 q = uv + vec2(0.0, w1 * 0.030 + w2 * 0.012);
    float s1 = fb(q, vec2(5.0, 26.0), 4, 0.60, 37), s2 = fb(q, vec2(13.0, 110.0), 3, 0.66, 53), s3 = fb(q + vec2(0.0, w2 * 0.004), vec2(29.0, 400.0), 2, 0.7, 71);
    float strands = 0.5 + 1.10 * s1 + 0.80 * s2 + 0.60 * s3;
    float ridge = 1.0 - abs(fb(q, vec2(9.0, 44.0), 3, 0.55, 91)) * 3.2;
    strands = mix(strands, strands + 0.45 * max(ridge, 0.0) - 0.12, 0.75);
    vec2 c = uv + vec2(w1 * 0.05, w2 * 0.05);
    float clouds = 0.5 + 1.45 * fb(c, vec2(7.0, 9.0), 6, 0.58, 113);
    float micro = 0.5 + 1.2 * fb(q + vec2(0.0, w2 * 0.006), vec2(23.0, 760.0), 2, 0.8, 131);
    float wisps = 0.5 + 1.1 * fb(uv + vec2(w2 * 0.03, w1 * 0.06), vec2(4.0, 7.0), 5, 0.6, 173);
    o = clamp(vec4(strands, clouds, micro, wisps), 0.0, 1.0);
}` });
  const old = r.getRenderTarget(); r.setRenderTarget(gas); r.render(quad(bake), cam); r.setRenderTarget(old); bake.dispose();
  const lin = h => { const n = parseInt(h.slice(1), 16); return new THREE.Vector3(...[n >> 16 & 255, n >> 8 & 255, n & 255].map(v => Math.pow(v / 255, 2.2))); };
  // The way light takes depends only on how far out you are, how fast you fall and the angle you look at from the hole. So each frame's paths are
  // worked out once, for NC angles on each side of the hole's edge, crowded where they wind round it. A pixel then only looks its own path up.
  const NC = L ? 144 : 288, NR = L ? 194 : 290, DP = (9.8 / (NR - 3)).toFixed(8), dp = +DP, PT = new Float32Array(NC * 2 * NR * 2), ptab = new THREE.DataTexture(PT, NC * 2, NR, THREE.RGFormat, THREE.FloatType); ptab.internalFormat = 'RG32F'; ptab.minFilter = ptab.magFilter = THREE.NearestFilter; ptab.generateMipmaps = false;
  let kR = -1, kV = -1; const BC2 = 1 / 6.75;
  const paths = (R, V, Qe) => {
    if (R === kR && V === kV) return; kR = R; kV = V; const u0 = 1 / R, EX = U.uEx.value;
    const p0 = th => -Qe * (Math.cos(th) + V) / (R * Math.max(Math.sin(th), 1e-4)), caught = th => { const p = p0(th), ib2 = p * p + u0 * u0 - u0 * u0 * u0; return p <= 0 ? u0 > 2 / 3 && ib2 < BC2 : u0 >= 2 / 3 || ib2 > BC2; };
    let a = 0, b = Math.PI; for (let i = 0; i < 46; i++) { const m = (a + b) / 2; if (caught(m)) b = m; else a = m; } const tc = (a + b) / 2; U.uTc.value = tc;
    for (let s = 0; s < 2; s++) for (let c = 0; c < NC; c++) {
      const sp = s ? Math.PI - tc : tc, d = sp * (Math.pow(1 + EX, c / (NC - 1)) - 1) / EX, th = Math.min(Math.PI - 1e-4, Math.max(1e-4, s ? tc + Math.max(d, 1e-7) : tc - Math.max(d, 1e-7))), col = (s * NC + c) * 2, W2 = NC * 4;
      let u = u0, p = p0(th), end = -1, k = 0; for (; k < NR - 1; k++) { const o = (k + 1) * W2 + col; PT[o] = u; PT[o + 1] = p; if (u > 1.6 || u < -.25 || Math.abs(p) > 40) break;
        const n = Math.abs(p) > 3 ? 8 : Math.abs(p) > .8 ? 3 : 1, h = dp / n, h2 = h * .5; for (let j = 0; j < n; j++) { const a1 = -u + 1.5 * u * u, u2 = u + h2 * p, p2 = p + h2 * a1, a2 = -u2 + 1.5 * u2 * u2, u3 = u + h2 * p2, p3 = p + h2 * a2, a3 = -u3 + 1.5 * u3 * u3, u4 = u + h * p3, p4 = p + h * a3, a4 = -u4 + 1.5 * u4 * u4, nu = u + h / 6 * (p + 2 * p2 + 2 * p3 + p4), np = p + h / 6 * (a1 + 2 * a2 + 2 * a3 + a4);
          if (end < 0 && nu <= 0 && u > 0) { let x = u / (u - nu); for (let q = 0; q < 3; q++) { const x2 = x * x, x3 = x2 * x, f = (2 * x3 - 3 * x2 + 1) * u + (x3 - 2 * x2 + x) * h * p + (3 * x2 - 2 * x3) * nu + (x3 - x2) * h * np, g = (6 * x2 - 6 * x) * u + (3 * x2 - 4 * x + 1) * h * p + (6 * x - 6 * x2) * nu + (3 * x2 - 2 * x) * h * np; x -= f / g; } end = k * dp + (j + x) * h; } u = nu; p = np; if (!(Math.abs(u) < 3)) break; } }
      const lu = Math.max(-.6, Math.min(3, u)), lp = Math.max(-8, Math.min(8, p)); for (let g = 1; ++k < NR - 1;) { const o = (k + 1) * W2 + col; PT[o] = Math.max(-1, Math.min(4, lu + lp * dp * g++)); PT[o + 1] = 0; } PT[col] = end < 0 ? 9.8 : end; }
    ptab.needsUpdate = true; };
  const U = { tGas: { value: gas.texture }, tP: { value: ptab }, uTc: { value: 1 }, uEx: { value: 400 }, uRes: { value: new THREE.Vector2(1, 1) }, uCen: { value: new THREE.Vector2() }, uK: { value: .001 }, uR: { value: 28 }, uV: { value: 0 }, uQ: { value: 1 }, uE: { value: new THREE.Vector3() }, uC: { value: new THREE.Matrix3() }, uAz: { value: 0 }, uT: { value: 0 }, uShift: { value: 0 }, uLine: { value: 1 }, uGain: { value: 1.5 }, uSky: { value: 1 }, uTint: { value: 0 }, uOut: { value: 1 }, uHot: { value: lin('#FFD9A6') }, uMid: { value: lin('#FFB56C') }, uCool: { value: lin('#B8622A') }, uIn: { value: null }, uOpen: { value: 0 }, uFade: { value: 0 }, uPR: { value: 1 }, uF: { value: 1 }, uA: { value: 1 } };
  const mat = new THREE.ShaderMaterial({ glslVersion: G3, uniforms: U, depthTest: false, depthWrite: false, vertexShader: VS, fragmentShader: HEAD + `
uniform sampler2D tGas, uIn, tP; uniform float uTc, uEx; uniform vec2 uRes, uCen; uniform float uK, uR, uV, uQ, uAz, uT, uShift, uLine, uGain, uSky, uTint, uOut, uOpen, uFade, uF, uA, uPR; uniform vec3 uE, uHot, uMid, uCool; uniform mat3 uC; out vec4 o;
const float NC=${NC}., NR=${NR}., DP=${DP};
const float PI = 3.14159265359, RI = 2.5, RO = 15., LV = 1.791759469, H = .0065, PER = 26., SPIN = 1.75, BC = 2.598076211;
float h1(vec3 p){ p=fract(p*vec3(.1031,.1030,.0973)); p+=dot(p,p.yxz+33.33); return fract((p.x+p.y)*p.z); }
vec3 h3(vec3 p){ return vec3(h1(p),h1(p+17.3),h1(p+41.7)); }
vec3 bb(float g){ return g<1. ? mix(vec3(1.,.36,.12),vec3(1.,.93,.84),smoothstep(.45,1.,g)) : mix(vec3(1.,.93,.84),vec3(.55,.72,1.),smoothstep(1.,2.6,g)); }
vec3 sky(vec3 d,vec3 dx,vec3 dy,float g){ // few stars, always small and round on the screen, as in the opening
  float aa=dot(dx,dx), bb_=dot(dx,dy), cc=dot(dy,dy), de=max(aa*cc-bb_*bb_,1e-22), ft=sqrt(max(aa,cc)); vec3 c=vec3(0.);
  for(int L=0;L<3;L++){ float s=L==0?17.:L==1?36.:74.; vec3 i=floor(d*s), r=h3(i+float(L)*91.); float m=smoothstep(.962,1.,r.x); if(m<=0.) continue; vec3 e=d-normalize(i+.25+.5*r); float ex=dot(e,dx), ey=dot(e,dy); vec2 q=vec2(cc*ex-bb_*ey,aa*ey-bb_*ex)/de; float R=uPR*(.55+.75*m*m*(L==0?1.:.6)); if(dot(e,e)<.02) c+=mix(vec3(1.,.82,.66),vec3(.76,.86,1.),r.y)*m*exp(-dot(q,q)/(R*R))*(1.-smoothstep(.02,.16,ft*s))*(L==0?1.:.6); }
  return c*.5*mix(vec3(1.),bb(g)*1.1,.7*uShift)*pow(clamp(g,.05,6.),1.6*uShift); }
// The opening's gas(), word for word, but for the last lines: seen from close by, finer strands take over where its picture runs out of pixels
vec4 near(vec2 uv, vec2 a, vec2 b, float k){ vec2 f=uv*k; f.y=abs(fract(f.y*.5)*2.-1.); return textureGrad(tGas,f,a*k,b*k); }
void gas(float r, float phi, vec2 g1, vec2 g2, out vec3 S, out float tau) {
    float om = SPIN * inversesqrt(r * r * r), dom = -1.5 * om / r, ph = uT / PER;
    float f1 = fract(ph), f2 = fract(ph + 0.5), w = abs(2.0 * f1 - 1.0), t1 = (f1 - 0.5) * PER, t2 = (f2 - 0.5) * PER;
    float v = log(r / RI) / LV; vec2 k = vec2(1.0 / 6.2831853, 1.0 / (r * LV));
    vec2 ua = vec2((phi - om * t1) * k.x, v), ub = vec2((phi - om * t2) * k.x + 0.37, v);
    vec2 a1 = vec2((g1.y - dom * t1 * g1.x) * k.x, g1.x * k.y), a2 = vec2((g2.y - dom * t1 * g2.x) * k.x, g2.x * k.y), b1 = vec2((g1.y - dom * t2 * g1.x) * k.x, g1.x * k.y), b2 = vec2((g2.y - dom * t2 * g2.x) * k.x, g2.x * k.y);
    vec4 a = textureGrad(tGas, ua, a1, a2), b = textureGrad(tGas, ub, b1, b2);
    vec4 n = mix(a, b, w); n = 0.5 + (n - 0.5) * inversesqrt(w * w + (1.0 - w) * (1.0 - w));
    vec2 tx = vec2(textureSize(tGas, 0)); float mag = -log2(max(max(length(a1 * tx), length(a2 * tx)), 1e-5)), m1 = clamp(mag + .6, 0., 1.), m2 = clamp(mag - 1.6, 0., 1.);
    if (m1 > 0.) { vec4 d = mix(near(ua + .31, a1, a2, 5.), near(ub + .31, b1, b2, 5.), w); n.xz += (d.xz - .5) * vec2(.42, .62) * m1; n.y += (d.y - .5) * .16 * m1; }
    if (m2 > 0.) { vec4 d = mix(near(ua + .13, a1, a2, 23.), near(ub + .13, b1, b2, 23.), w); n.xz += (d.xz - .5) * vec2(.26, .40) * m2; }
    float calm = 1.0 - smoothstep(3.0, 4.5, r);
    if (calm > 0.0) { vec4 e = textureGrad(tGas, vec2(0.137, v), vec2(0.0, g1.x * k.y), vec2(0.0, g2.x * k.y)); n.xz = mix(n.xz, e.xz, 0.9 * calm); n.y = mix(n.y, 0.5 * e.y + 0.32, 0.72 * calm); }
    float fp = length(vec2(g1.x, g2.x));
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
void main(){
  vec2 s=(gl_FragCoord.xy-uCen)*uK, v=gl_FragCoord.xy/uRes*2.-1.; vec3 n=normalize(uC*vec3(s,-1.)), e=uE; float ct=dot(n,e), sn=max(sqrt(max(1.-ct*ct,0.)),1e-4); vec3 t=(n-e*ct)/sn;
  float Ei=uQ*(1.+uV*ct);                                          // energy far away of the light we see with energy 1
  vec2 P[4]; float A[4], G[4], B[4]; int N=0; for(int i=0;i<4;i++){ P[i]=vec2(0.); A[i]=0.; G[i]=1.; B[i]=0.; }
  bool esc=false,hit=false,beyond=Ei<=0.; vec3 dir=n; float u=1./uR, p=-uQ*(ct+uV)/(uR*sn), b=inversesqrt(max(p*p+u*u-u*u*u,1e-7)), psi=0.;
  if(!beyond){ // the path of this ray, from the table worked out for this frame: u and its slope by angle travelled, for rays by their angle from the hole's edge
    float th=acos(clamp(ct,-1.,1.)), dl=th-uTc; hit=dl>0.; float sp=hit?PI-uTc:uTc, x=log(1.+abs(dl)/max(sp,1e-5)*uEx)/log(1.+uEx)*(NC-1.); float c0=clamp(floor(x),0.,NC-2.), fx=clamp(x-c0,0.,1.); int o0=hit?int(NC):0, ci=int(c0); int cN=int(NC)-1;
    ivec4 cx=ivec4(max(ci-1,0),ci,min(ci+1,cN),min(ci+2,cN))+o0; float f2=fx*fx, f3=f2*fx; vec4 w=vec4(-.5*fx+f2-.5*f3,1.-2.5*f2+1.5*f3,.5*fx+2.*f2-1.5*f3,-.5*f2+.5*f3); if(ci==0){ w.y+=2.*w.x; w.z-=w.x; w.x=0.; }
    esc=!hit; if(esc) psi=dot(w,vec4(texelFetch(tP,ivec2(cx.x,0),0).x,texelFetch(tP,ivec2(cx.y,0),0).x,texelFetch(tP,ivec2(cx.z,0),0).x,texelFetch(tP,ivec2(cx.w,0),0).x)); float lim=esc?psi:14.;
    float ps=atan(-e.y,t.y); if(ps<=0.) ps+=PI;
    for(int i=0;i<4;i++){ if(ps>=lim||ps>=DP*(NR-2.)) break; float y=ps/DP, r0=min(floor(y),NR-3.), k=y-r0, k2=k*k, k3=k2*k; int ri=int(r0)+1; vec4 hb=vec4(2.*k3-3.*k2+1.,(k3-2.*k2+k)*DP,3.*k2-2.*k3,(k3-k2)*DP);
      float uu=0.; for(int c=0;c<4;c++){ vec2 a=texelFetch(tP,ivec2(cx[c],ri),0).xy, q=texelFetch(tP,ivec2(cx[c],ri+1),0).xy; uu+=w[c]*dot(hb,vec4(a,q)); }
      if(uu>1./(RO*1.3)&&uu<1./(RI*.8)){ float r=1./uu; vec3 q=e*cos(ps)+t*sin(ps), dq=-e*sin(ps)+t*cos(ps); P[N]=q.xz*r; A[N]=r/(b*sqrt(dq.y*dq.y+H*H)); float Lz=b*Ei*dot(cross(vec3(0.,1.,0.),q),-dq); G[N]=1./max((Ei-sqrt(.5/(r*r*r))*Lz)/sqrt(1.-1.5/r),.05); B[N]=smoothstep(0.,.35,abs(r-uR)+abs(ps)*uR*.6); N++; }
      ps+=PI; } }
  // how far one pixel reaches on the disc, for each time the light met it
  vec2 X[4], Y[4]; for(int i=0;i<4;i++){ X[i]=dFdx(P[i]); Y[i]=dFdy(P[i]); } float db=max(fwidth(b),1e-5); dir=e*cos(psi)+t*sin(psi); { float ca=cos(uAz), sa=sin(uAz); dir=vec3(ca*dir.x-sa*dir.z,dir.y,sa*dir.x+ca*dir.z); } vec3 dX=dFdx(dir), dY=dFdy(dir);
  if(beyond){ // from the far side of the solution: a disc that opens ahead
    float be=max(uV,1.0001), th=acos(clamp(-ct,-1.,1.)), td=acos(clamp(1./be,-1.,1.)), x=clamp(th/td,0.,1.); vec2 c0=vec2(dot(-e,uC[0]),dot(-e,uC[1]))/max(dot(-e,-uC[2]),.05)/uF/vec2(uA,1.); vec2 q=(v-c0); float S=mix(1./max(tan(min(td,1.45))/uF,.02),1.,uOpen); float rim=pow(x,9.); vec2 w=(c0*uOpen+q*S*(1.+1.6*rim*(1.-uOpen)))*.5+.5; w=abs(w); w=1.-abs(1.-w);
    vec3 z=texture(uIn,w).rgb; z=z*(1.-.75*pow(x,3.)*(1.-uOpen))+mix(uHot,vec3(1.),.5)*pow(x,60.)*.55*(1.-uOpen)+uMid*exp(-x*x*3.)*.6*uFade; o=vec4(z*mix(1.5,1.,uOpen),1.); return; }
  vec3 col=vec3(0.); float acc=0.;
  for(int i=0;i<4;i++){ if(A[i]<=0.) continue; vec2 q=P[i]; float r=length(q); if(r<RI||r>RO) continue; float cap=.7; vec2 a=X[i]*min(1.,cap*r/max(length(X[i]),1e-6)), c=Y[i]*min(1.,cap*r/max(length(Y[i]),1e-6));
    vec2 g1=vec2(dot(q,a)/r,(q.x*a.y-q.y*a.x)/(r*r)), g2=vec2(dot(q,c)/r,(q.x*c.y-q.y*c.x)/(r*r)); float big=max(length(X[i]),length(Y[i]))/r; vec3 S; float tau; gas(r,atan(q.y,q.x)+uAz,g1,g2,S,tau);
    if(uTint>0.){ float m=max(S.r,max(S.g,S.b)); S=mix(S,(mix(vec3(.10,.36,1.),vec3(1.,.42,.09),smoothstep(-.18,.18,q.y/r))+.22*smoothstep(.7,2.6,m))*m,uTint); }
    float g=clamp(G[i],.3,3.); S*=mix(vec3(1.),pow(g,1.5)*mix(vec3(1.),bb(g),.3),uShift);
    float al=(1.-exp(-tau*A[i]))*B[i]*(1.-smoothstep(.5,1.6,big)); col+=(1.-acc)*al*S; acc+=(1.-acc)*al; acc=1.-(1.-acc)*(1.-smoothstep(.08,.55,acc)); }
  float lw=max(.0085,1.1*db), le=(b-BC-.012)/lw; if(uR>1.6&&ct<0.) col+=(1.-acc)*uLine*mix(uMid,uHot,.5)*(.0085/lw)*exp(-le*le);
  if(esc&&acc<.995) col+=(1.-acc)*sky(dir,dX,dY,1./max(Ei,.04))*uSky;
  o=vec4(col*uGain,1.);
}` });
  const scene = quad(mat), X = new THREE.Vector3(), Y = new THREE.Vector3(), Z = new THREE.Vector3();
  const ss = (a, b, x) => { x = Math.max(0, Math.min(1, (x - a) / (b - a))); return x * x * (3 - 2 * x); }, mix = (a, b, k) => a + (b - a) * k;
  const S0 = { x: 0, y: 0, k: .2275, el: .085, az: .6, roll: -.13, T: 0 }; // the opening's own view, if it can't be asked: centre in half-heights, slope at half a height
  return { U, scene, cam, gas: gas.texture,
    // p: 0 the opening's own picture .. 0.55 the horizon .. 1 the centre. V: what the opening shows right now
    pose(p, t, w, h, V, lean) {
      V = V || S0; const HZ = .55, k = Math.min(1, p / HZ); let R; if (p < HZ) R = Math.pow(28, 1 - (k * k * .45 + k * .55)); else R = Math.pow(1 - (p - HZ) / (1 - HZ), 1.6) * .985 + .015; if (p < HZ) R = Math.max(R, 1.0005);
      const go = ss(0, .55, k), be = Math.sqrt(1 / R), vel = R <= 1.001 || go >= 1 ? be : be * go; U.uR.value = R; U.uV.value = vel;  U.uQ.value = go >= 1 || R <= 1.001 ? 1 : Math.sqrt((1 - 1 / R) / (1 - vel * vel));
      paths(R, vel, U.uQ.value); const el = mix(V.el, mix(.17, .30, ss(.1, .5, p)), ss(.02, .30, p)), az = V.az + p * p * 2.2; U.uAz.value = az; U.uE.value.set(0, Math.sin(el), Math.cos(el));
      const turn = (ss(.30, .52, p) * .20) * (1 - ss(.62, .9, p)), roll = mix(V.roll, 0, ss(.12, .6, p)) + (lean ? lean.x * .05 * ss(.05, .2, p) : 0);
      Z.copy(U.uE.value); X.set(1, 0, 0); Y.set(0, Math.cos(el), -Math.sin(el)); const c = Math.cos(turn), s = Math.sin(turn);
      const nz = Z.clone().multiplyScalar(c).addScaledVector(Y, -s), ny = Y.clone().multiplyScalar(c).addScaledVector(Z, s), cr = Math.cos(roll), sr = Math.sin(roll), nx = X.clone().multiplyScalar(cr).addScaledVector(ny, -sr), yy = ny.clone().multiplyScalar(cr).addScaledVector(X, sr);
      U.uC.value.set(nx.x, yy.x, nz.x, nx.y, yy.y, nz.y, nx.z, yy.z, nz.z);
      const asp = w / h, f1 = mix(.55, .95, ss(.12, .55, p)), f = mix(V.k, asp < 1 ? f1 * mix(1.75, 1.35, ss(.1, .5, p)) : f1, ss(.0, .42, p)), ce = 1 - ss(.0, .30, p);
      U.uF.value = f; U.uA.value = asp; U.uRes.value.set(w, h); U.uK.value = 2 * f / h; U.uCen.value.set(w / 2 + V.x * h / 2 * ce, h / 2 + V.y * h / 2 * ce);
      U.uShift.value = .55 * ss(.12, .5, p); U.uLine.value = 1 - ss(1 / 3.2, 1 / 1.9, 1 / R); U.uSky.value = 1; U.uT.value = V.T + 400 + t; U.uOpen.value = ss(.82, .995, p); U.uFade.value = 1 - ss(.56, .74, p); U.uGain.value = 1.5 * (1 - .32 * ss(.12, .36, p)) * (1 - .9 * ss(.9, 1, p));
      if (V.hot) { U.uHot.value.set(...V.hot); U.uMid.value.set(...V.mid); U.uCool.value.set(...V.cool); U.uTint.value = V.tint; U.uOut.value = V.disc; }
      return R; } };
};
