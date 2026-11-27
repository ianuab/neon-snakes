// =====================================================================
//  game.js — Lógica pura del juego (sin red). El servidor es el árbitro:
//  mueve serpientes y bots, detecta comidas y colisiones.
// =====================================================================

const CONFIG = {
  RADIO_MAPA: 1600,      // el mapa es un círculo centrado en (0,0)
  ORBES_OBJETIVO: 450,   // nº de orbes "normales" que intentamos mantener
  SEPARACION: 6,         // px entre segmentos del cuerpo
  VELOCIDAD: 5.5,        // px por tick (tick = 50 ms → 110 px/s)
  VELOCIDAD_TURBO: 11,
  GIRO_MAX: 0.13,        // radianes por tick
  LONGITUD_INICIAL: 14,  // segmentos al nacer
  COSTE_TURBO: 0.12,     // segmentos que se pierden por tick de turbo
  NUM_BOTS: 8,
  MAX_JUGADORES: 30,
};

const NOMBRES_BOTS = ['Viper', 'Neo', 'Luz', 'Kiwi', 'Byte', 'Zigzag', 'Noa', 'Pixel', 'Nova', 'Rayo'];

const aleatorio = (min, max) => min + Math.random() * (max - min);
const dist2 = (ax, ay, bx, by) => (ax - bx) ** 2 + (ay - by) ** 2;
function normalizarAngulo(a) {
  while (a > Math.PI) a -= 2 * Math.PI;
  while (a < -Math.PI) a += 2 * Math.PI;
  return a;
}
// Radio (grosor) de la serpiente según su longitud
const radioDe = (len) => 8 + Math.min(18, Math.sqrt(len) * 1.1);

class Juego {
  constructor() {
    this.serpientes = new Map();   // id → serpiente
    this.orbes = new Map();        // id → orbe
    this.siguienteOrbe = 1;
    this.tick = 0;
    // Cambios de este tick (para enviar solo diferencias de orbes)
    this.orbesNuevos = [];
    this.orbesQuitados = [];
    this.muertes = [];             // [{id, victima, longitud, asesino, esBot}]
    this.botsPendientes = [];      // respawn de bots: [{nombre, en: tick}]

    for (let i = 0; i < CONFIG.ORBES_OBJETIVO; i++) this.crearOrbeAleatorio();
    for (let i = 0; i < CONFIG.NUM_BOTS; i++) this.crearBot(NOMBRES_BOTS[i % NOMBRES_BOTS.length]);
  }

  // ---------------------------------------------------------------- orbes
  crearOrbe(x, y, valor, tono) {
    const id = this.siguienteOrbe++;
    const orbe = { id, x: Math.round(x), y: Math.round(y), v: valor, h: tono };
    this.orbes.set(id, orbe);
    this.orbesNuevos.push(orbe);
    return orbe;
  }

  crearOrbeAleatorio() {
    const r = Math.sqrt(Math.random()) * (CONFIG.RADIO_MAPA - 40);
    const a = Math.random() * Math.PI * 2;
    this.crearOrbe(Math.cos(a) * r, Math.sin(a) * r, 1, Math.floor(Math.random() * 360));
  }

  quitarOrbe(id) {
    if (this.orbes.delete(id)) this.orbesQuitados.push(id);
  }

  // ----------------------------------------------------------- serpientes
  puntoSeguro() {
    let mejor = null;
    for (let intento = 0; intento < 25; intento++) {
      const r = Math.sqrt(Math.random()) * CONFIG.RADIO_MAPA * 0.7;
      const a = Math.random() * Math.PI * 2;
      const x = Math.cos(a) * r, y = Math.sin(a) * r;
      let libre = true;
      for (const s of this.serpientes.values()) {
        for (let i = 0; i < s.segs.length; i += 3) {
          if (dist2(x, y, s.segs[i].x, s.segs[i].y) < 250 * 250) { libre = false; break; }
        }
        if (!libre) break;
      }
      mejor = { x, y };
      if (libre) break;
    }
    return mejor;
  }

  crearSerpiente(id, nombre, tono, esBot = false) {
    const { x, y } = this.puntoSeguro();
    const angulo = Math.atan2(-y, -x) + aleatorio(-0.8, 0.8); // mirando hacia el centro
    const segs = [];
    for (let i = 0; i < CONFIG.LONGITUD_INICIAL; i++) {
      segs.push({ x: x - Math.cos(angulo) * i * CONFIG.SEPARACION, y: y - Math.sin(angulo) * i * CONFIG.SEPARACION });
    }
    const s = {
      id, nombre, tono, esBot,
      segs, angulo, objetivo: angulo,
      len: CONFIG.LONGITUD_INICIAL,
      turbo: false, enTurbo: false,
      piensa: 0,
    };
    this.serpientes.set(id, s);
    return s;
  }

