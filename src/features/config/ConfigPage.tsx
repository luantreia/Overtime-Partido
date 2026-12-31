import React, { useEffect, useMemo, useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { authFetch } from '../../shared/utils/authFetch';
import { useToast } from '../../shared/components/Toast/ToastProvider';
import ConfirmModal from '../../shared/components/ConfirmModal/ConfirmModal';
import { PartidoTable } from '../../shared/features/partido/components/PartidoTable';
import { Partido } from '../../shared/features/partido/types/partido';
import { ModalEditarPartido } from '../../shared/features/partido/components/modals/ModalEditarPartido';
import { ModalEditarResultado } from '../../shared/features/partido/components/modals/ModalEditarResultado';
import { ModalAlineacionPartido } from '../../shared/features/partido/components/modals/ModalAlineacionPartido';
import { puedeEnPartido, type PermisoPartido } from '../../shared/features/partido/permisos';
import { EstadisticasPartidoModal } from '../../shared/components/EstadisticasPartidoModal';

type EstadoFiltro = 'activos' | 'programado' | 'en_juego' | 'finalizado' | 'suspendido' | 'cancelado' | 'todos';

const ESTADOS_ACTIVOS: Array<Partido['estado']> = ['programado', 'en_juego'];

/** Primero lo que se está jugando, después lo que viene (lo más próximo arriba) y al final lo terminado. */
export const enOrden = (partidos: Partido[]): Partido[] => {
  const tramo = (p: Partido) => (p.estado === 'en_juego' ? 0 : ESTADOS_ACTIVOS.includes(p.estado) ? 1 : 2);
  const momento = (p: Partido) => new Date(p.fecha ?? 0).getTime() || 0;
  return [...partidos].sort((a, b) => tramo(a) - tramo(b) || (tramo(a) === 2 ? momento(b) - momento(a) : momento(a) - momento(b)));
};

export const ConfigPage = () => {
  const navigate = useNavigate();
  const { addToast } = useToast();
  const [partidos, setPartidos] = useState<Partido[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [filtroEstado, setFiltroEstado] = useState<EstadoFiltro>('activos');

  const [partidoEnEdicion, setPartidoEnEdicion] = useState<Partido | null>(null);
  const [partidoEnResultado, setPartidoEnResultado] = useState<Partido | null>(null);
  const [partidoEnPlanilla, setPartidoEnPlanilla] = useState<Partido | null>(null);
  const [partidoEnStats, setPartidoEnStats] = useState<Partido | null>(null);
  const [partidoAIniciar, setPartidoAIniciar] = useState<Partido | null>(null);
  const [iniciando, setIniciando] = useState(false);
  const [roomId, setRoomId] = useState<string>(() => localStorage.getItem('overtime_partido_room') || 'cancha-1');

  useEffect(() => {
    localStorage.setItem('overtime_partido_room', roomId);
  }, [roomId]);

  const loadData = useCallback(async () => {
    try {
      setLoading(true);
      const partidosData = await authFetch<Partido[]>('/partidos/admin');
      setPartidos(Array.isArray(partidosData) ? enOrden(partidosData) : []);
    } catch (error) {
      console.error(error);
      addToast({ type: 'error', message: 'Error al cargar datos' });
    } finally {
      setLoading(false);
    }
  }, [addToast]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const conteos = useMemo(() => {
    const c: Record<string, number> = { programado: 0, en_juego: 0, finalizado: 0, suspendido: 0, cancelado: 0 };
    partidos.forEach((p) => {
      const estado = p.estado || 'programado';
      c[estado] = (c[estado] || 0) + 1;
    });
    c.activos = c.programado + c.en_juego;
    c.todos = partidos.length;
    return c;
  }, [partidos]);

  const visiblePartidos = useMemo(() => {
    if (filtroEstado === 'todos') return partidos;
    if (filtroEstado === 'activos') return partidos.filter((p) => ESTADOS_ACTIVOS.includes(p.estado));
    return partidos.filter((p) => p.estado === filtroEstado);
  }, [partidos, filtroEstado]);

  const goToControl = (matchId: string) => navigate(`/control?matchId=${matchId}`);
  const goToBroadcast = (matchId: string) => navigate(`/broadcast?matchId=${matchId}`);
  const openOverlay = (matchId: string) => window.open(`/overlay?matchId=${matchId}`, '_blank');

  const assignToRoom = async (matchId: string) => {
    const room = roomId.trim();
    if (!room) {
      addToast({ type: 'error', message: 'Definí un nombre de sala primero' });
      return;
    }
    try {
      await authFetch(`/api/rooms/${encodeURIComponent(room)}/assign`, {
        method: 'POST',
        body: { matchId },
      });
      addToast({ type: 'success', message: `Partido asignado a la sala "${room}"` });
    } catch (error) {
      console.error(error);
      addToast({ type: 'error', message: 'No pudimos asignar el partido a la sala' });
    }
  };

  const copyRoomOverlayUrl = async () => {
    const room = roomId.trim();
    if (!room) {
      addToast({ type: 'error', message: 'Definí un nombre de sala primero' });
      return;
    }
    const url = `${window.location.origin}/overlay?room=${encodeURIComponent(room)}`;
    try {
      await navigator.clipboard.writeText(url);
      addToast({ type: 'success', message: 'URL de overlay de sala copiada' });
    } catch (error) {
      addToast({ type: 'error', message: `No se pudo copiar. URL: ${url}` });
    }
  };

  const handleIniciarPartido = async () => {
    if (!partidoAIniciar) return;
    try {
      setIniciando(true);
      await authFetch(`/partidos/${partidoAIniciar._id}`, {
        method: 'PUT',
        body: { estado: 'en_juego' },
      });
      const reanudando = partidoAIniciar.estado === 'suspendido';
      addToast({ type: 'success', message: reanudando ? 'Partido reanudado' : 'Partido iniciado' });
      const matchId = partidoAIniciar._id;
      const vaALaMesa = puedeEnPartido(partidoAIniciar, 'match.sets');
      setPartidoAIniciar(null);
      await loadData();
      if (vaALaMesa) navigate(`/control?matchId=${matchId}`);
    } catch (error) {
      console.error(error);
      addToast({ type: 'error', message: partidoAIniciar?.estado === 'suspendido' ? 'No pudimos reanudar el partido' : 'No pudimos iniciar el partido' });
    } finally {
      setIniciando(false);
    }
  };

  const pills: { key: EstadoFiltro; label: string }[] = [
    { key: 'activos', label: 'Activos' },
    { key: 'programado', label: 'Programados' },
    { key: 'en_juego', label: 'En juego' },
    { key: 'finalizado', label: 'Finalizados' },
    { key: 'suspendido', label: 'Suspendidos' },
    { key: 'cancelado', label: 'Cancelados' },
    { key: 'todos', label: 'Todos' },
  ];

  const BTN_PRI = 'min-h-[36px] px-3 py-1.5 rounded bg-brand-600 text-white hover:bg-brand-700 text-xs font-semibold transition-colors';
  const BTN_SEC = 'min-h-[36px] px-3 py-1.5 rounded border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 text-xs font-medium transition-colors';

  const renderActions = (partido: Partido) => {
    if (partido.estado === 'cancelado') {
      return <span className="text-xs text-muted italic">Partido cancelado</span>;
    }
    const estado = partido.estado;
    const enJuego = estado === 'en_juego';
    const porEmpezar = estado === 'programado' || estado === 'suspendido';
    const puede = (permiso: PermisoPartido) => puedeEnPartido(partido, permiso);

    // En orden de importancia: la primera que le toca a la persona es la principal; el resto, secundarias.
    const acciones: { label: string; onClick: () => void; ver: boolean; title?: string }[] = [
      {
        label: estado === 'suspendido' ? 'Reanudar' : 'Iniciar partido',
        onClick: () => setPartidoAIniciar(partido),
        ver: porEmpezar && puede('match.resultado'),
      },
      { label: 'Mesa', onClick: () => goToControl(partido._id), ver: enJuego && puede('match.sets'), title: 'Ir a Botonera' },
      {
        label: 'Broadcast',
        onClick: () => goToBroadcast(partido._id),
        ver: (enJuego || porEmpezar) && puede('match.broadcast'),
        title: 'Cámaras y gráficos',
      },
      { label: 'Planilla', onClick: () => setPartidoEnPlanilla(partido), ver: (enJuego || porEmpezar) && puede('match.lineup') },
      {
        label: 'Stats',
        onClick: () => setPartidoEnStats(partido),
        ver: enJuego || estado === 'finalizado',
        title: 'Ver Estadísticas',
      },
      { label: 'Overlay', onClick: () => openOverlay(partido._id), ver: enJuego, title: 'Abrir Overlay' },
      {
        label: '📡 A la sala',
        onClick: () => assignToRoom(partido._id),
        ver: enJuego && puede('match.broadcast'),
        title: `Asignar este partido a la sala "${roomId}" (para que el overlay en OBS lo siga sin cambiar la URL)`,
      },
      { label: 'Editar resultado', onClick: () => setPartidoEnResultado(partido), ver: estado === 'finalizado' && puede('match.resultado') },
      { label: 'Editar', onClick: () => setPartidoEnEdicion(partido), ver: (enJuego || porEmpezar) && puede('match.gestion') },
    ];
    const visibles = acciones.filter((a) => a.ver);
    if (!visibles.length) {
      return <span className="text-xs text-muted">Se habilita cuando empiece el partido</span>;
    }
    return (
      <div className="flex gap-2 justify-end flex-wrap">
        {visibles.map((a, i) => (
          <button key={a.label} type="button" onClick={a.onClick} title={a.title} className={i === 0 ? BTN_PRI : BTN_SEC}>
            {a.label}
          </button>
        ))}
      </div>
    );
  };

  const transmiteAlguno = partidos.some((p) => puedeEnPartido(p, 'match.broadcast'));

  if (loading) return <div className="p-8 text-center">Cargando...</div>;

  return (
    <div className="p-4 md:p-8 max-w-[1600px] mx-auto">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center mb-6 gap-4">
        <div>
          <h1 className="text-3xl font-bold text-slate-900">Mis Partidos</h1>
          <p className="text-slate-500 mt-1">Los partidos que organizás o que te asignaron, con las herramientas de tu rol</p>
        </div>
      </div>

      {transmiteAlguno && (
        <div className="mb-6 p-4 bg-slate-50 border border-slate-200 rounded-lg flex flex-col sm:flex-row gap-3 sm:items-end">
          <div className="flex-1">
            <label htmlFor="configpage-campo-247" className="block text-xs font-medium text-slate-500 mb-1">
              Sala de overlay (URL fija para OBS)
            </label>
            <input id="configpage-campo-247"
              type="text"
              value={roomId}
              onChange={(e) => setRoomId(e.target.value)}
              placeholder="ej: cancha-1"
              className="w-full px-3 py-2 border border-slate-300 rounded text-sm"
            />
          </div>
          <button
            onClick={copyRoomOverlayUrl}
            className="px-3 py-2 bg-purple-50 text-purple-700 border border-purple-200 rounded hover:bg-purple-100 text-sm font-medium transition-colors whitespace-nowrap"
          >
            📋 Copiar URL de sala
          </button>
        </div>
      )}

      <div className="flex flex-wrap gap-2 mb-6">
        {pills.map((pill) => (
          <button
            key={pill.key}
            onClick={() => setFiltroEstado(pill.key)}
            className={`px-3 py-1.5 rounded-full text-sm font-medium border transition-colors ${
              filtroEstado === pill.key
                ? 'bg-brand-600 text-white border-brand-600'
                : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
            }`}
          >
            {pill.label}
            <span className={`ml-1.5 ${filtroEstado === pill.key ? 'text-brand-100' : 'text-muted'}`}>
              ({conteos[pill.key] ?? 0})
            </span>
          </button>
        ))}
      </div>

      {partidos.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center">
          <p className="font-semibold text-slate-800">No tenés partidos pendientes</p>
          <p className="mx-auto mt-1 max-w-md text-sm text-slate-500">
            Cuando una organización te asigne un partido como planillero, árbitro, mesa o transmisión, aparece acá con
            tus herramientas. Al terminar, sale de esta lista. Si esperabas uno, pedile a quien organiza que te asigne con el email de tu cuenta.
          </p>
        </div>
      ) : (
        <PartidoTable
          partidos={visiblePartidos}
          selectedIds={selectedIds}
          onToggleSelect={(id) => {
            const newSelected = new Set(selectedIds);
            if (newSelected.has(id)) newSelected.delete(id);
            else newSelected.add(id);
            setSelectedIds(newSelected);
          }}
          onToggleSelectAll={() => {
            if (selectedIds.size === visiblePartidos.length) setSelectedIds(new Set());
            else setSelectedIds(new Set(visiblePartidos.map((p) => p._id)));
          }}
          onEdit={() => {}}
          onDelete={() => {}}
          renderActions={renderActions}
        />
      )}

      <ModalEditarPartido
        partido={partidoEnEdicion}
        isOpen={!!partidoEnEdicion}
        onClose={() => setPartidoEnEdicion(null)}
        onSaved={loadData}
      />

      <ModalEditarResultado
        partido={partidoEnResultado}
        isOpen={!!partidoEnResultado}
        onClose={() => setPartidoEnResultado(null)}
        onSaved={loadData}
        puedePlanilla={puedeEnPartido(partidoEnResultado, 'match.lineup')}
      />

      {partidoEnPlanilla ? (
        <ModalAlineacionPartido
          partidoId={partidoEnPlanilla._id}
          isOpen={!!partidoEnPlanilla}
          onClose={() => setPartidoEnPlanilla(null)}
        />
      ) : null}

      {partidoEnStats ? (
        <EstadisticasPartidoModal
          isOpen={!!partidoEnStats}
          onClose={() => setPartidoEnStats(null)}
          partidoId={partidoEnStats._id}
          partido={{ _id: partidoEnStats._id, modoEstadisticas: partidoEnStats.modoEstadisticas }}
        />
      ) : null}

      <ConfirmModal
        isOpen={!!partidoAIniciar}
        onCancel={() => setPartidoAIniciar(null)}
        onConfirm={handleIniciarPartido}
        title={partidoAIniciar?.estado === 'suspendido' ? 'Reanudar partido' : 'Iniciar partido'}
        message={
          partidoAIniciar?.estado === 'suspendido'
            ? '¿Reanudar este partido? Vuelve a estar en juego con el marcador que tenía; revisá el reloj en la mesa de control.'
            : '¿Iniciar este partido ahora? Se habilitará la mesa de control.'
        }
        confirmLabel={
          partidoAIniciar?.estado === 'suspendido'
            ? (iniciando ? 'Reanudando…' : 'Reanudar')
            : (iniciando ? 'Iniciando…' : 'Iniciar')
        }
        cancelLabel="Cancelar"
        variant="primary"
      />
    </div>
  );
};
