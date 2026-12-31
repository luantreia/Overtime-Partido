import React, { useEffect, useState, useCallback, useRef } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { socket } from '../../services/socket';
import { authFetch } from '../../shared/utils/authFetch';
import { CapturaSetOficial, crearApiCaptura, type Fetcher } from 'overtime-kit/captura';
import { useToast } from '../../shared/components/Toast/ToastProvider';
import OverlayScoreboard from '../overlay/OverlayScoreboard';
import { useDriftFreeTimers } from '../../shared/hooks/useDriftFreeTimers';
import ConfirmModal from '../../shared/components/ConfirmModal/ConfirmModal';
import { Overlay } from 'overtime-kit';
import { useEsCelular } from '../../shared/hooks/useEsCelular';
import ModalBase from '../../shared/components/ModalBase/ModalBase';
import { listSets, createSet, finishSetApi, reopenSetApi, deleteSetApi, changeWinnerApi, SetPartidoDTO } from '../../shared/features/partido/services/setService';
import { showOverlay, hideOverlay } from '../../shared/services/overlayService';
import { extraerYoutubeId } from '../../shared/utils/youtube';

// Captura de outs en vivo (overtime-kit/captura). A nivel de módulo para que no recargue en cada render.
const fetcherCaptura: Fetcher = (ruta, init) =>
  authFetch(ruta, { method: init?.method ?? 'GET', body: init?.body ? JSON.parse(init.body) : undefined });
const apiCaptura = crearApiCaptura(fetcherCaptura);

type SetPartido = SetPartidoDTO;
type PermisosMesa = { sets: boolean; resultado: boolean; video: boolean };

// Custom hook for debounced actions (prevents double-clicks)
const useDebounce = (delay = 1000) => {
  const lastCallRef = useRef<Map<string, number>>(new Map());
  
  const debounce = useCallback(<T extends (...args: any[]) => Promise<any>>(fn: T, key = 'default') => {
    return async (...args: Parameters<T>): Promise<ReturnType<T> | undefined> => {
      const now = Date.now();
      const lastCall = lastCallRef.current.get(key) || 0;
      if (now - lastCall < delay) {
        console.log(`Debounced: ${key} (${now - lastCall}ms since last call)`);
        return undefined;
      }
      lastCallRef.current.set(key, now);
      return await fn(...args);
    };
  }, [delay]);
  
  return { debounce };
};

