import type {
  PartidoCategoria,
  PartidoEstado,
  PartidoEtapa,
  PartidoModalidad,
  PartidoModoEstadisticas,
  PartidoModoVisualizacion,
  SetPartidoEstadoSet,
  SetPartidoGanadorSet,
} from '../../../types/modelos.generado';

export interface Partido {
  _id: string;
  nombrePartido?: string;
  fecha?: string;
  hora?: string;
  ubicacion?: string;
  estado?: PartidoEstado;
  equipoLocal?: {
    _id: string;
    nombre: string;
    escudo?: string;
  };
  equipoVisitante?: {
    _id: string;
    nombre: string;
    escudo?: string;
  };
  competencia?: {
    _id: string;
    nombre: string;
  };
  fase?: string;
  etapa?: PartidoEtapa;
  grupo?: string;
  division?: string;
  /** URL de YouTube (en vivo o video final) tal cual la pegó quien la cargó. */
  videoUrl?: string;
  modalidad?: PartidoModalidad;
  categoria?: PartidoCategoria;
  marcadorLocal?: number;
  marcadorVisitante?: number;
  marcadorModificadoManualmente?: boolean;
  modoEstadisticas?: PartidoModoEstadisticas;
  modoVisualizacion?: PartidoModoVisualizacion;
  resultado?: {
    equipoLocal: number;
    equipoVisitante: number;
  };
  creadoPor?: string;
  administradores?: string[];
  /** Roles asignados a quien mira (planillero, arbitro, mesa, transmision, veedor). */
  misRoles?: string[];
  /** Permisos de quien mira; `match.*` si organiza el partido. */
  misPermisos?: string[];
  createdAt?: string;
  updatedAt?: string;
}

export interface PartidoDetallado extends Partido {
  sets?: SetPartido[];
}

export interface SetPartido {
  _id: string;
  numeroSet: number;
  marcadorLocal?: number;
  marcadorVisitante?: number;
  ganador?: 'local' | 'visitante';
  ganadorSet?: SetPartidoGanadorSet;
  estadoSet?: SetPartidoEstadoSet;
  duracion?: number; // minutos
  eventos?: EventoSet[];
}

export interface EventoSet {
  tipo: 'punto' | 'asistencia' | 'bloqueo' | 'falta' | 'custom';
  equipo?: 'local' | 'visitante';
  jugadorId?: string;
  timestamp: string; // ISO
  meta?: Record<string, unknown>;
}
