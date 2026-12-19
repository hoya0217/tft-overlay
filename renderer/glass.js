/* 리퀴드 글래스: 창 뒤 화면을 받아 흐리고, 둥근 유리판(가장자리 굴절 · 채도 · 매트한 색 · 빛 테두리 · 그림자)을 직접 그린다.
   계산식과 수치는 BotDock(GlassLab)의 Liquid 셰이더를 따랐다. Windows 흐림을 쓰지 않으므로 네모 흔적이 없다. */
(() => {
  const INSET = 36;      // 유리판 바깥 여백(그림자가 그려지는 곳), CSS px
  const RADIUS = 32;     // 모서리 반경
  const SOFT_DIV = 5;    // 흐린 그림은 1/6 크기에서 만든다
  const FPS = 12;       // 뒤 화면을 받아 오는 횟수(초당). 흐린 배경이라 낮아도 티가 안 난다

  const canvas = document.getElementById('glass');
  const gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false, powerPreference: 'low-power' });
  const fail = (why) => { document.body.classList.add('noglass'); console.warn('유리 효과를 쓸 수 없어 매트 배경으로 표시:', why); };
  if (!gl) { fail('WebGL 없음'); return; }

  const VERT = 'attribute vec2 p; varying vec2 uv; void main(){ uv = vec2(p.x*.5+.5, .5-p.y*.5); gl_Position = vec4(p,0.,1.); }';
  // 줄이기: 목적지 한 점이 덮는 넓이를 4x4로 고르게 평균 낸다 (듬성듬성 집으면 자글자글한 무늬가 생긴다)
  const DOWN = `precision mediump float; varying vec2 uv; uniform sampler2D src; uniform vec4 rect; uniform vec2 px;
    void main(){ vec2 base = rect.xy + uv*rect.zw; vec4 acc = vec4(0.);
      for (int i=0;i<4;i++) for (int j=0;j<4;j++){ vec2 q = base + (vec2(float(i),float(j)) - 1.5)*.25*px; acc += texture2D(src, clamp(q, vec2(0.002), vec2(0.998))); }
      gl_FragColor = acc/16.; }`;
  // 가로/세로 분리 가우시안: 한 점씩 촘촘하게 ±12
  const BLUR = `precision mediump float; varying vec2 uv; uniform sampler2D src; uniform vec2 dir;
    void main(){ vec4 acc = vec4(0.); float sum = 0.;
      for (int i=-12;i<=12;i++){ float k = float(i); float w = exp(-k*k/50.); vec2 q = clamp(uv + dir*k, vec2(0.002), vec2(0.998)); acc += texture2D(src, vec2(q.x, 1.-q.y))*w; sum += w; }
      gl_FragColor = acc/sum; }`;
  const GLASS = `precision highp float; varying vec2 uv;
    uniform sampler2D soft; uniform sampler2D sharp; uniform vec2 res; uniform vec4 win; uniform float inset; uniform float radius; uniform float dpr; uniform float live; uniform vec3 tint; uniform float tintA; uniform float solid;
    uniform vec4 blob[4]; uniform float blobN; // 물방울 모드: 원 여러 개(x, y, 반지름, 붙는 정도)를 매끈하게 이어 붙인다
    float smin(float a, float b, float k){ float h = clamp(.5 + .5*(b-a)/k, 0., 1.); return mix(b, a, h) - k*h*(1.-h); }
    uniform vec4 cap; uniform float capR; // 한쪽으로 길게 늘어난 몸통 (선분 a→b 둘레의 알약 모양)
    float blobSdf(vec2 p){ float d = 1e5; for (int i = 0; i < 4; i++) { if (float(i) < blobN) { d = smin(d, length(p - blob[i].xy) - blob[i].z, blob[i].w); } }
      if (capR > .5) { vec2 pa = p - cap.xy, ba = cap.zw - cap.xy; float hh = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-4), 0., 1.); d = smin(d, length(pa - ba*hh) - capR, 16.); }
      return d; }
    float box(vec2 p, vec2 c, vec2 h, float r){ vec2 q = abs(p-c)-h+r; return min(max(q.x,q.y),0.) + length(max(q,0.)) - r; }
    vec3 softAt(vec2 p){ vec2 q = clamp(p/res, vec2(0.004), vec2(0.996)); return texture2D(soft, vec2(q.x, 1.-q.y)).rgb; }
    vec3 sharpAt(vec2 p){ vec2 q = win.xy + clamp(p/res, vec2(0.), vec2(1.))*win.zw; return texture2D(sharp, clamp(q, vec2(0.002), vec2(0.998))).rgb; }
    float sat(float v){ return clamp(v,0.,1.); }
    void main(){
      vec2 p = uv*res; vec2 c = res*.5; vec2 h = res*.5 - inset;
      bool drop = blobN > .5;
      float f = drop ? blobSdf(p) : box(p, c, h, radius);
      float A = sat(.5 - f*dpr);
      // 그림자: 아래로 9px 내린 모양, 46px에 걸쳐 세제곱으로 옅어진다
      float fs = drop ? blobSdf(p - vec2(0., 7.)) : box(p - vec2(0., 9.), c, h, radius);
      float sh = sat(1. - (fs + 10.)/46.); sh = sh*sh*sh*.36*(1.-A);
      if (A <= 0.) { gl_FragColor = vec4(0., 0., 0., sh); return; }
      vec2 qq = abs(p-c)-h+radius; vec2 sg = sign(p-c);
      vec2 n = (qq.x>0. && qq.y>0.) ? normalize(qq)*sg : (qq.x>qq.y ? vec2(sg.x,0.) : vec2(0.,sg.y));
      if (drop) { vec2 e = vec2(1., 0.); n = normalize(vec2(blobSdf(p+e.xy) - blobSdf(p-e.xy), blobSdf(p+e.yx) - blobSdf(p-e.yx)) + 1e-5); }
      float t = max(-f, 0.);
      // 가장자리 굴절: 볼록한 유리(굴절률 1.45), 폭 27, 세기 2.5, 색 번짐 8%
      float bz = drop ? 17. : 27.; float x = sat(1. - t/bz);
      float si = x*x*.985; float bend = tan(asin(si) - asin(si/1.45));
      vec2 off = -n*bend*bz*2.5;
      vec3 cs = vec3(sharpAt(p+off*.92).r, sharpAt(p+off).g, sharpAt(p+off*1.08).b);
      vec3 cb = vec3(softAt(p+off*.92).r, softAt(p+off).g, softAt(p+off*1.08).b);
      vec3 col = mix(cb, cs, pow(x,9.)*.25);
      if (live < .5) col = vec3(.2,.2,.23);
      if (solid > .5 && !drop) {
        // 메탈 테마: 뒤 화면이 전혀 비치지 않는 불투명한 먹색 바탕. 가장자리에 가는 빛 테두리만 둔다
        vec3 mc = vec3(.105,.108,.120) + .05 * sat(1.2 - t) * sat(t*2. + .35); // 이전 배경이 보이던 짙은 먹색 (순수한 검정이 아니다)
        gl_FragColor = vec4(clamp(mc,0.,1.)*A, A + sh); return;
      }
      float lum = dot(col, vec3(.3,.59,.11));
      col = mix(vec3(lum), col, 1.35);                       // 채도
      col += .045 * sat(1. - (p.y - inset)/(res.y - 2.*inset)); // 위쪽에 맺히는 빛
      float al = tintA; al += .17*sat(lum)*(1.-al); al *= 1. - .12*x*x;
      col = mix(col, tint, al);                                      // 테마 색으로 옅게 물들인다
      // 빛 테두리: 왼쪽 위에서 빛이 오고, 맞은편에 0.45배로 한 번 더 맺힌다
      vec2 rel = drop ? n*.9 : clamp((p-c)/h, -1.2, 1.2);
      vec2 L = vec2(-.55,-.835);
      float s = dot(n,L), q = dot(rel, vec2(-.62,-.62));
      float hl = sat(s*1.25)*smoothstep(-.25,1.15,q) + .45*sat(-s*1.25)*smoothstep(-.15,1.15,-q);
      float edge = sat(1.15 - t)*sat(t*2. + .35);
      vec3 glint = mix(vec3(1.), clamp(col*1.5+.42,0.,1.), .6);
      float x2 = x*x, x4 = x2*x2;
      col *= 1. - .16*.35*x4;
      col = 1. - (1.-clamp(col,0.,1.))*(1.-glint*sat(edge*(.15 + .70*hl) + x4*x2*.26*.35*hl));
      gl_FragColor = vec4(clamp(col,0.,1.)*A, A + sh);
    }`;

  function prog(fs) {
    const mk = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
    const p = gl.createProgram(); gl.attachShader(p, mk(gl.VERTEX_SHADER, VERT)); gl.attachShader(p, mk(gl.FRAGMENT_SHADER, fs)); gl.bindAttribLocation(p, 0, 'p'); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const u = {}; const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) { const info = gl.getActiveUniform(p, i); u[info.name] = gl.getUniformLocation(p, info.name); }
    return { p, u };
  }
  function tex() { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v); return t; }

  let down, blur, glass;
  try { down = prog(DOWN); blur = prog(BLUR); glass = prog(GLASS); } catch (e) { fail(e.message); return; }
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  const video = document.createElement('video'); video.muted = true; video.playsInline = true;
  const sharpTex = tex();
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([40, 40, 46, 255]));
  const fbo = [0, 1].map(() => ({ t: tex(), f: gl.createFramebuffer(), w: 0, h: 0 }));
  let place = null; let live = false; let cssW = 0; let cssH = 0; let dpr = 1;

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 1.25);
    cssW = window.innerWidth; cssH = window.innerHeight;
    const w = Math.max(2, Math.round(cssW * dpr)); const h = Math.max(2, Math.round(cssH * dpr));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    const sw = Math.max(2, Math.round(cssW / SOFT_DIV)); const shh = Math.max(2, Math.round(cssH / SOFT_DIV));
    for (const b of fbo) {
      if (b.w === sw && b.h === shh) continue;
      b.w = sw; b.h = shh;
      gl.bindTexture(gl.TEXTURE_2D, b.t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, sw, shh, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, b.f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, b.t, 0);
    }
  }
  // 창이 화면(캡처된 그림) 안에서 차지하는 자리 (0~1)
  function winRect() {
    if (!place) return [0, 0, 1, 1];
    const d = place.display; const w = place.win;
    return [(w.x - d.x) / d.width, (w.y - d.y) / d.height, w.width / d.width, w.height / d.height];
  }
  const isSolid = () => document.body.dataset.theme === 'metal' && !document.body.classList.contains('mode-bar');
  function draw() {
    if (document.hidden) return;
    resize();
    const wr = winRect();
    if (live && video.readyState >= 2 && !isSolid()) {
      gl.bindTexture(gl.TEXTURE_2D, sharpTex);
      try { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video); } catch (e) { live = false; }
    }
    // 흐린 그림: 줄이기 → 가로 → 세로 → 가로 → 세로 (두 번 돌려 매끈하게). 뒤가 비치지 않는 메탈 테마에서는 쓰지 않으므로 건너뛴다
    const A = fbo[0], B = fbo[1];
    if (!isSolid()) {
    gl.disable(gl.BLEND); gl.activeTexture(gl.TEXTURE0); gl.viewport(0, 0, A.w, A.h);
    gl.useProgram(down.p); gl.uniform1i(down.u.src, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, A.f); gl.bindTexture(gl.TEXTURE_2D, sharpTex);
    gl.uniform4f(down.u.rect, wr[0], wr[1], wr[2], wr[3]); gl.uniform2f(down.u.px, wr[2] / A.w, wr[3] / A.h);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.useProgram(blur.p); gl.uniform1i(blur.u.src, 0);
    for (let i = 0; i < 2; i++) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, B.f); gl.bindTexture(gl.TEXTURE_2D, A.t); gl.uniform2f(blur.u.dir, 1 / A.w, 0); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.bindFramebuffer(gl.FRAMEBUFFER, A.f); gl.bindTexture(gl.TEXTURE_2D, B.t); gl.uniform2f(blur.u.dir, 0, 1 / A.h); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    }
    // 유리판
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(glass.p);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, fbo[0].t); gl.uniform1i(glass.u.soft, 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, sharpTex); gl.uniform1i(glass.u.sharp, 1);
    gl.uniform2f(glass.u.res, cssW, cssH); gl.uniform4f(glass.u.win, wr[0], wr[1], wr[2], wr[3]);
    gl.uniform1f(glass.u.inset, INSET); gl.uniform1f(glass.u.radius, Math.min(document.body.classList.contains("mode-bar") ? 999 : document.body.dataset.theme === "metal" ? 16 : RADIUS, (Math.min(cssW, cssH) - 2 * INSET) / 2)); gl.uniform1f(glass.u.dpr, dpr); gl.uniform1f(glass.u.live, live ? 1 : 0);
    const TINT = TINTS[document.body.dataset.theme] || TINTS.glass;
    gl.uniform3f(glass.u.tint, TINT[0], TINT[1], TINT[2]); gl.uniform1f(glass.u.tintA, blobs ? 0.16 : TINT[3]);
    gl.uniform1f(glass.u.solid, document.body.dataset.theme === 'metal' && !document.body.classList.contains('mode-bar') ? 1 : 0);
    const flat = new Float32Array(16); const nb = blobs ? Math.min(4, blobs.length) : 0;
    for (let i = 0; i < nb; i++) flat.set(blobs[i], i * 4);
    gl.uniform4fv(gl.getUniformLocation(glass.p, "blob"), flat); gl.uniform1f(glass.u.blobN, nb);
    gl.uniform4f(glass.u.cap, capsule ? capsule[0] : 0, capsule ? capsule[1] : 0, capsule ? capsule[2] : 0, capsule ? capsule[3] : 0); gl.uniform1f(glass.u.capR, blobs && capsule ? capsule[4] : 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  // 유리를 물들이는 색 [r, g, b, 진하기]: 옅은 먹빛
  const TINTS = { glass: [0.10, 0.10, 0.115, 0.2], metal: [0.03, 0.032, 0.04, 0.7] }; // 메탈: 판이 돋보이게 뒤를 더 어둡게
  let capsule = null; // 물방울이 한쪽으로 늘어난 몸통 [ax, ay, bx, by, r]
  let blobs = null; // 물방울 모드일 때의 원들 [[x, y, r, k], ...]. null이면 평소의 둥근 유리판
  let pending = false;
  const request = () => { if (pending) return; pending = true; requestAnimationFrame(() => { pending = false; draw(); }); };
  window.addEventListener('resize', request);
  window.api.onPlace((p) => { if (p) { place = p; request(); } });
  document.addEventListener('visibilitychange', request);
  draw();

  let stream = null; let starting = false;
  const stopCapture = () => { if (stream) { stream.getTracks().forEach((t) => t.stop()); stream = null; } video.srcObject = null; live = false; request(); };
  const startCapture = async () => {
    if (stream || starting) return; starting = true;
    try {
      const src = await window.api.glassSource();
      place = src.place;
      if (!src.id) throw new Error('화면을 찾지 못함');
      stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId: src.id, maxWidth: 960, maxHeight: 960, maxFrameRate: FPS } } });
      video.srcObject = stream; await video.play();
      live = true;
      // 화면에 새 장면이 들어올 때만 다시 그린다
      // 뒤가 거의 안 비치는 메탈 테마의 큰 판은 뒤 화면을 초당 6번만 새로 그린다 (물방울 · 글래스 테마는 그대로)
      let lastTick = 0;
      const tick = (now) => {
        if (!stream) return; // 캡처를 끈 뒤에는 멈춘다
        if (now - lastTick >= 60) { lastTick = now; request(); }
        video.requestVideoFrameCallback(tick);
      };
      video.requestVideoFrameCallback(tick);
      request();
    } catch (e) { live = false; request(); console.warn('뒤 화면을 받지 못해 단색 유리로 표시:', e.message); }
    starting = false;
    if (isSolid()) stopCapture(); // 켜는 사이에 메탈로 바뀌었으면 바로 끈다
  };
  const syncCapture = () => { if (isSolid()) { if (stream) stopCapture(); } else startCapture(); };
  new MutationObserver(syncCapture).observe(document.body, { attributes: true, attributeFilter: ['data-theme'] }); // 테마가 바뀔 때만 (마우스를 올릴 때마다 바뀌는 class에는 반응하지 않는다)
  syncCapture(); request();
  window.__glass = { draw, request, setBlobs: (b, c) => { blobs = b && b.length ? b : null; capsule = blobs && c ? c : null; request(); }, state: () => ({ live, w: video.videoWidth, h: video.videoHeight, place }) };
})();
