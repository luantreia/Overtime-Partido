import React from 'react';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ConfigPage } from './ConfigPage';
import { ToastProvider } from '../../shared/components/Toast/ToastProvider';
import { authFetch } from '../../shared/utils/authFetch';

jest.mock('../../shared/utils/authFetch', () => ({ authFetch: jest.fn() }));
const pedir = authFetch as jest.Mock;

const ver = async (partido: Record<string, unknown>) => {
  pedir.mockResolvedValue([{ _id: 'p1', estado: 'en_juego', equipoLocal: { _id: 'a', nombre: 'A' }, equipoVisitante: { _id: 'b', nombre: 'B' }, ...partido }]);
  render(<ToastProvider><MemoryRouter><ConfigPage /></MemoryRouter></ToastProvider>);
  // La tabla de escritorio; la lista del celular usa las mismas acciones.
  const tabla = await screen.findByRole('table');
  return within(tabla).getAllByRole('button').map((b) => b.textContent);
};

it('sin partidos: no da a entender que nunca tuvo', async () => {
  pedir.mockResolvedValue([]);
  render(<ToastProvider><MemoryRouter><ConfigPage /></MemoryRouter></ToastProvider>);
  expect(await screen.findByText('No tenés partidos pendientes')).toBeTruthy();
});

describe('herramientas según el rol en el partido', () => {
  it('mesa: sólo la mesa', async () => {
    const botones = await ver({ misRoles: ['mesa'], misPermisos: ['match.sets', 'match.stats', 'match.view_private'] });
    expect(botones).toEqual(['Mesa', 'Stats', 'Overlay']);
    expect(screen.queryByText(/Sala de overlay/)).toBeNull();
  });

  it('transmisión: broadcast y sala, sin mesa', async () => {
    const botones = await ver({ misRoles: ['transmision'], misPermisos: ['match.broadcast', 'match.video', 'match.view_private'] });
    expect(botones).toEqual(['Broadcast', 'Stats', 'Overlay', '📡 A la sala']);
    expect(screen.getByText(/Sala de overlay/)).toBeTruthy();
  });

  it('árbitro: inicia el partido pero no carga la planilla ni edita', async () => {
    const botones = await ver({ estado: 'programado', misRoles: ['arbitro'], misPermisos: ['match.resultado', 'match.sets', 'match.view_private'] });
    expect(botones).toEqual(['Iniciar partido']);
  });

  it('planillero: inicia y carga la planilla antes de empezar', async () => {
    const botones = await ver({ estado: 'programado', misRoles: ['planillero'], misPermisos: ['match.lineup', 'match.sets', 'match.resultado', 'match.view_private'] });
    expect(botones).toEqual(['Iniciar partido', 'Planilla']);
  });

  it('quien organiza ve todo', async () => {
    const botones = await ver({ misRoles: [], misPermisos: ['match.*'] });
    expect(botones).toEqual(['Mesa', 'Broadcast', 'Planilla', 'Stats', 'Overlay', '📡 A la sala', 'Editar']);
  });
});