export const ControlPage: React.FC = () => {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { addToast: avisarEnApp } = useToast();
  const esCelular = useEsCelular();
  // Los avisos de la app salen abajo en celular: acá taparían «Iniciar set» justo después de cerrar uno.
  // En la mesa van arriba, sobre el título, donde no hay nada que tocar.
  const [aviso, setAviso] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null);
  const addToast = useCallback((nuevo: { type: 'success' | 'error' | 'info'; message: string }) => {
    if (esCelular) setAviso(nuevo); else avisarEnApp(nuevo);
  }, [esCelular, avisarEnApp]);
  useEffect(() => {
    if (!aviso) return;
    const t = window.setTimeout(() => setAviso(null), aviso.type === 'error' ? 6000 : 3500);
    return () => window.clearTimeout(t);
  }, [aviso]);
  const matchId = searchParams.get('matchId');
  // Con rol de mesa se llevan los sets y el reloj; cerrar o reiniciar el partido es de quien carga el resultado.
  const [permisos, setPermisos] = useState<PermisosMesa>({ sets: true, resultado: false, video: false });
  useEffect(() => {
    if (!matchId) return undefined;
    let vigente = true;
    authFetch<{ canManageSets?: boolean; canSetResultado?: boolean; canManageVideo?: boolean }>(`/partidos/${matchId}/mis-permisos`)
      .then((p) => {
        if (vigente) setPermisos({ sets: p.canManageSets !== false, resultado: p.canSetResultado !== false, video: p.canManageVideo !== false });
      })
      // Si no se pudo consultar, los botones quedan a la vista y decide el servidor.
      .catch(() => { if (vigente) setPermisos({ sets: true, resultado: true, video: true }); });
    return () => { vigente = false; };
  }, [matchId]);

  const [localScore, setLocalScore] = useState(0);
  const [visitorScore, setVisitorScore] = useState(0);
  const [isConnected, setIsConnected] = useState(socket.connected);
  const [sinConexionVisible, setSinConexionVisible] = useState(false);
  const avisoSinConexionRef = useRef<ReturnType<typeof setTimeout>>();
  const [matchData, setMatchData] = useState<any>(null);
  const [sets, setSets] = useState<SetPartido[]>([]);
  const [showHistory, setShowHistory] = useState(false);
  const [capturaOuts, setCapturaOuts] = useState(false);
  // En el celular, lo que no se usa en cada punto se abre en un panel.
  const [panel, setPanel] = useState<'outs' | 'sets' | 'mas' | null>(null);
  const botonPanel = useRef<HTMLButtonElement | null>(null);
  // Si se queda sin contenido (se cerró el set, se borraron todos), que no reaparezca solo más tarde.
  useEffect(() => {
    if (panel === 'outs' && !sets.some(s => s.estadoSet === 'en_juego')) setPanel(null);
    if (panel === 'sets' && !sets.some(s => s.estadoSet === 'finalizado')) setPanel(null);
  }, [panel, sets]);
  const [showSetTimerOnOverlay, setShowSetTimerOnOverlay] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [videoUrlInput, setVideoUrlInput] = useState('');
  const [savingVideoUrl, setSavingVideoUrl] = useState(false);
  const [confirmAction, setConfirmAction] = useState<
    | { type: 'deleteSet'; setId: string }
    | { type: 'reopenSet'; setId: string }
    | { type: 'resetMatch' }
    | { type: 'finalizeMatch' }
    | { type: 'changePeriod'; newPeriod: number }
    | { type: 'changeWinner'; setId: string; winner: 'local' | 'visitante' | 'empate' }
    | null
  >(null);
  // Cerrar un set va directo al marcador y al aire: un toque equivocado no tiene que alcanzar.
  // Primer toque "arma" el botón, el segundo (dentro de 3 s) confirma. Sin modal, para no frenar
  // a la mesa en pleno partido.
  const [setArmado, setSetArmado] = useState<'local' | 'visitante' | 'empate' | null>(null);
  const setArmadoTimer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(setArmadoTimer.current), []);
  const [timeEditModal, setTimeEditModal] = useState<{ kind: 'match' | 'set'; value: string } | null>(null);

  const { state: timersState, controllerActions } = useDriftFreeTimers({
    mode: 'controller',
    matchId,
    socket,
    initialMatchTime: 20 * 60,
    initialSetTime: 3 * 60,
    initialPeriod: 1
  });

  const { matchTime, setTimer, suddenDeathTime, period, isMatchRunning, isSetRunning, isSuddenDeathActive, suddenDeathMode } = timersState;
  // Refs to avoid infinite dependency loops in callbacks
  const matchDataRef = useRef<any>(null);
  useEffect(() => { matchDataRef.current = matchData; }, [matchData]);
  
  const periodRef = useRef(period);
  useEffect(() => { periodRef.current = period; }, [period]);

  const hasInitialized = useRef(false);

  // Debounce hook for preventing double-clicks
  const { debounce } = useDebounce(600);

  const formatTime = (seconds: number) => {
    const m = Math.floor(seconds / 60); const s = seconds % 60; return `${m.toString().padStart(2,'0')}:${s.toString().padStart(2,'0')}`;
  };

  const loadMatchData = useCallback(async () => {
    if (!matchId) return;
    try {
      const data: any = await authFetch(`/partidos/${matchId}`);
      setMatchData(data);
      setLocalScore(data.marcadorLocal || 0);
      setVisitorScore(data.marcadorVisitante || 0);
      setVideoUrlInput(data.videoUrl || '');

      // Ranked Match Sync Logic: el reloj ranked se deriva de la hora real de inicio,
      // que el servidor no conoce, así que lo restaura la mesa.
      // Los partidos normales NO se restauran desde acá: el servidor es la fuente de verdad
      // (timer:request_sync lo rehidrata desde la base si no lo tiene en memoria). Mandar un
      // SET_MATCH_TIME calculado con datos guardados pisaba el reloj en vivo con cada recarga.
      const isRanked = !!data.isRanked;
      const meta = data.rankedMeta || {};
      const matchDuration = meta.matchDuration || data.timerMatchValue || 1200; // default 20m

      if (isRanked && meta.startTime) {
        const startTs = new Date(meta.startTime).getTime();
        const elapsedSinceStart = Math.floor((Date.now() - startTs) / 1000);
        const restored = Math.max(0, matchDuration - elapsedSinceStart);
        controllerActions?.setMatchTimeManual(restored);
      }
      
      if (data.period && data.period !== periodRef.current) controllerActions?.changePeriod(data.period);
    } catch (err) {
      console.error(err);
    }
  }, [matchId, controllerActions]);

  const loadSets = useCallback(async (restore = false) => {
    if (!matchId) return undefined;
    setIsLoading(true);
    try {
      const data = await listSets(matchId);
      setSets(data);
      let localPts = 0, visitPts = 0;
      data.forEach(s => {
        if (s.estadoSet !== 'finalizado') return;
        if (matchDataRef.current?.modalidad === 'Cloth') {
          if (s.ganadorSet === 'local') localPts += 2; else if (s.ganadorSet === 'visitante') visitPts += 2; else if (s.ganadorSet === 'empate') { localPts++; visitPts++; }
        } else {
          if (s.ganadorSet === 'local') localPts++; else if (s.ganadorSet === 'visitante') visitPts++;
        }
      });
      setLocalScore(localPts); setVisitorScore(visitPts);
      
      if (restore) {
        // Special logic for Ranked Match sync
        const currentMatchData = matchDataRef.current;
        if (currentMatchData?.isRanked && currentMatchData?.rankedMeta?.startTime) {
          const totalFinishedDuration = data.reduce((sum, s) => {
            if (s.estadoSet !== 'finalizado') return sum;
            return sum + (s.duracionReal || (s as any).lastSetDuration || 0);
          }, 0);
          
          const matchStartTs = new Date(currentMatchData.rankedMeta.startTime).getTime();
          const totalElapsed = Math.floor((Date.now() - matchStartTs) / 1000);
          const currentSetElapsed = Math.max(0, totalElapsed - totalFinishedDuration);
          const setLimit = currentMatchData.rankedMeta.setDuration || 180;

          if (currentSetElapsed >= setLimit) {
            controllerActions?.setSetTimeManual(0);
            controllerActions?.setSuddenDeathMode(true);
            controllerActions?.startSuddenDeath();
          } else {
            controllerActions?.setSetTimeManual(setLimit - currentSetElapsed);
            if (currentMatchData.timerMatchRunning) controllerActions?.startSetIfNeeded();
          }
        }
        // Partidos normales: el reloj del set también lo restaura el servidor (ver loadMatchData).
      }
      return { local: localPts, visitante: visitPts };
    } catch (err) {
      console.error(err);
      return undefined;
    } finally {
      setIsLoading(false);
    }
  }, [matchId, controllerActions]);

  useEffect(() => { if (!matchId) navigate('/config'); }, [matchId, navigate]);
  
  useEffect(() => {
    const initialize = async () => {
      if (!matchId || hasInitialized.current) return;
      hasInitialized.current = true;
      setIsLoading(true);
      try {
        await loadMatchData();
        await loadSets(true);
      } finally {
        setIsLoading(false);
      }
    };
    initialize();
  }, [matchId, loadMatchData, loadSets]);

  // Banner de "sin conexión": con el socket caído, lo que se toca en la mesa no llega al servidor
  // ni a la transmisión, y antes el único aviso era un punto de 8px. Espera unos segundos antes de
  // mostrarse para no titilar en microcortes ni mientras conecta al abrir la pantalla.
  useEffect(() => {
    if (isConnected) {
      clearTimeout(avisoSinConexionRef.current);
      if (sinConexionVisible) {
        setSinConexionVisible(false);
        addToast({ type: 'success', message: 'Conexión recuperada: reloj sincronizado.' });
      }
      return;
    }
    avisoSinConexionRef.current = setTimeout(() => setSinConexionVisible(true), 2000);
    return () => clearTimeout(avisoSinConexionRef.current);
  }, [isConnected, sinConexionVisible, addToast]);

  useEffect(() => {
    if (!matchId) return;
    const onConnect = () => {
      setIsConnected(true);
      socket.emit('join_match', matchId);
      // Al reconectar, traer el estado real del reloj: lo que pasó mientras estábamos
      // desconectados no llegó por timer:update.
      socket.emit('timer:request_sync', matchId);
    };
    const onDisconnect = () => setIsConnected(false);
    
    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    
    if (socket.connected) onConnect(); else socket.connect();
    
    return () => {
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      clearTimeout(avisoSinConexionRef.current);
    };
  }, [matchId]);

  // Persist timers state to backend without emitting (hook emission handles broadcast)
  // REMOVED: Server is now authoritative and persists state automatically.
  /* const saveTimerState = ... */


  const startNewSetInternal = async (autoStart = false) => {
    if (!matchId || isSaving) return;
    const nextSetNumber = sets.length + 1;
    setIsSaving(true);
    try {
      const created = await createSet(matchId, nextSetNumber);
      addToast({ type: 'success', message: `Set ${nextSetNumber} iniciado` });
      
      // Optimistic update to make it feel faster
      setSets(prev => [...prev, created]);
      
      // Timer is automatically reset to default (3:00) by backend when creating new set
      // Only pause set timer, not match timer
      controllerActions?.pauseSetOnly();
      
      if (autoStart) {
        if (matchData?.modalidad === 'Foam' && !suddenDeathMode) {
          // No action needed
        } else {
          controllerActions?.startSetIfNeeded();
        }
      }
    } catch (err: any) { 
      console.error('Error starting new set:', err);
      // If it's a duplicate set error, just reload the list to recover
      if (err.message?.includes('Ya existe') || err.message?.includes('duplicate')) {
         await loadSets(false);
      } else {
         addToast({ type: 'error', message: 'Error al iniciar set' }); 
      }
    } finally { 
      setIsSaving(false); 
      // Background sync to ensure everything is correct
      loadSets(false).catch(() => {});
    }
  };
  const startNewSet = debounce(startNewSetInternal, 'startNewSet');

  const finishSetInternal = async (setId: string, winner: 'local' | 'visitante' | 'empate') => {
    if (isSaving) return;
    setIsSaving(true);
    try {
      // 1. Pause set/sudden death timer immediately
      controllerActions?.pauseSetOnly();

      // 2. Calculate points and update UI immediately (Optimistic Score)
      let ptsLocal = 0, ptsVisit = 0;
      if (matchData.modalidad === 'Cloth') { 
        if (winner === 'local') ptsLocal = 2; else if (winner === 'visitante') ptsVisit = 2; else { ptsLocal = 1; ptsVisit = 1; } 
      } else { 
        if (winner === 'local') ptsLocal = 1; else if (winner === 'visitante') ptsVisit = 1; 
      }
      
      const newScoreLocal = localScore + ptsLocal;
      const newScoreVisitor = visitorScore + ptsVisit;

      // Update local state and emit to socket immediately
      setLocalScore(newScoreLocal);
      setVisitorScore(newScoreVisitor);
      socket.emit('score:update', { matchId, localScore: newScoreLocal, visitorScore: newScoreVisitor });

      // 3. Fire API calls in parallel or sequence
      await finishSetApi(setId, winner);
      
      let title = 'SET FINALIZADO'; 
      let subtitle = '';
      if (winner === 'local') subtitle = `Set para ${matchData.equipoLocal.nombre}`; 
      else if (winner === 'visitante') subtitle = `Set para ${matchData.equipoVisitante.nombre}`; 
      else subtitle = 'Set Empatado';
      
      showOverlay(socket, matchId, 'SET_WINNER', { title, subtitle });
      
      // Update match record in background
      authFetch(`/partidos/${matchId}`, { 
        method: 'PUT', 
        body: { marcadorLocal: newScoreLocal, marcadorVisitante: newScoreVisitor } 
      }).catch(e => console.error('Error guardando marcador', e));

      addToast({ type: 'success', message: winner === 'empate' ? 'Set empatado' : subtitle });
      
      // 4. Reload sets to ensure sync
      await loadSets();
    } catch (err) { 
      console.error('Error finishing set:', err);
      addToast({ type: 'error', message: 'Error al finalizar set' }); 
      // Rollback on error? (Optional)
    } finally { 
      setIsSaving(false); 
    }
  };
  const finishSet = debounce(finishSetInternal, 'finishSet');

  // Desde el panel de outs también se puede dar el ganador, y eso cierra el set en el servidor. Sin
  // traerlo, la mesa lo seguía mostrando abierto y «Finalizar partido» guardaba el marcador viejo.
  const alCambiarOuts = async (setId: string) => {
    if (!matchId) return;
    try {
      const guardado = (await listSets(matchId)).find((s) => s._id === setId);
      if (guardado?.estadoSet !== 'finalizado') return;
      const marcador = await loadSets();
      if (!marcador) return;
      socket.emit('score:update', { matchId, localScore: marcador.local, visitorScore: marcador.visitante });
      await authFetch(`/partidos/${matchId}`, { method: 'PUT', body: { marcadorLocal: marcador.local, marcadorVisitante: marcador.visitante } });
      addToast({ type: 'success', message: 'Set cerrado con el ganador de las marcas' });
    } catch (err) {
      console.error('Error al actualizar el marcador desde los outs:', err);
      addToast({ type: 'error', message: 'No se pudo actualizar el marcador' });
    }
  };
  const tocarGanadorSet = (setId: string, winner: 'local' | 'visitante' | 'empate') => {
    clearTimeout(setArmadoTimer.current);
    if (setArmado === winner) {
      setSetArmado(null);
      void finishSet(setId, winner);
      return;
    }
    setSetArmado(winner);
    setArmadoTimer.current = setTimeout(() => setSetArmado(null), 3000);
  };

  const deleteSetInternal = async (setId: string) => { setIsSaving(true); try { await deleteSetApi(setId); addToast({ type: 'success', message: 'Set eliminado' }); await loadSets(); } catch { addToast({ type: 'error', message: 'Error al eliminar set' }); } finally { setIsSaving(false); } };
  const deleteSet = (setId: string) => setConfirmAction({ type: 'deleteSet', setId });

  const reopenSetInternal = async (setId: string) => { setIsSaving(true); try { await reopenSetApi(setId); addToast({ type: 'success', message: 'Set reabierto' }); await loadSets(); } catch { addToast({ type: 'error', message: 'Error al reabrir set' }); } finally { setIsSaving(false); } };
  const reopenSet = (setId: string) => setConfirmAction({ type: 'reopenSet', setId });
  
  const changeSetWinnerInternal = async (setId: string, newWinner: 'local' | 'visitante' | 'empate') => { setIsSaving(true); try { await changeWinnerApi(setId, newWinner); addToast({ type: 'success', message: 'Ganador actualizado' }); await loadSets(); } catch { addToast({ type: 'error', message: 'Error al actualizar ganador' }); } finally { setIsSaving(false); } };
  const changeSetWinner = debounce(changeSetWinnerInternal, 'changeSetWinner');

  const pauseMatch = (reason: 'TIMEOUT' | 'REVIEW' | 'GENERIC', team?: 'local' | 'visitante') => {
    // El motivo queda en el registro del reloj de juego del partido (se ve después en el video).
    controllerActions?.pauseAll(
      reason === 'TIMEOUT' ? { motivo: 'time_out', lado: team } : reason === 'REVIEW' ? { motivo: 'revision' } : { motivo: 'otro' },
    );
    // saveTimerState removed
    if (reason === 'GENERIC') return;
    const overlayType: 'TIMEOUT' | 'REVIEW' = reason === 'TIMEOUT' ? 'TIMEOUT' : 'REVIEW';
    let subtitle = reason === 'TIMEOUT' ? `Pedido por ${team === 'local' ? matchData.equipoLocal.nombre : matchData.equipoVisitante.nombre}` : 'Juego Detenido';
    showOverlay(socket, matchId, overlayType, { title: overlayType === 'TIMEOUT' ? 'TIEMPO FUERA' : 'REVISIÓN ARBITRAL', subtitle });
    addToast({ type: 'success', message: overlayType === 'TIMEOUT' ? 'Time out enviado al overlay' : 'Revisión enviada al overlay' });
  };

  const toggleMatch = async () => {
    if (isMatchRunning) {
      pauseMatch('GENERIC');
    } else {
      controllerActions?.startOrResume();
      hideOverlay(socket, matchId, 'ALL');
      if (sets.length === 0) {
        await startNewSet(true);
      } else {
        const current = sets.find(s => s.estadoSet === 'en_juego');
        if (current) {
          if (matchData?.modalidad === 'Foam' && setTimer === 0 && suddenDeathMode) {
            controllerActions?.startSuddenDeath();
          } else {
            controllerActions?.startSetIfNeeded();
          }
        } else {
          // No active set, just match timer runs
        }
      }
    }
  };

  const guardarVideoUrl = async () => {
    if (!matchId) return;
    if (videoUrlInput && !extraerYoutubeId(videoUrlInput)) {
      addToast({ type: 'error', message: 'El link no parece ser un link de YouTube válido' });
      return;
    }
    setSavingVideoUrl(true);
    try {
      await authFetch(`/partidos/${matchId}`, { method: 'PUT', body: { videoUrl: videoUrlInput } });
      setMatchData((prev: any) => (prev ? { ...prev, videoUrl: videoUrlInput } : prev));
      addToast({ type: 'success', message: 'Link de video guardado' });
    } catch (e) {
      console.error('Error guardando video', e);
      addToast({ type: 'error', message: 'No se pudo guardar el link de video' });
    } finally {
      setSavingVideoUrl(false);
    }
  };

  const resetMatch = () => {
    if (!matchId) return;
    setConfirmAction({ type: 'resetMatch' });
  };

  const resetMatchInternal = async () => {
    if (!matchId) return;
    for (const s of sets) { await authFetch(`/set-partido/${s._id}`, { method: 'DELETE' }); }
    controllerActions?.resetAll();
    setLocalScore(0); setVisitorScore(0); setSets([]);
    try { await authFetch(`/partidos/${matchId}`, { method: 'PUT', body: { marcadorLocal: 0, marcadorVisitante: 0, timerMatchValue: timersState.duracionTiempo ?? 20 * 60, timerMatchRunning: false, timerMatchLastUpdate: new Date(), period: 1 } }); } catch (e) { console.error('Error reset match', e); }
    socket.emit('score:update', { matchId, localScore: 0, visitorScore: 0 });
    // Manual emit removed; hook will emit updated state on resetAll state change
    addToast({ type: 'success', message: 'Partido Reiniciado' });
  };

  const finalizeMatch = () => {
    if (!matchId || !matchData) return;
    setConfirmAction({ type: 'finalizeMatch' });
  };

  const finalizeMatchInternal = async () => {
    if (!matchId || !matchData) return;
    setIsSaving(true);
    try {
      let avisoLlave: string | undefined;
      // 1. Stop all timers
      controllerActions?.pauseAll();

      if (matchData.isRanked) {
        // 2. Finalizar por la ruta ranked, que aplica el rating. Los sets no se mandan: ya están
        // guardados con su ganador y su duración, y el marcador sale de ahí.
        const res: any = await authFetch(`/ranked/match/${matchId}/finalize`, {
          method: 'POST',
          body: {
            marcadorLocal: localScore,
            marcadorVisitante: visitorScore,
            creadoPor: 'mesa-de-control',
            startTime: matchData.rankedMeta?.startTime || Date.now()
          }
        });

        if (!res.ok) {
          throw new Error(res.message || 'Error al finalizar');
        }
      } else {
        // Partido no ranked: el endpoint /ranked/match/:id/finalize rechaza
        // partidos con isRanked=false, así que cerramos por la vía estándar.
        const guardado: { avisoLlave?: string } | undefined = await authFetch(`/partidos/${matchId}`, {
          method: 'PUT',
          body: {
            estado: 'finalizado',
            marcadorLocal: localScore,
            marcadorVisitante: visitorScore,
            marcadorModificadoManualmente: true
          }
        });
        avisoLlave = guardado?.avisoLlave;
      }

      // Se sale de la mesa: el aviso tiene que sobrevivir al cambio de pantalla.
      // En una llave, un empate no deja pasar a nadie: hay que saberlo ahí mismo.
      avisarEnApp(avisoLlave ? { type: 'warning', message: avisoLlave } : { type: 'success', message: 'Partido finalizado con éxito' });
      // Hide overlay and navigate
      hideOverlay(socket, matchId, 'ALL');
      navigate('/config');
    } catch (e: any) {
      console.error('Error finalizando:', e);
      addToast({ type: 'error', message: e.message || 'Error al finalizar partido' });
    } finally {
      setIsSaving(false);
    }
  };

  const updateMatchTimeManual = () => setTimeEditModal({ kind: 'match', value: '' });
  const updateSetTimeManual = () => setTimeEditModal({ kind: 'set', value: '' });

  const handleConfirmTimeEdit = () => {
    if (!timeEditModal) return;
    const val = timeEditModal.value;
    if (val && !isNaN(+val)) {
      const seconds = Math.floor(parseFloat(val) * 60);
      if (timeEditModal.kind === 'match') controllerActions?.setMatchTimeManual(seconds);
      else controllerActions?.setSetTimeManual(seconds);
    }
    setTimeEditModal(null);
  };

  const changePeriod = (newPeriod: number) => {
    if (period === newPeriod) return;
    setConfirmAction({ type: 'changePeriod', newPeriod });
  };

  const executeConfirmedAction = async () => {
    const action = confirmAction;
    setConfirmAction(null);
    if (!action) return;
    switch (action.type) {
      case 'deleteSet':
        await debounce(deleteSetInternal, 'deleteSet')(action.setId);
        break;
      case 'reopenSet':
        await debounce(reopenSetInternal, 'reopenSet')(action.setId);
        break;
      case 'resetMatch':
        await resetMatchInternal();
        break;
      case 'finalizeMatch':
        await finalizeMatchInternal();
        break;
      case 'changeWinner':
        await changeSetWinner(action.setId, action.winner);
        break;
      case 'changePeriod':
        controllerActions?.changePeriod(action.newPeriod);
        addToast({ type: 'info', message: `Cambiado a ${action.newPeriod}º Tiempo` });
        break;
      default:
        break;
    }
  };

  const CONFIRM_ACTION_COPY: Record<string, { title: string; message: string; confirmLabel: string; variant: 'danger' | 'primary' | 'default' }> = {
    deleteSet: { title: 'Eliminar set', message: '¿Eliminar este set? Esta acción no se puede deshacer.', confirmLabel: 'Eliminar', variant: 'danger' },
    reopenSet: { title: 'Reabrir set', message: '¿Reabrir este set?', confirmLabel: 'Reabrir', variant: 'primary' },
    resetMatch: { title: 'Reiniciar partido', message: '⚠️ PELIGRO: se van a borrar todos los sets y el marcador de este partido. ¿Reiniciar partido?', confirmLabel: 'Reiniciar', variant: 'danger' },
    finalizeMatch: { title: 'Finalizar partido', message: '¿Finalizar el partido? El resultado queda guardado como el final y se ve en todas las apps.', confirmLabel: 'Finalizar', variant: 'primary' },
    changeWinner: { title: 'Cambiar ganador del set', message: '¿Cambiar el ganador de este set? El marcador del partido se recalcula.', confirmLabel: 'Cambiar', variant: 'primary' },
    changePeriod: { title: 'Cambiar de tiempo', message: `¿Cambiar de tiempo? Esto reiniciará el reloj del partido.`, confirmLabel: 'Cambiar', variant: 'primary' },
  };

  const toggleOverlaySetTimer = (e: React.ChangeEvent<HTMLInputElement>) => {
    const enabled = e.target.checked;
    setShowSetTimerOnOverlay(enabled);
    socket.emit('overlay:config', { matchId, showSetTimer: enabled });
  };

  if (!matchData || isLoading) return (
    <div className="h-dvh flex items-center justify-center bg-slate-50">
      <div className="flex flex-col items-center gap-2">
        <div className="w-8 h-8 border-4 border-brand-600 border-t-transparent rounded-full animate-spin"></div>
        <span className="text-slate-500 text-sm">Cargando partido...</span>
      </div>
    </div>
  );
  if (!permisos.sets) return (
    <div className="mx-auto max-w-md p-8 text-center">
      <p className="font-semibold text-slate-800">No tenés la mesa de este partido</p>
      <p className="mt-1 text-sm text-slate-500">Pedile a quien organiza que te asigne como mesa, árbitro o planillero.</p>
      <button type="button" onClick={() => navigate('/config')} className="mt-4 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700">Volver a mis partidos</button>
    </div>
  );
  const currentSet = sets.find(s => s.estadoSet === 'en_juego');

  // Las piezas de la mesa. Cada una existe una sola vez; abajo se acomodan según el ancho.
  const haySetsFinalizados = sets.some(s => s.estadoSet === 'finalizado');

  // Timeline de sets: puntitos de color en vez de una lista expandible
  const setsJugados = (
    <div className="flex flex-wrap justify-center items-center gap-1 min-h-[24px]">
      {/* El nombre del ganador va visible debajo del número (abreviado): el hover no existe en tablet. */}
      {sets.filter(s => s.estadoSet === 'finalizado').map((s) => {
        const nombreGanador = s.ganadorSet === 'local' ? matchData.equipoLocal?.nombre : s.ganadorSet === 'visitante' ? matchData.equipoVisitante?.nombre : undefined;
        return (
          <div key={s._id} className="flex flex-col items-center gap-0.5 w-8" title={nombreGanador ?? 'Empate'}>
            <div
              className={`w-6 h-6 rounded-full flex items-center justify-center text-2xs font-bold text-white shadow-sm ${
                s.ganadorSet === 'local' ? 'bg-red-500' : s.ganadorSet === 'visitante' ? 'bg-blue-500' : 'bg-slate-400'
              }`}
            >
              {s.numeroSet}
            </div>
            <span className="text-2xs font-semibold text-slate-600 leading-none truncate max-w-full">
              {nombreGanador ? nombreGanador.slice(0, 3).toUpperCase() : 'EMP'}
            </span>
          </div>
        );
      })}
      {sets.filter(s => s.estadoSet === 'finalizado').length === 0 && (
        <span className="text-2xs text-muted italic">Esperando sets...</span>
      )}
      {currentSet && <span className="text-2xs font-bold text-green-600 animate-pulse bg-green-50 px-2 py-0.5 rounded-full ml-1">EN JUEGO</span>}
    </div>
  );

  const edicionDeSets = (
    <div className="mt-2 space-y-1 pr-1 border-t border-slate-100 pt-2">
      {sets.filter(s => s.estadoSet === 'finalizado').map(s => (
        <div key={s._id} className="p-2 bg-slate-50 rounded border border-slate-100 text-xs group">
          <div className="flex justify-between items-center mb-1">
            <span className="font-bold text-slate-600">Set {s.numeroSet}</span>
            <div className="flex gap-1">
              <button onClick={() => reopenSet(s._id)} className="text-brand-600 hover:bg-brand-100 p-4 -m-1 rounded" title="Reabrir" aria-label={`Reabrir el set ${s.numeroSet}`}><svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"/></svg></button>
              <button onClick={() => deleteSet(s._id)} className="text-red-600 hover:bg-red-100 p-4 -m-1 rounded" title="Eliminar" aria-label={`Eliminar el set ${s.numeroSet}`}><svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/></svg></button>
            </div>
          </div>
          <div className="flex gap-1">
            <button onClick={() => s.ganadorSet !== 'local' && setConfirmAction({ type: 'changeWinner', setId: s._id, winner: 'local' })} className={`min-h-11 min-w-0 truncate flex-1 py-1 px-2 rounded text-center border ${s.ganadorSet === 'local' ? 'bg-red-600 text-white border-red-600' : 'bg-white text-slate-500 border-slate-200 hover:border-red-300'}`}>{matchData.equipoLocal?.nombre}</button>
            <button onClick={() => s.ganadorSet !== 'visitante' && setConfirmAction({ type: 'changeWinner', setId: s._id, winner: 'visitante' })} className={`min-h-11 min-w-0 truncate flex-1 py-1 px-2 rounded text-center border ${s.ganadorSet === 'visitante' ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-500 border-slate-200 hover:border-blue-300'}`}>{matchData.equipoVisitante?.nombre}</button>
          </div>
        </div>
      ))}
    </div>
  );

  // Marcador centrado por equipo, con el reloj de set en el medio
  const marcador = (
    <div className="flex items-center justify-center gap-2 sm:gap-5 py-3">
      <div className="flex flex-col items-center gap-1 flex-1 min-w-0">
        <span className="text-2xs font-black text-red-600 uppercase tracking-tight truncate max-w-full">{matchData.equipoLocal?.nombre}</span>
        <div className="w-20 h-20 md:w-16 md:h-16 flex items-center justify-center text-4xl md:text-3xl font-black rounded-xl bg-red-50 border border-red-100 text-red-700 tabular-nums">{localScore}</div>
      </div>
      <div className="flex flex-col items-center gap-0.5 px-1 shrink-0">
        <span className="text-2xs font-bold text-brand-400 uppercase tracking-wider">Set</span>
        <span className={`font-mono text-2xl md:text-xl font-bold ${isSuddenDeathActive ? 'text-purple-600 animate-pulse' : (isSetRunning ? 'text-brand-700' : 'text-brand-300')}`}>{isSuddenDeathActive ? `+${formatTime(suddenDeathTime)}` : formatTime(setTimer)}</span>
        <button onClick={updateSetTimeManual} className="[touch-action:manipulation] active:scale-95 text-brand-300 hover:text-brand-500 p-[15px] -my-2" title="Editar tiempo de set manualmente" aria-label="Editar el reloj del set"><svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z"/></svg></button>
      </div>
      <div className="flex flex-col items-center gap-1 flex-1 min-w-0">
        <span className="text-2xs font-black text-blue-600 uppercase tracking-tight truncate max-w-full">{matchData.equipoVisitante?.nombre}</span>
        <div className="w-20 h-20 md:w-16 md:h-16 flex items-center justify-center text-4xl md:text-3xl font-black rounded-xl bg-blue-50 border border-blue-100 text-blue-700 tabular-nums">{visitorScore}</div>
      </div>
    </div>
  );

  // Sin conexión, el marcador en pantalla es el último confirmado por el servidor, no el real:
  // se lo marca como desactualizado para que nadie lo lea como vigente.
  const avisoMarcador = isConnected ? null : (
    <p role="status" className="text-center text-xs font-semibold text-red-700 -mt-1 mb-1">
      Marcador sin confirmar: se muestra el último valor guardado
    </p>
  );

  // Acción principal: arrancar set, elegir ganador, o iniciar el próximo
  const accionPrincipal = currentSet ? (
    (!isSetRunning && !isSuddenDeathActive && isMatchRunning) ? (
      <button onClick={() => { controllerActions?.startSetIfNeeded(); }} className="[touch-action:manipulation] active:scale-95 w-full bg-brand-600 text-white py-3 rounded-lg font-bold text-base hover:bg-brand-700 shadow-md animate-pulse flex flex-col items-center gap-0.5">
        <span>⏱️ Arrancar cronómetro del Set {currentSet.numeroSet}</span>
        <span className="text-[11px] font-normal opacity-80 normal-case">El reloj del partido ya está corriendo por separado</span>
      </button>
    ) : (
      <div className={`grid ${matchData.modalidad === 'Cloth' ? 'grid-cols-3' : 'grid-cols-2'} gap-2`}>
        <button onClick={() => tocarGanadorSet(currentSet._id, 'local')} aria-pressed={setArmado === 'local'} disabled={isSaving} className={`[touch-action:manipulation] active:scale-95 bg-red-600 text-white min-w-0 min-h-16 rounded-lg font-bold py-3 hover:bg-red-700 transition shadow-sm flex flex-col items-center justify-center ${isSaving ? 'opacity-50 cursor-not-allowed' : ''} ${setArmado === 'local' ? 'ring-4 ring-amber-400 ring-offset-2' : ''}`}><span className="truncate max-w-full px-1">{matchData.equipoLocal?.nombre}</span>{setArmado === 'local' ? <span className="text-2xs font-black">¿Seguro? Tocá de nuevo</span> : <span className="text-2xs font-normal opacity-75">Gana Set +{matchData.modalidad === 'Cloth' ? '2' : '1'}</span>}</button>
        <button onClick={() => tocarGanadorSet(currentSet._id, 'visitante')} aria-pressed={setArmado === 'visitante'} disabled={isSaving} className={`[touch-action:manipulation] active:scale-95 bg-blue-600 text-white min-w-0 min-h-16 rounded-lg font-bold py-3 hover:bg-blue-700 transition shadow-sm flex flex-col items-center justify-center ${isSaving ? 'opacity-50 cursor-not-allowed' : ''} ${setArmado === 'visitante' ? 'ring-4 ring-amber-400 ring-offset-2' : ''}`}><span className="truncate max-w-full px-1">{matchData.equipoVisitante?.nombre}</span>{setArmado === 'visitante' ? <span className="text-2xs font-black">¿Seguro? Tocá de nuevo</span> : <span className="text-2xs font-normal opacity-75">Gana Set +{matchData.modalidad === 'Cloth' ? '2' : '1'}</span>}</button>
        {matchData.modalidad === 'Cloth' && <button onClick={() => tocarGanadorSet(currentSet._id, 'empate')} aria-pressed={setArmado === 'empate'} disabled={isSaving} className={`[touch-action:manipulation] active:scale-95 bg-slate-600 text-white min-w-0 min-h-16 rounded-lg font-bold py-3 hover:bg-slate-700 transition shadow-sm flex flex-col items-center justify-center ${isSaving ? 'opacity-50 cursor-not-allowed' : ''} ${setArmado === 'empate' ? 'ring-4 ring-amber-400 ring-offset-2' : ''}`}><span>Empate</span>{setArmado === 'empate' ? <span className="text-2xs font-black">¿Seguro? Tocá de nuevo</span> : <span className="text-2xs font-normal opacity-75">+1 c/u</span>}</button>}
      </div>
    )
  ) : (
    <button onClick={() => startNewSet(false)} disabled={isSaving} className={`[touch-action:manipulation] active:scale-95 w-full bg-green-600 text-white rounded-lg font-bold text-lg py-4 hover:bg-green-700 shadow-sm flex items-center justify-center gap-2 ${isSaving ? 'opacity-50 cursor-not-allowed' : ''}`}><svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M14.752 11.168l-3.197-2.132A1 1 0 0010 9.87v4.263a1 1 0 001.555.832l3.197-2.132a1 1 0 000-1.664l-3-2z"/><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z"/></svg><span>Iniciar Set {sets.length + 1}</span></button>
  );

  const capturaDeOuts = currentSet && matchId ? (
    <CapturaSetOficial
      key={currentSet._id}
      api={apiCaptura}
      fetcher={fetcherCaptura}
      partidoId={matchId}
      setPartidoId={currentSet._id}
      origen="en_vivo"
      onCambio={() => void alCambiarOuts(currentSet._id)}
    />
  ) : null;

  const verSetEnOverlay = (
    <label className="flex min-h-11 items-center gap-2 px-2 text-xs text-slate-600 cursor-pointer md:min-h-0 md:gap-1 md:px-0 md:text-2xs" title="Mostrar/Ocultar Timer de Set en Overlay">
      <input type="checkbox" className="h-5 w-5 md:h-4 md:w-4" checked={showSetTimerOnOverlay} onChange={toggleOverlaySetTimer} />
      <span>Ver Set en Overlay</span>
    </label>
  );

  const muerteSubita = matchData.modalidad === 'Foam' ? (
    <label className="flex min-h-11 items-center gap-2 px-2 text-xs text-slate-600 cursor-pointer md:min-h-0 md:gap-1 md:px-0 md:text-2xs">
      <input type="checkbox" className="h-5 w-5 md:h-4 md:w-4" checked={suddenDeathMode} onChange={e => {
        const enabled = e.target.checked; controllerActions?.setSuddenDeathMode(enabled); localStorage.setItem(`suddenDeathMode_${matchId}`, String(enabled));
        if (enabled) {
          if (isMatchRunning) {
            if (setTimer > 0) { controllerActions?.startSetIfNeeded(); }
            else { controllerActions?.startSuddenDeath(); }
          }
        } else { controllerActions?.pauseAll(); }
      }} />
      <span>Muerte Súbita</span>
    </label>
  ) : null;

  const cerrarPartido = permisos.resultado ? (
    <button
      onClick={finalizeMatch}
      disabled={isSaving}
      className="[touch-action:manipulation] active:scale-95 w-full bg-emerald-600 text-white font-black py-3 rounded-lg hover:bg-emerald-700 transition shadow-md uppercase tracking-widest text-sm disabled:opacity-50"
    >
      {isSaving ? 'Guardando...' : '🏁 Finalizar Partido'}
    </button>
  ) : (
    <p className="text-center text-xs text-slate-500">El partido lo cierra el árbitro o el planillero.</p>
  );

  const relojPartido = (
    <div className="flex items-center justify-between gap-2">
      <div className="flex items-center gap-1">
        <button onClick={() => changePeriod(1)} aria-pressed={period === 1} aria-label="Primer tiempo" className={`[touch-action:manipulation] active:scale-95 min-h-11 min-w-11 text-xs font-bold px-3 py-1.5 rounded transition-colors ${period === 1 ? 'bg-brand-600 text-white' : 'bg-slate-100 text-slate-500 hover:bg-slate-200'}`}>1T</button>
        <button onClick={() => changePeriod(2)} aria-pressed={period === 2} aria-label="Segundo tiempo" className={`[touch-action:manipulation] active:scale-95 min-h-11 min-w-11 text-xs font-bold px-3 py-1.5 rounded transition-colors ${period === 2 ? 'bg-brand-600 text-white' : 'bg-slate-100 text-slate-500 hover:bg-slate-200'}`}>2T</button>
      </div>
      <div className="flex flex-col items-end">
        <span className="text-2xs font-bold text-muted uppercase tracking-wider">Reloj de Partido</span>
        <div className="flex items-center gap-1.5">
          <span className={`font-mono text-2xl sm:text-3xl font-bold leading-none ${isMatchRunning ? 'text-slate-800' : 'text-muted'}`}>{formatTime(matchTime)}</span>
          <button onClick={updateMatchTimeManual} className="[touch-action:manipulation] active:scale-95 text-muted hover:text-slate-500 p-3.5 -m-2.5" title="Editar tiempo de partido manualmente" aria-label="Editar el reloj del partido"><svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z"/></svg></button>
        </div>
      </div>
      <button
        onClick={toggleMatch}
        className={`[touch-action:manipulation] active:scale-95 flex items-center gap-2 min-h-11 px-3 sm:px-4 py-2.5 rounded-full font-bold text-sm shadow-md transition-all shrink-0 ${isMatchRunning ? 'bg-slate-100 text-slate-600 hover:bg-slate-200' : 'bg-green-500 text-white hover:bg-green-600 hover:shadow-green-200'}`}
      >
        {isMatchRunning ? (
          <><svg className="w-4 h-4" fill="currentColor" viewBox="0 0 20 20"><path fillRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zM7 8a1 1 0 012 0v4a1 1 0 11-2 0V8zm5-1a1 1 0 00-1 1v4a1 1 0 102 0V8a1 1 0 00-1-1z" clipRule="evenodd" /></svg><span>Pausar<span className="sr-only sm:not-sr-only"> Partido</span></span></>
        ) : (
          <><svg className="w-4 h-4" fill="currentColor" viewBox="0 0 20 20"><path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zM9.555 7.168A1 1 0 008 8v4a1 1 0 001.555.832l3-2a1 1 0 000-1.664l-3-2z" clipRule="evenodd" /></svg><span>Iniciar<span className="sr-only sm:not-sr-only"> Partido</span></span></>
        )}
      </button>
    </div>
  );

  // Preview de lo que se ve en el overlay/OBS: es solo para confirmar, no se toca durante el punto
  const vistaPrevia = (
    <details className="bg-white border border-slate-200 rounded-lg p-2 group">
      <summary className="text-2xs text-slate-500 font-bold uppercase tracking-wide cursor-pointer select-none list-none flex min-h-10 items-center gap-1 md:min-h-0">
        <svg className="w-3 h-3 transition-transform group-open:rotate-90" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M9 5l7 7-7 7"/></svg>
        Vista previa del Overlay
      </summary>
      <div className="mt-2 pt-2 border-t border-slate-100">
        <OverlayScoreboard matchData={matchData} score={{ local: localScore, visitor: visitorScore }} timers={timersState} inline />
      </div>
    </details>
  );

  // Datos de referencia: se chequean una vez al empezar, no hace falta que ocupen lugar fijo
  const datosDelPartido = (
    <details className="bg-white border border-slate-200 rounded-lg p-2 group">
      <summary className="text-2xs text-slate-500 font-bold uppercase tracking-wide cursor-pointer select-none list-none flex min-h-10 items-center gap-1 md:min-h-0">
        <svg className="w-3 h-3 transition-transform group-open:rotate-90" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M9 5l7 7-7 7"/></svg>
        Datos del partido
      </summary>
      <div className="mt-2 pt-2 border-t border-slate-100 grid grid-cols-3 sm:grid-cols-5 gap-2 text-xs text-center">
        <div className="bg-slate-50 p-1.5 rounded"><span className="text-muted block text-2xs uppercase">Competencia</span><span className="font-semibold text-slate-700 truncate block">{matchData.competencia?.nombre || '-'}</span></div>
        <div className="bg-slate-50 p-1.5 rounded"><span className="text-muted block text-2xs uppercase">Fase</span><span className="font-semibold text-slate-700 truncate block">{matchData.fase?.nombre || '-'}</span></div>
        <div className="bg-slate-50 p-1.5 rounded"><span className="text-muted block text-2xs uppercase">Modalidad</span><span className="font-semibold text-slate-700 truncate block">{matchData.modalidad}</span></div>
        <div className="bg-slate-50 p-1.5 rounded"><span className="text-muted block text-2xs uppercase">Cat</span><span className="font-semibold text-slate-700 truncate block">{matchData.categoria}</span></div>
        <div className="bg-slate-50 p-1.5 rounded col-span-3 sm:col-span-1"><span className="text-muted block text-2xs uppercase">Estado</span><span className={`font-bold ${matchData.estado === 'en_juego' ? 'text-green-600' : 'text-slate-600'}`}>{matchData.estado?.replace('_',' ').toUpperCase()}</span></div>
      </div>
      {permisos.video && (
        <div className="mt-2 pt-2 border-t border-slate-100 flex gap-2 items-center">
          <input
            type="text"
            value={videoUrlInput}
            onChange={(e) => setVideoUrlInput(e.target.value)}
            placeholder="Link de YouTube en vivo"
            className="flex-1 text-xs border border-slate-200 rounded px-2 py-1.5"
          />
          <button
            onClick={guardarVideoUrl}
            disabled={savingVideoUrl}
            className="text-xs font-bold text-white bg-brand-600 hover:bg-brand-700 disabled:opacity-50 px-3 py-1.5 rounded whitespace-nowrap"
          >
            {savingVideoUrl ? 'Guardando...' : 'Guardar video'}
          </button>
        </div>
      )}
    </details>
  );

  const zonaDeRiesgo = permisos.resultado ? (
    <details className="bg-red-50/60 border border-red-100 rounded-lg p-2 group">
      <summary className="text-[11px] text-red-500 font-bold uppercase tracking-wide cursor-pointer select-none list-none flex min-h-10 items-center gap-1 md:min-h-0">
        <svg className="w-3 h-3 transition-transform group-open:rotate-90" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M9 5l7 7-7 7"/></svg>
        Zona de riesgo
      </summary>
      <div className="mt-2 pt-2 border-t border-red-100">
        <button onClick={resetMatch} className="w-full text-xs text-red-600 hover:text-white hover:bg-red-600 border border-red-300 px-3 py-2.5 rounded transition-colors font-bold">⚠️ Reiniciar Partido (borra todos los sets)</button>
      </div>
    </details>
  ) : null;

  const TITULO_PANEL = { outs: `Outs del set ${currentSet?.numeroSet ?? ''}`, sets: 'Sets anteriores', mas: 'Más opciones' };
  const abrirPanel = (cual: 'outs' | 'sets' | 'mas') => (e: React.MouseEvent<HTMLButtonElement>) => {
    botonPanel.current = e.currentTarget;
    setPanel(cual);
  };
  const cerrarPanel = () => {
    setPanel(null);
    botonPanel.current?.focus();
  };
  const BOTON_PANEL = '[touch-action:manipulation] active:scale-95 min-h-11 px-1 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-700 disabled:opacity-40';

  return (
    <div className="h-dvh bg-slate-50 flex flex-col overflow-hidden">
      {aviso && (
        <button
          type="button"
          onClick={() => setAviso(null)}
          className={`fixed left-12 right-2 top-[calc(0.125rem+env(safe-area-inset-top))] z-[100] min-h-11 rounded-lg border px-3 py-1 text-left text-sm font-semibold shadow-lg ${aviso.type === 'error' ? 'border-red-200 bg-red-50 text-red-900' : aviso.type === 'success' ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-slate-200 bg-white text-slate-900'}`}
        >
          <span role={aviso.type === 'error' ? 'alert' : 'status'}>{aviso.message}</span>
          <span className="sr-only"> (tocar para cerrar)</span>
        </button>
      )}
      <header className="bg-white border-b border-slate-200 px-2 sm:px-4 py-2 flex items-center gap-2 shrink-0 min-h-12">
        <button onClick={() => navigate('/config')} className="text-muted hover:text-slate-600 p-3 -m-2 shrink-0" aria-label="Volver"><svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M10 19l-7-7m0 0l7-7m-7 7h18"/></svg></button>
        {/* En mobile, lo que identifica el partido (equipos) importa más que el título de la pantalla */}
        <div className="flex-1 min-w-0 leading-tight">
          <p className="text-sm font-bold text-slate-800 truncate">{matchData.equipoLocal?.nombre} <span className="text-muted font-normal">vs</span> {matchData.equipoVisitante?.nombre}</p>
          <p className="text-2xs text-muted hidden sm:block">Mesa de Control</p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {isSaving && (
            <div className="flex items-center gap-1 text-xs text-brand-600 bg-brand-50 px-2 py-1 rounded animate-pulse">
              <div className="w-3 h-3 border-2 border-brand-600 border-t-transparent rounded-full animate-spin"></div>
              <span className="hidden sm:inline">Guardando...</span>
            </div>
          )}
          <div className="flex items-center gap-1.5 shrink-0">
            <span aria-hidden="true" className={`w-2.5 h-2.5 rounded-full ${isConnected ? 'bg-green-500' : 'bg-red-500 animate-pulse'}`} />
            <span className={`text-xs font-semibold ${isConnected ? 'text-green-700' : 'text-red-700'}`}>
              {isConnected ? 'En línea' : 'Sin conexión'}
            </span>
          </div>
        </div>
      </header>
      {sinConexionVisible && (
        <div role="alert" className="bg-red-600 text-white px-3 py-3 sm:px-4 flex items-start gap-3 shrink-0">
          <svg aria-hidden="true" className="w-6 h-6 shrink-0 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v4m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" /></svg>
          <div className="min-w-0">
            <p className="font-black text-base leading-tight">Sin conexión: la mesa está en pausa</p>
            <p className="text-sm text-red-50 mt-0.5">
              Lo que toques no llega: el reloj y el marcador de la transmisión no se actualizan.
              Estamos reconectando solos; no recargues la página.
            </p>
          </div>
        </div>
      )}
      <main className={`flex-1 min-h-0 p-2 overflow-y-auto overflow-x-hidden bg-slate-100 ${esCelular ? 'flex flex-col' : ''}`}>
        {/* Con el socket caído se deshabilitan todos los controles (el fieldset deshabilita los
            botones e inputs de adentro): un toque que no llega es peor que uno que no se puede hacer. */}
        <fieldset
          disabled={!isConnected}
          aria-label="Controles de la mesa"
          className={`m-0 min-w-0 border-0 p-0 transition-opacity ${esCelular ? 'flex min-h-[27rem] flex-1 flex-col gap-2' : ''} ${isConnected ? '' : 'opacity-50'}`}
        >
        {esCelular ? (
          <>
            {/* Celular: todo lo que se usa durante el punto entra sin scroll. El marcador toma el alto que
                sobra y lo demás queda a un toque. En pantallas muy bajas manda el alto mínimo y scrollea <main>. */}
            <div className="shrink-0 rounded-lg border border-slate-200 bg-white p-3 shadow-sm">{relojPartido}</div>
            <div className="flex min-h-0 flex-1 flex-col overflow-y-auto rounded-xl border border-emerald-100 bg-white p-3 shadow-sm">
              {setsJugados}
              <div className="my-auto">
                {marcador}
                {avisoMarcador}
              </div>
              {muerteSubita ? <div className="flex shrink-0 justify-center">{muerteSubita}</div> : null}
            </div>
            <div className="shrink-0">{accionPrincipal}</div>
            <div className="grid shrink-0 grid-cols-3 gap-2">
              <button onClick={() => pauseMatch('TIMEOUT','local')} className="[touch-action:manipulation] active:scale-95 min-h-11 px-1 bg-orange-100 text-orange-800 text-xs font-bold rounded hover:bg-orange-200">Time Out Local</button>
              <button onClick={() => pauseMatch('REVIEW')} className="[touch-action:manipulation] active:scale-95 min-h-11 px-1 bg-purple-100 text-purple-800 text-xs font-bold rounded hover:bg-purple-200">Revisión</button>
              <button onClick={() => pauseMatch('TIMEOUT','visitante')} className="[touch-action:manipulation] active:scale-95 min-h-11 px-1 bg-orange-100 text-orange-800 text-xs font-bold rounded hover:bg-orange-200">Time Out Visita</button>
            </div>
            <div className="grid shrink-0 grid-cols-3 gap-2">
              <button type="button" aria-haspopup="dialog" disabled={!currentSet} onClick={abrirPanel('outs')} className={BOTON_PANEL}>Marcar outs</button>
              <button type="button" aria-haspopup="dialog" disabled={!haySetsFinalizados} onClick={abrirPanel('sets')} className={BOTON_PANEL}>Editar sets</button>
              <button type="button" aria-haspopup="dialog" onClick={abrirPanel('mas')} className={BOTON_PANEL}>Más</button>
            </div>
          </>
        ) : (
        <div className="grid grid-cols-12 gap-2 max-w-7xl mx-auto">
          <div className="order-2 col-span-5 flex flex-col gap-2">
            {/* "Cancha en Vivo": inspirado en el controlador de partidos ranked de Overtime-Organizaciones —
                timeline compacta de sets + marcador centrado por equipo, en vez de una lista larga y botones sueltos. */}
            <div className="bg-white rounded-xl shadow-sm border border-emerald-100 p-3 flex flex-col overflow-hidden min-h-[300px]">
              {setsJugados}
              {haySetsFinalizados && (
                <button onClick={() => setShowHistory(!showHistory)} className="text-2xs text-muted hover:text-slate-600 underline self-center mt-1">
                  {showHistory ? 'Ocultar edición de sets' : 'Editar sets anteriores'}
                </button>
              )}
              {showHistory && haySetsFinalizados && edicionDeSets}
              {marcador}
              {avisoMarcador}
              <div className="flex-1 flex flex-col justify-end">{accionPrincipal}</div>
              {currentSet && (
                <div className="mt-3 border-t border-slate-100 pt-2">
                  <button
                    type="button"
                    onClick={() => setCapturaOuts((v) => !v)}
                    aria-expanded={capturaOuts}
                    className="text-sm font-semibold text-brand-700 hover:underline"
                  >
                    {capturaOuts ? 'Ocultar outs del set' : `Marcar outs del set ${currentSet.numeroSet} (vivos en vivo)`}
                  </button>
                  {capturaOuts && <div className="mt-2">{capturaDeOuts}</div>}
                </div>
              )}
              {/* Toggles secundarios, discretos al pie de la tarjeta */}
              <div className="flex items-center justify-center gap-4 mt-3 pt-2 border-t border-slate-100">
                {verSetEnOverlay}
                {muerteSubita}
              </div>
            </div>

            {/* Timeouts y Revisión: se piden en cualquier momento del punto, por eso van pegados a Cancha en Vivo */}
            <div className="bg-white rounded-lg shadow-sm border border-slate-200 p-2 flex flex-col gap-2">
              <div className="grid grid-cols-2 gap-2">
                <button onClick={() => pauseMatch('TIMEOUT','local')} className="[touch-action:manipulation] active:scale-95 min-h-11 px-1 bg-orange-100 text-orange-800 text-xs font-bold rounded hover:bg-orange-200">Time Out Local</button>
                <button onClick={() => pauseMatch('TIMEOUT','visitante')} className="[touch-action:manipulation] active:scale-95 min-h-11 px-1 bg-orange-100 text-orange-800 text-xs font-bold rounded hover:bg-orange-200">Time Out Visita</button>
                <button onClick={() => pauseMatch('REVIEW')} className="col-span-2 [touch-action:manipulation] active:scale-95 min-h-11 px-1 bg-purple-100 text-purple-800 text-xs font-bold rounded hover:bg-purple-200">Revisión Arbitral</button>
              </div>
              <div className="pt-2 border-t border-slate-100">{cerrarPartido}</div>
            </div>
          </div>

          <div className="order-1 col-span-7 flex flex-col gap-2">
            <div className="bg-white rounded-lg shadow-sm border border-slate-200 p-3 sticky top-0 z-20">{relojPartido}</div>
            {vistaPrevia}
            {datosDelPartido}
            {zonaDeRiesgo}
          </div>
        </div>
        )}
        </fieldset>
      </main>

      <Overlay
        isOpen={esCelular && panel !== null}
        onClose={cerrarPanel}
        presentacion="hoja"
        title={panel ? TITULO_PANEL[panel] : ''}
      >
        {/* El panel se dibuja fuera del <fieldset> de la mesa: sin conexión se deshabilita acá también. */}
        <fieldset disabled={!isConnected} aria-label="Controles del panel" className={`m-0 min-w-0 space-y-3 border-0 p-0 ${isConnected ? '' : 'opacity-50'}`}>
          {panel === 'outs' ? capturaDeOuts : null}
          {panel === 'sets' ? edicionDeSets : null}
          {panel === 'mas' ? (
            <>
              {cerrarPartido}
              <div className="flex min-h-11 items-center">{verSetEnOverlay}</div>
              {vistaPrevia}
              {datosDelPartido}
              {zonaDeRiesgo}
            </>
          ) : null}
        </fieldset>
      </Overlay>

      <ConfirmModal
        isOpen={!!confirmAction}
        title={confirmAction ? CONFIRM_ACTION_COPY[confirmAction.type].title : ''}
        message={confirmAction ? CONFIRM_ACTION_COPY[confirmAction.type].message : ''}
        confirmLabel={confirmAction ? CONFIRM_ACTION_COPY[confirmAction.type].confirmLabel : 'Confirmar'}
        variant={confirmAction ? CONFIRM_ACTION_COPY[confirmAction.type].variant : 'default'}
        onConfirm={executeConfirmedAction}
        onCancel={() => setConfirmAction(null)}
      />

      {timeEditModal && (
        <ModalBase
          isOpen={!!timeEditModal}
          onClose={() => setTimeEditModal(null)}
          title={timeEditModal.kind === 'match' ? 'Editar tiempo de partido' : 'Editar tiempo de set'}
          size="sm"
        >
          <div className="p-4 space-y-4">
            <label className="block text-sm text-slate-600">
              Minutos (ej. {timeEditModal.kind === 'match' ? '15.5' : '3'})
              <input
                type="number"
                step="0.1"
                autoFocus
                value={timeEditModal.value}
                onChange={(e) => setTimeEditModal({ ...timeEditModal, value: e.target.value })}
                onKeyDown={(e) => { if (e.key === 'Enter') handleConfirmTimeEdit(); }}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </label>
            <p className="text-xs text-amber-600 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
              ⚠️ Esto sobreescribe el reloj oficial {timeEditModal.kind === 'match' ? 'del partido' : 'del set'} ahora mismo.
            </p>
            <div className="flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setTimeEditModal(null)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600 hover:border-slate-300"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleConfirmTimeEdit}
                className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700"
              >
                Guardar
              </button>
            </div>
          </div>
        </ModalBase>
      )}
    </div>
  );
};

export default ControlPage;

