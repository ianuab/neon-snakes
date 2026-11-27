// =====================================================================
//  client.js — Frontend: envía hacia dónde quieres ir y dibuja lo que
//  manda el servidor (con interpolación para que se vea fluido a 60 fps).
// =====================================================================
(() => {
  const socket = io();
  const $ = (id) => document.getElementById(id);

  const canvas = $('juego');
  const ctx = canvas.getContext('2d');
  const mini = $('minimapa');
  const mctx = mini.getContext('2d');

  const TICK = 50; // debe coincidir con el servidor
  const esTactil = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
  if (esTactil) document.body.classList.add('tactil');
  $('ayuda-controles').textContent = esTactil
    ? 'Pon el pulgar en cualquier sitio y arrástralo (joystick) · ⚡ para turbo'
    : 'Mueve el ratón para girar · clic o espacio para turbo';

  // ------------------------------------------------------------ estado
  let radioMapa = 1600;
  const orbes = new Map();          // id → [id, x, y, valor, tono]
  let miId = null;
  let vivo = false;
  let anterior = null, actual = null, tRecibido = 0;
  const particulas = [];
  const cam = { x: 0, y: 0, zoom: 1 };
  let W = 0, H = 0, DPR = 1;

  let anguloObjetivo = 0;
  let turbo = false;

  // ---------------------------------------------- pantalla de inicio
  const TONOS = [190, 320, 130, 50, 270, 15];
  let tono = TONOS[Math.floor(Math.random() * TONOS.length)];
  const cont = $('colores');
  for (const t of TONOS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'color' + (t === tono ? ' activo' : '');
    b.style.background = `hsl(${t},100%,60%)`;
    b.style.boxShadow = `0 0 14px hsl(${t},100%,60%)`;
    b.onclick = () => {
      tono = t;
      cont.querySelectorAll('.color').forEach((x) => x.classList.remove('activo'));
      b.classList.add('activo');
    };
    cont.appendChild(b);
  }
  try { $('nombre').value = localStorage.getItem('ns-nombre') || ''; } catch (_) {}

  function entrar() {
    const nombre = $('nombre').value.trim();
    try { localStorage.setItem('ns-nombre', nombre); } catch (_) {}
    socket.emit('entrar', { nombre, color: tono });
  }
  $('form-inicio').addEventListener('submit', (e) => { e.preventDefault(); entrar(); });
  $('boton-revivir').addEventListener('click', entrar);

  function mostrar(id) {
    for (const p of ['inicio', 'muerte']) $(p).classList.toggle('oculto', p !== id);
    $('hud').classList.toggle('oculto', id !== null);
  }

  // ---------------------------------------------------------- red
  socket.on('connect', () => {
    $('aviso-conexion').classList.add('oculto');
    if (miId && miId !== socket.id) { miId = null; vivo = false; mostrar('inicio'); }
  });
  socket.on('disconnect', () => $('aviso-conexion').classList.remove('oculto'));

  socket.on('init', (d) => {
    radioMapa = d.radio;
    orbes.clear();
    for (const o of d.orbes) orbes.set(o[0], o);
  });

  socket.on('bienvenida', (d) => {
    miId = d.miId;
    vivo = true;
    mostrar(null);
  });

  socket.on('error_juego', (d) => { document.querySelector('#inicio .sub').textContent = d.msg; });

  socket.on('estado', (d) => {
    for (const o of d.a) orbes.set(o[0], o);
    for (const id of d.r) orbes.delete(id);

    const nuevo = { lista: d.s, mapa: new Map(d.s.map((s) => [s[0], s])) };
    // Serpientes que han desaparecido → explosión de partículas
    if (actual) for (const s of actual.lista) if (!nuevo.mapa.has(s[0])) explotar(s);

    anterior = actual;
    actual = nuevo;
    tRecibido = performance.now();
  });

  socket.on('muerto', (d) => {
    vivo = false;
    $('muerte-longitud').textContent = d.longitud;
    $('muerte-texto').textContent = d.asesino ? `Te ha eliminado ${d.asesino}` : 'Te has chocado con el borde del mapa';
    setTimeout(() => { if (!vivo) mostrar('muerte'); }, 900);
  });

  // Feed de eliminaciones: "⚡ Ian ha eliminado a Neo" durante 3 s, máx. 3 a la vez
  socket.on('eliminacion', (d) => {
    const feed = $('feed');
    const div = document.createElement('div');
    div.className = 'aviso-kill';
    const b = document.createElement('b');
    b.textContent = d.asesino;
    const i = document.createElement('i');
    i.textContent = d.victima;
    div.append('⚡ ', b, ' ha eliminado a ', i);
    feed.appendChild(div);
    while (feed.children.length > 3) feed.firstChild.remove();
    setTimeout(() => div.remove(), 3000);
  });

  socket.on('ranking', (lista) => {
    const ol = $('ranking-lista');
    ol.innerHTML = '';
    for (const r of lista) {
      const li = document.createElement('li');
      if (r.id === miId) li.className = 'yo';
      li.style.color = `hsl(${r.tono},100%,${r.id === miId ? 75 : 68}%)`;
      const n = document.createElement('span');
      n.className = 'n';
      n.textContent = r.nombre;
      const l = document.createElement('span');
      l.textContent = r.longitud;
      li.append(n, l);
      ol.appendChild(li);
    }
  });

  // ---------------------------------------------------------- input
  function apuntar(x, y) { anguloObjetivo = Math.atan2(y - H / 2, x - W / 2); }

  window.addEventListener('mousemove', (e) => apuntar(e.clientX, e.clientY));
  canvas.addEventListener('mousedown', (e) => { if (e.button === 0) turbo = true; });
  window.addEventListener('mouseup', () => { turbo = false; });
  window.addEventListener('keydown', (e) => { if (e.code === 'Space' && vivo) { turbo = true; e.preventDefault(); } });
  window.addEventListener('keyup', (e) => { if (e.code === 'Space') turbo = false; });

  // --- Joystick virtual (móvil): aparece donde pones el pulgar y apuntas arrastrando
  const joy = $('joystick'), palanca = $('joystick-palanca');
  const JOY_RADIO = 55;                 // px que puede desplazarse la palanca
  let joyId = null, joyX = 0, joyY = 0;

  function moverJoystick(x, y) {
    let dx = x - joyX, dy = y - joyY;
    const d = Math.hypot(dx, dy);
    if (d > 8) anguloObjetivo = Math.atan2(dy, dx); // zona muerta: no cambia de rumbo por temblores
    if (d > JOY_RADIO) { dx = (dx / d) * JOY_RADIO; dy = (dy / d) * JOY_RADIO; }
    palanca.style.transform = `translate(${dx}px, ${dy}px)`;
  }
  canvas.addEventListener('touchstart', (e) => {
    e.preventDefault();
    if (joyId !== null) return;
    const t = e.changedTouches[0];
    joyId = t.identifier; joyX = t.clientX; joyY = t.clientY;
    joy.style.left = joyX + 'px';
    joy.style.top = joyY + 'px';
    palanca.style.transform = 'translate(0px, 0px)';
    joy.classList.add('activo');
  }, { passive: false });
  canvas.addEventListener('touchmove', (e) => {
    e.preventDefault();
    for (const t of e.changedTouches) if (t.identifier === joyId) moverJoystick(t.clientX, t.clientY);
  }, { passive: false });
  const soltarJoystick = (e) => {
    for (const t of e.changedTouches) {
      if (t.identifier === joyId) { joyId = null; joy.classList.remove('activo'); }
    }
  };
  canvas.addEventListener('touchend', soltarJoystick);
  canvas.addEventListener('touchcancel', soltarJoystick);

  const bt = $('boton-turbo');
  const turboOn = (e) => { e.preventDefault(); turbo = true; bt.classList.add('pulsado'); };
  const turboOff = (e) => { e.preventDefault(); turbo = false; bt.classList.remove('pulsado'); };
  bt.addEventListener('touchstart', turboOn, { passive: false });
  bt.addEventListener('touchend', turboOff, { passive: false });
  bt.addEventListener('touchcancel', turboOff, { passive: false });

  // Enviar input como máximo 20 veces/s, solo si cambia (o cada 250 ms)
  let ultimoEnvio = { a: null, b: null, t: 0 };
  setInterval(() => {
    if (!vivo) return;
    const a = Math.round(anguloObjetivo * 100) / 100;
    const ahora = performance.now();
    if (a !== ultimoEnvio.a || turbo !== ultimoEnvio.b || ahora - ultimoEnvio.t > 250) {
      socket.emit('input', { a, b: turbo });
      ultimoEnvio = { a, b: turbo, t: ahora };
    }
  }, TICK);

  // ------------------------------------------------- recursos gráficos
  function redimensionar() {
    DPR = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth;
    H = window.innerHeight;
    canvas.width = Math.round(W * DPR);
    canvas.height = Math.round(H * DPR);
  }
  window.addEventListener('resize', redimensionar);
  redimensionar();

  // Patrón hexagonal del fondo (se dibuja una vez y se repite)
  const patron = (() => {
    const s = 40, h = Math.sqrt(3) * s;
    const c = document.createElement('canvas');
    c.width = 3 * s;
    c.height = 70;
    const g = c.getContext('2d');
    g.scale(1, 70 / h);
    const hex = (cx, cy) => {
      g.beginPath();
      for (let k = 0; k < 6; k++) {
        const a = (Math.PI / 3) * k;
        g[k ? 'lineTo' : 'moveTo'](cx + Math.cos(a) * s, cy + Math.sin(a) * s);
      }
      g.closePath();
      g.stroke();
    };
    g.strokeStyle = 'rgba(80, 120, 255, 0.11)';
    g.lineWidth = 2;
    for (const [x, y] of [[0, 0], [3 * s, 0], [0, h], [3 * s, h], [1.5 * s, h / 2], [1.5 * s, -h / 2], [1.5 * s, 1.5 * h]]) hex(x, y);
    return ctx.createPattern(c, 'repeat');
  })();

  // Sprites de brillo para orbes y partículas (uno por tono, en caché)
  const sprites = new Map();
  function sprite(t) {
    t = (Math.round(t / 10) * 10) % 360;
    let c = sprites.get(t);
    if (c) return c;
    c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, `hsla(${t},100%,94%,1)`);
    gr.addColorStop(0.18, `hsla(${t},100%,66%,0.95)`);
    gr.addColorStop(0.42, `hsla(${t},100%,55%,0.3)`);
    gr.addColorStop(1, `hsla(${t},100%,50%,0)`);
    g.fillStyle = gr;
    g.fillRect(0, 0, 64, 64);
    sprites.set(t, c);
    return c;
  }

  function explotar(s) {
    const pts = s[6], t = s[2];
    for (let i = 0; i < pts.length && particulas.length < 500; i += 4) {
      const a = Math.random() * Math.PI * 2, v = 40 + Math.random() * 160;
      particulas.push({ x: pts[i], y: pts[i + 1], vx: Math.cos(a) * v, vy: Math.sin(a) * v, vida: 1, t, tam: 6 + Math.random() * 10 });
    }
  }

  // ------------------------------------------------------- dibujo
  function interpolar(s, alfa) {
    const p = anterior && anterior.mapa.get(s[0]);
    const pts = s[6];
    if (!p) return pts;
    const q = p[6];
    const out = new Array(pts.length);
    for (let i = 0; i < pts.length; i++) {
      out[i] = i < q.length ? q[i] + (pts[i] - q[i]) * alfa : pts[i];
    }
    return out;
  }

  function dibujarSerpiente(s, pts, esYo) {
    const [, nombre, t, enTurbo, r] = s;
    const n = pts.length / 2;
    if (n < 1) return;

    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(pts[(n - 1) * 2], pts[(n - 1) * 2 + 1]);
    for (let i = n - 2; i >= 0; i--) ctx.lineTo(pts[i * 2], pts[i * 2 + 1]);
    if (n === 1) ctx.lineTo(pts[0] + 0.1, pts[1]);

    // 1) halo de neón (un solo shadowBlur por serpiente → rápido en móvil)
    ctx.shadowColor = `hsl(${t},100%,60%)`;
    ctx.shadowBlur = (enTurbo ? 42 : 20) * DPR;
    ctx.strokeStyle = `hsl(${t},95%,${enTurbo ? 52 : 40}%)`;
    ctx.lineWidth = r * 2;
    ctx.stroke();
    ctx.shadowBlur = 0;

    // 2) cuerpo
    ctx.strokeStyle = `hsl(${t},100%,${enTurbo ? 70 : 60}%)`;
    ctx.lineWidth = r * 1.5;
    ctx.stroke();

    // 3) rayas
    ctx.setLineDash([r * 0.7, r * 1.6]);
    ctx.strokeStyle = `hsla(${t},100%,28%,0.35)`;
    ctx.stroke();
    ctx.setLineDash([]);

    // 4) brillo central
    ctx.strokeStyle = `hsla(${t},100%,90%,0.5)`;
    ctx.lineWidth = r * 0.42;
    ctx.stroke();

    // 5) cabeza + ojos
    const hx = pts[0], hy = pts[1];
    const a = n > 1 ? Math.atan2(hy - pts[3], hx - pts[2]) : 0;
    ctx.fillStyle = `hsl(${t},100%,63%)`;
    ctx.beginPath();
    ctx.arc(hx, hy, r * 1.08, 0, Math.PI * 2);
    ctx.fill();

    const mira = esYo ? anguloObjetivo : a;
    for (const lado of [-1, 1]) {
      const ex = hx + Math.cos(a + lado * 0.7) * r * 0.55;
      const ey = hy + Math.sin(a + lado * 0.7) * r * 0.55;
      ctx.fillStyle = '#fff';
      ctx.beginPath(); ctx.arc(ex, ey, r * 0.42, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#0b0b16';
      ctx.beginPath(); ctx.arc(ex + Math.cos(mira) * r * 0.17, ey + Math.sin(mira) * r * 0.17, r * 0.23, 0, Math.PI * 2); ctx.fill();
    }

    // 6) nombre
    ctx.font = '700 15px "Baloo 2", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = esYo ? 'rgba(255,255,255,0.95)' : 'rgba(255,255,255,0.7)';
    ctx.fillText(nombre, hx, hy - r - 14);
  }

  let tAnterior = performance.now();
  function frame() {
    requestAnimationFrame(frame);
    const ahora = performance.now();
    const dt = Math.min(0.05, (ahora - tAnterior) / 1000);
    tAnterior = ahora;

    // fondo fuera del mapa
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.fillStyle = '#0c0410';
    ctx.fillRect(0, 0, W, H);
    if (!actual) return;

    const alfa = Math.min(1, (ahora - tRecibido) / TICK);

    // Interpolar todas las serpientes
    const serpientes = actual.lista.map((s) => ({ s, pts: interpolar(s, alfa) }));
    const yo = serpientes.find((x) => x.s[0] === miId);

    // --- cámara
    let objetivo = yo;
    if (!objetivo && !vivo && serpientes.length) {
      objetivo = serpientes.reduce((m, x) => (x.s[5] > m.s[5] ? x : m)); // modo espectador: sigue al líder
    }
    const base = Math.min(W, H) / 700;
    if (objetivo) {
      const r = objetivo.s[4];
      const zoomObj = base * Math.max(0.55, Math.min(1.1, 1.15 - (r - 12) / 45));
      cam.zoom += (zoomObj - cam.zoom) * 0.05;
      const k = yo ? 1 : 0.06;
      cam.x += (objetivo.pts[0] - cam.x) * k;
      cam.y += (objetivo.pts[1] - cam.y) * k;
    }
    const z = cam.zoom;
    ctx.setTransform(DPR * z, 0, 0, DPR * z, DPR * (W / 2 - cam.x * z), DPR * (H / 2 - cam.y * z));

    // límites de la vista (para no dibujar lo que no se ve)
    const mx = W / 2 / z + 80, my = H / 2 / z + 80;
    const x0 = cam.x - mx, x1 = cam.x + mx, y0 = cam.y - my, y1 = cam.y + my;

    // --- mapa
    ctx.beginPath();
    ctx.arc(0, 0, radioMapa, 0, Math.PI * 2);
    ctx.fillStyle = '#060a17';
    ctx.fill();
    ctx.fillStyle = patron;
    ctx.fill();
    ctx.shadowColor = 'rgba(255,40,110,1)';
    ctx.shadowBlur = 30 * DPR;
    ctx.strokeStyle = 'rgba(255,50,120,0.85)';
    ctx.lineWidth = 10;
    ctx.stroke();
    ctx.shadowBlur = 0;

    // --- orbes (modo "lighter" para que brillen al superponerse)
    ctx.globalCompositeOperation = 'lighter';
    for (const o of orbes.values()) {
      const [id, x, y, v, t] = o;
      if (x < x0 || x > x1 || y < y0 || y > y1) continue;
      const tam = (v === 1 ? 5 : 8) * (1 + 0.2 * Math.sin(ahora / 280 + id));
      ctx.drawImage(sprite(t), x - tam * 2.6, y - tam * 2.6, tam * 5.2, tam * 5.2);
    }
    ctx.globalCompositeOperation = 'source-over';

    // --- serpientes (la mía, encima)
    for (const x of serpientes) {
      if (x === yo) continue;
      const p = x.pts;
      let visible = false;
      for (let i = 0; i < p.length; i += 8) {
        if (p[i] > x0 && p[i] < x1 && p[i + 1] > y0 && p[i + 1] < y1) { visible = true; break; }
      }
      if (visible) dibujarSerpiente(x.s, p, false);
    }
    if (yo) dibujarSerpiente(yo.s, yo.pts, true);

    // --- partículas
    ctx.globalCompositeOperation = 'lighter';
    for (let i = particulas.length - 1; i >= 0; i--) {
      const p = particulas[i];
      p.x += p.vx * dt; p.y += p.vy * dt;
      p.vx *= 0.96; p.vy *= 0.96;
      p.vida -= dt * 1.1;
      if (p.vida <= 0) { particulas.splice(i, 1); continue; }
      ctx.globalAlpha = p.vida;
      const t = p.tam * (0.6 + p.vida * 0.6);
      ctx.drawImage(sprite(p.t), p.x - t * 2, p.y - t * 2, t * 4, t * 4);
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';

    // --- HUD
    if (yo) $('longitud-valor').textContent = yo.s[5];
    dibujarMinimapa(serpientes, yo);
  }

  function dibujarMinimapa(serpientes, yo) {
    const m = mini.width, c = m / 2, k = (c - 6) / radioMapa;
    mctx.clearRect(0, 0, m, m);
    mctx.strokeStyle = 'rgba(255,50,120,0.6)';
    mctx.lineWidth = 2;
    mctx.beginPath(); mctx.arc(c, c, c - 4, 0, Math.PI * 2); mctx.stroke();
    for (const x of serpientes) {
      if (x === yo) continue;
      mctx.fillStyle = `hsla(${x.s[2]},100%,65%,0.8)`;
      mctx.beginPath(); mctx.arc(c + x.pts[0] * k, c + x.pts[1] * k, 2.5, 0, Math.PI * 2); mctx.fill();
    }
    if (yo) {
      mctx.fillStyle = '#fff';
      mctx.shadowColor = '#fff'; mctx.shadowBlur = 8;
      mctx.beginPath(); mctx.arc(c + yo.pts[0] * k, c + yo.pts[1] * k, 4, 0, Math.PI * 2); mctx.fill();
      mctx.shadowBlur = 0;
    }
  }

  requestAnimationFrame(frame);
})();