  crearBot(nombre) {
    return this.crearSerpiente('bot-' + nombre + '-' + this.tick, nombre, Math.floor(Math.random() * 360), true);
  }

  numeroJugadores() {
    let n = 0;
    for (const s of this.serpientes.values()) if (!s.esBot) n++;
    return n;
  }

  // Un jugador humano entra (o reaparece)
  entrar(id, nombre, tono) {
    if (this.serpientes.has(id)) return false;
    if (this.numeroJugadores() >= CONFIG.MAX_JUGADORES) return false;
    this.crearSerpiente(id, nombre, tono, false);
    return true;
  }

  setInput(id, angulo, turbo) {
    const s = this.serpientes.get(id);
    if (!s || s.esBot) return;
    if (Number.isFinite(angulo)) s.objetivo = angulo;
    s.turbo = !!turbo;
  }

  // El cuerpo de una serpiente muerta se convierte en orbes de su color
  convertirEnComida(s) {
    for (let i = 0; i < s.segs.length; i += 2) {
      const p = s.segs[i];
      this.crearOrbe(p.x + aleatorio(-8, 8), p.y + aleatorio(-8, 8), 2, s.tono);
    }
  }

  matar(s, asesino) {
    if (!this.serpientes.has(s.id)) return;
    this.serpientes.delete(s.id);
    this.convertirEnComida(s);
    this.muertes.push({ id: s.id, victima: s.nombre, longitud: Math.round(s.len), asesino: asesino ? asesino.nombre : null, esBot: s.esBot });
    if (s.esBot) this.botsPendientes.push({ nombre: s.nombre, en: this.tick + 60 }); // reaparece en 3 s
  }

  quitarJugador(id) {
    const s = this.serpientes.get(id);
    if (!s) return;
    this.serpientes.delete(id);
    this.convertirEnComida(s);
  }

  // ------------------------------------------------------------------ IA
  pensarBot(s) {
    const cabeza = s.segs[0];
    const r = radioDe(s.len);
    const mira = r * 4 + 45;
    const px = cabeza.x + Math.cos(s.angulo) * mira;
    const py = cabeza.y + Math.sin(s.angulo) * mira;

    // 1) ¿Me voy a salir del mapa? → hacia el centro
    if (px * px + py * py > (CONFIG.RADIO_MAPA - 70) ** 2) {
      s.objetivo = Math.atan2(-cabeza.y, -cabeza.x);
      s.turbo = false;
      return;
    }
    // 2) ¿Hay un cuerpo delante? → esquivar
    for (const o of this.serpientes.values()) {
      if (o === s) continue;
      const ro = radioDe(o.len) + r + 20;
      for (let i = 0; i < o.segs.length; i += 2) {
        if (dist2(px, py, o.segs[i].x, o.segs[i].y) < ro * ro) {
          s.objetivo = s.angulo + (Math.random() < 0.5 ? 1.6 : -1.6);
          s.turbo = false;
          return;
        }
      }
    }
    // 3) Cada 8 ticks, buscar el orbe más cercano
    if (--s.piensa <= 0) {
      s.piensa = 8;
      let mejor = null, mejorD = 450 * 450;
      for (const o of this.orbes.values()) {
        const d = dist2(cabeza.x, cabeza.y, o.x, o.y);
        if (d < mejorD) { mejorD = d; mejor = o; }
      }
      s.objetivo = mejor ? Math.atan2(mejor.y - cabeza.y, mejor.x - cabeza.x) : s.angulo + aleatorio(-0.6, 0.6);
      s.turbo = s.len > 40 && Math.random() < 0.04;
    }
  }

