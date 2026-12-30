/**
 * Qué puede hacer la persona en cada partido. El servidor manda `misPermisos` y `misRoles` con cada
 * partido de `/partidos/admin` y vuelve a comprobarlo en cada pedido: acá sólo se decide qué mostrar.
 */
export type PermisoPartido =
  | 'match.gestion'
  | 'match.lineup'
  | 'match.sets'
  | 'match.resultado'
  | 'match.stats'
  | 'match.video'
  | 'match.broadcast';

const NOMBRE_ROL: Record<string, string> = {
  planillero: 'Planillero',
  arbitro: 'Árbitro principal',
  arbitro_segundo: 'Segundo árbitro',
  arbitro_linea: 'Juez de línea',
  cronometrista: 'Cronometrista',
  mesa: 'Mesa',
  transmision: 'Transmisión',
  veedor: 'Veedor',
};

export const nombreDeRol = (rol: string) => NOMBRE_ROL[rol] ?? rol;

/** Sin `misPermisos` (servidor anterior) se muestra todo, como antes. `match.*` es quien organiza. */
export const puedeEnPartido = (partido: { misPermisos?: string[] } | null | undefined, permiso: PermisoPartido) => {
  const permisos = partido?.misPermisos;
  if (!permisos || permisos.includes('match.*') || permisos.includes(permiso)) return true;
  return permiso === 'match.video' && permisos.includes('match.resultado');
};
