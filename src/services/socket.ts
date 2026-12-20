import { io } from 'socket.io-client';

// Derive the socket host from the same REACT_APP_API_URL used for HTTP calls,
// so switching between local backend and Render only requires editing .env.
const API_BASE_URL = process.env.REACT_APP_API_URL ?? 'https://overtime-ddyl.onrender.com/api';
const URL = API_BASE_URL.replace(/\/api\/?$/, '');

console.log('Socket connecting to:', URL);

// El backend acepta conexiones anónimas (overlay, cámaras, broadcast), pero los comandos
// que modifican un partido (reloj, marcador, config de overlay) exigen usuario con permiso.
// `auth` es una función para que cada (re)conexión lea el token vigente, no el del arranque.
export const socket = io(URL, {
  autoConnect: false,
  transports: ['websocket'], // Forzar websocket para mejor rendimiento
  auth: (cb) => cb({ token: localStorage.getItem('overtime_token') ?? undefined }),
});

// Si el socket se conectó antes del login (o con un token ya vencido) y el servidor
// rechaza un comando por falta de login, reconectar una vez con el token actual.
let reintentoAuth = false;
socket.on('socket:unauthorized', ({ motivo }: { motivo?: string } = {}) => {
  if (motivo === 'sin_permiso') {
    console.warn('[socket] Sin permiso para controlar este partido');
    return;
  }
  if (reintentoAuth || !localStorage.getItem('overtime_token')) return;
  reintentoAuth = true;
  socket.disconnect().connect();
  setTimeout(() => { reintentoAuth = false; }, 10_000);
});
