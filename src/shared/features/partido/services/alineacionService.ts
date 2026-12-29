import { authFetch } from '../../../utils/authFetch';
import type { JugadorPartido } from '../../../../types';
import type { PartidoDetallado } from '../types/partido';

export type JugadorSimple = {
  _id?: string;
  nombre?: string;
  apellido?: string;
  alias?: string;
  name?: string;
  fullName?: string;
};

export type EquipoReferencia = string | { _id: string };

export interface JugadorPartidoResumen {
  _id: string;
  jugador: JugadorSimple | string;
  equipo: EquipoReferencia;
}

export type JugadorPartidoCreatePayload = {
  partido: string;
  jugador: string;
  equipo: string;
  creadoPor?: string;
};

export const getAlineacion = (partidoId: string) =>
  authFetch<JugadorPartido[]>(`/jugador-partido?partido=${partidoId}`);

export const cambiarRolJugadorPartido = (jugadorPartidoId: string, rol: 'jugador' | 'entrenador') =>
  authFetch<JugadorPartido>(`/jugador-partido/${jugadorPartidoId}`, {
    method: 'PUT',
    body: { rol },
  });

export const crearJugadorPartido = (payload: JugadorPartidoCreatePayload) =>
  authFetch<JugadorPartidoResumen>('/jugador-partido', {
    method: 'POST',
    body: payload,
  });

export const eliminarJugadorPartido = (jugadorPartidoId: string) =>
  authFetch<void>(`/jugador-partido/${jugadorPartidoId}`, { method: 'DELETE' });

export type SugerenciaEquipo = { equipo: string; jugadores: Array<{ jugadorId: string; jugador: string }> };

/** Quiénes le confirmaron a su DT. El servidor la da recién desde 12 horas antes del partido. */
export const getSugerencia = async (partidoId: string): Promise<SugerenciaEquipo[]> =>
  (await authFetch<{ equipos: SugerenciaEquipo[] }>(`/convocatorias/sugerencia?partido=${partidoId}`)).equipos ?? [];

export const getPartidoDetallado = (partidoId: string) =>
  authFetch<PartidoDetallado>(`/partidos/${partidoId}`);
