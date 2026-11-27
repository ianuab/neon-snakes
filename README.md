# Neon Snakes

Juego multijugador en tiempo real de serpientes de neón (inspirado en los juegos tipo «.io»).
Proyecto de Tecnologia Web — UAB.

## Cómo funciona

- **Backend** (`server.js` + `game.js`): Node.js + Express + Socket.IO. El servidor es el árbitro:
  bucle de juego a 20 Hz (cada 50 ms) que mueve serpientes y bots, detecta comidas y colisiones
  y envía el estado a todos los jugadores.
- **Frontend** (`public/`): HTML + CSS + JavaScript con `<canvas>`. Solo envía hacia dónde quiere
  ir el jugador (`input`) y dibuja lo que le llega del servidor, interpolando a 60 fps.

## Protocolo de mensajes

| Dirección | Evento | Datos |
|---|---|---|
| S → C | `init` | `{ radio, orbes }` al conectar |
| C → S | `entrar` | `{ nombre, color }` |
| S → C | `bienvenida` | `{ miId }` |
| C → S | `input` | `{ a: ángulo, b: turbo }` |
| S → todos | `estado` | `{ s: serpientes, a: orbes nuevos, r: orbes quitados }` (20/s) |
| S → todos | `ranking` | top 10 (2/s) |
| S → C | `muerto` | `{ longitud, asesino }` |
| S → todos | `eliminacion` | `{ asesino, victima }` (nombres) cuando una serpiente mata a otra |

## Ejecutar en local

```bash
npm install
npm start
# abrir http://localhost:3000
```

## Desplegar en Render (gratis)

1. Subir este proyecto a un repositorio de GitHub.
2. Render → New → **Web Service** → elegir el repositorio.
3. Build command: `npm install` · Start command: `npm start` · Plan: **Free**.
4. Cada `git push` vuelve a desplegar. El plan gratuito se duerme sin uso:
   abrir la URL (o `/salud`) un par de minutos antes de presentar.

## Parámetros fáciles de tocar

En `game.js`, objeto `CONFIG`: tamaño del mapa, nº de orbes, velocidad, turbo, nº de bots…
