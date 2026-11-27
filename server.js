// =====================================================================
//  server.js — Servidor: sirve el frontend (/public) y coordina la
//  partida en tiempo real con Socket.IO. Bucle de juego a 20 Hz.
// =====================================================================
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const { Juego, CONFIG } = require('./game');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  perMessageDeflate: { threshold: 1024 }, // comprime los paquetes grandes
});

app.use(express.static('public'));
app.get('/salud', (_req, res) => res.send('ok')); // útil para comprobar que Render está despierto

const juego = new Juego();
const TICK_MS = 50;

function limpiarNombre(n) {
  const s = String(n ?? '').replace(/[^\p{L}\p{N} _\-.!?]/gu, '').trim().slice(0, 16);
  return s || 'Anónimo';
}

io.on('connection', (socket) => {
  // Al conectar: datos del mapa y todos los orbes (después solo se envían cambios)
  socket.emit('init', { radio: CONFIG.RADIO_MAPA, orbes: juego.todosLosOrbes() });

  socket.on('entrar', (datos = {}) => {
    const tono = Number.isFinite(datos.color) ? Math.abs(Math.round(datos.color)) % 360 : Math.floor(Math.random() * 360);
    const ok = juego.entrar(socket.id, limpiarNombre(datos.nombre), tono);
    if (ok) socket.emit('bienvenida', { miId: socket.id });
    else socket.emit('error_juego', { msg: 'No se ha podido entrar (¿partida llena?)' });
  });

  socket.on('input', (d = {}) => {
    juego.setInput(socket.id, Number(d.a), !!d.b);
  });

  socket.on('disconnect', () => juego.quitarJugador(socket.id));
});

// ------------------------------------------------------- bucle de juego
setInterval(() => {
  juego.actualizar();

  for (const m of juego.sacarMuertes()) {
    if (!m.esBot) io.to(m.id).emit('muerto', { longitud: m.longitud, asesino: m.asesino });
    if (m.asesino) io.emit('eliminacion', { asesino: m.asesino, victima: m.victima }); // feed para todos
  }

  io.emit('estado', juego.estado());

  if (juego.tick % 10 === 0) io.emit('ranking', juego.ranking()); // 2 veces por segundo
}, TICK_MS);

const PORT = process.env.PORT || 3000; // Render asigna el puerto con PORT
server.listen(PORT, () => console.log(`Neon Snakes escuchando en http://localhost:${PORT}`));
