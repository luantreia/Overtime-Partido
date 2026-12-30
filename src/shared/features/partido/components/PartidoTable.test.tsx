import { render, screen } from '@testing-library/react';
import * as modulo from './PartidoTable';

const PartidoTable = ((modulo as any).default ?? (modulo as any).PartidoTable) as any;

it('muestra el día correcto, y la hora sólo si está cargada', () => {
  const partidos = [
    { _id: 'a', estado: 'programado', fecha: '2026-11-22T00:00:00.000Z' },
    { _id: 'b', estado: 'programado', fecha: new Date('2026-11-25T20:30').toISOString() },
  ];
  render(<PartidoTable partidos={partidos} selectedIds={new Set()} onToggleSelect={() => {}} onToggleSelectAll={() => {}} />);
  expect(screen.getAllByText(new Date(2026, 10, 22).toLocaleDateString('es-AR')).length).toBeGreaterThan(0);
  expect(new Set(screen.getAllByText(/^\d\d:\d\d$/).map((n) => n.textContent))).toEqual(new Set(['20:30']));
});
