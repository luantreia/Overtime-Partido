/** Overtime Public: ahí se crea la cuenta, una sola para todas las apps. Al terminar vuelve al login de acá. */
const PUBLIC_URL = (process.env.REACT_APP_PUBLIC_URL || 'https://overtimedodgeball.com').replace(/\/+$/, '');

export const REGISTRO_URL = `${PUBLIC_URL}/register?app=partido`;