  // ------------------------------------------------------------- un tick
  actualizar() {
    this.tick++;

    // Bots que reaparecen
    this.botsPendientes = this.botsPendientes.filter((b) => {
      if (b.en <= this.tick) { this.crearBot(b.nombre); return false; }
      return true;
    });

    // 1) Mover
    for (const s of this.serpientes.values()) {
      if (s.esBot) this.pensarBot(s);

      const r = radioDe(s.len);
      const giro = CONFIG.GIRO_MAX * (1 - Math.min(0.45, (r - 12) / 40)); // las grandes giran algo peor
      const dif = normalizarAngulo(s.objetivo - s.angulo);
      s.angulo = normalizarAngulo(s.angulo + Math.max(-giro, Math.min(giro, dif)));

      s.enTurbo = s.turbo && s.len > CONFIG.LONGITUD_INICIAL + 2;
      const v = s.enTurbo ? CONFIG.VELOCIDAD_TURBO : CONFIG.VELOCIDAD;
      if (s.enTurbo) {
        s.len -= CONFIG.COSTE_TURBO;
        if (this.tick % 4 === 0) {
          const cola = s.segs[s.segs.length - 1];
          this.crearOrbe(cola.x, cola.y, 1, s.tono);
        }
      }

      // Cabeza
      const cabeza = s.segs[0];
      cabeza.x += Math.cos(s.angulo) * v;
      cabeza.y += Math.sin(s.angulo) * v;

      // El resto del cuerpo "persigue" al segmento anterior a distancia fija
      for (let i = 1; i < s.segs.length; i++) {
        const prev = s.segs[i - 1], seg = s.segs[i];
        const dx = prev.x - seg.x, dy = prev.y - seg.y;
        const d = Math.hypot(dx, dy);
        if (d > CONFIG.SEPARACION) {
          const k = (d - CONFIG.SEPARACION) / d;
          seg.x += dx * k;
          seg.y += dy * k;
        }
      }

      // Ajustar nº de segmentos a la longitud
      const objetivo = Math.max(CONFIG.LONGITUD_INICIAL, Math.floor(s.len));
      while (s.segs.length < objetivo) {
        const ult = s.segs[s.segs.length - 1];
        s.segs.push({ x: ult.x, y: ult.y });
      }
      while (s.segs.length > objetivo) s.segs.pop();
    }

    // 2) Comer
    for (const s of this.serpientes.values()) {
      const c = s.segs[0];
      const alcance = radioDe(s.len) + 10;
      for (const o of this.orbes.values()) {
        if (Math.abs(o.x - c.x) > alcance || Math.abs(o.y - c.y) > alcance) continue;
        if (dist2(c.x, c.y, o.x, o.y) < alcance * alcance) {
          s.len += o.v;
          this.quitarOrbe(o.id);
        }
      }
    }

    // 3) Colisiones (se calculan todas y luego se aplican)
    const muertos = [];
    const R = CONFIG.RADIO_MAPA;
    for (const a of this.serpientes.values()) {
      const c = a.segs[0];
      const ra = radioDe(a.len);
      if (c.x * c.x + c.y * c.y > (R - ra) ** 2) { muertos.push([a, null]); continue; }
      let golpe = null;
      for (const b of this.serpientes.values()) {
        if (b === a) continue;
        const rb = radioDe(b.len);
        const lim = (ra + rb) * 0.8;
        for (let i = 0; i < b.segs.length; i++) {
          const p = b.segs[i];
          if (Math.abs(p.x - c.x) > lim || Math.abs(p.y - c.y) > lim) continue;
          if (dist2(c.x, c.y, p.x, p.y) < lim * lim) { golpe = b; break; }
        }
        if (golpe) break;
      }
      if (golpe) muertos.push([a, golpe]);
    }
    for (const [s, asesino] of muertos) this.matar(s, asesino);

    // 4) Reponer orbes
    let normales = 0;
    for (const o of this.orbes.values()) if (o.v === 1) normales++;
    for (let i = normales; i < CONFIG.ORBES_OBJETIVO; i++) this.crearOrbeAleatorio();
  }

  // --------------------------------------------------------- serializar
  // Formato compacto para ahorrar datos:
  // serpiente = [id, nombre, tono, turbo(0/1), radio, longitud, [x0,y0,x1,y1,...]]
  estado() {
    const s = [];
    for (const sp of this.serpientes.values()) {
      const pts = [];
      for (let i = 0; i < sp.segs.length; i += 2) {
        pts.push(Math.round(sp.segs[i].x), Math.round(sp.segs[i].y));
      }
      // asegurar que la cola también se envía
      const cola = sp.segs[sp.segs.length - 1];
      if ((sp.segs.length - 1) % 2 !== 0) pts.push(Math.round(cola.x), Math.round(cola.y));
      s.push([sp.id, sp.nombre, sp.tono, sp.enTurbo ? 1 : 0, Math.round(radioDe(sp.len) * 10) / 10, Math.round(sp.len), pts]);
    }
    const paquete = {
      s,
      a: this.orbesNuevos.map((o) => [o.id, o.x, o.y, o.v, o.h]),
      r: this.orbesQuitados,
    };
    this.orbesNuevos = [];
    this.orbesQuitados = [];
    return paquete;
  }

  todosLosOrbes() {
    return [...this.orbes.values()].map((o) => [o.id, o.x, o.y, o.v, o.h]);
  }

  ranking() {
    return [...this.serpientes.values()]
      .sort((a, b) => b.len - a.len)
      .slice(0, 10)
      .map((s) => ({ id: s.id, nombre: s.nombre, tono: s.tono, longitud: Math.round(s.len) }));
  }

  sacarMuertes() {
    const m = this.muertes;
    this.muertes = [];
    return m;
  }
}

module.exports = { Juego, CONFIG };
