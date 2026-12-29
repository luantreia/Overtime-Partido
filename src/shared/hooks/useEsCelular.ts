import { useEffect, useState } from 'react';

const CONSULTA = '(max-width: 767px)';
const leer = () => typeof window.matchMedia === 'function' && window.matchMedia(CONSULTA).matches;

/** Menos que el breakpoint `md` de Tailwind. Para cuando cambia la estructura, no sólo el estilo. */
export const useEsCelular = () => {
  const [esCelular, setEsCelular] = useState(leer);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(CONSULTA);
    const alCambiar = () => setEsCelular(mq.matches);
    alCambiar();
    mq.addEventListener('change', alCambiar);
    return () => mq.removeEventListener('change', alCambiar);
  }, []);
  return esCelular;
};
