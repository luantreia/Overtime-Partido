import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ModalEditarPartido } from './ModalEditarPartido';
import { authFetch } from '../../../../utils/authFetch';

jest.mock('../../../../utils/authFetch', () => ({ authFetch: jest.fn() }));
jest.mock('../../../../components/Toast/ToastProvider', () => ({ useToast: () => ({ addToast: () => {} }) }));

const guardar = async (cambiar: () => void) => {
  const partido = { _id: 'p', estado: 'programado', fecha: '2026-11-21T23:30:00.000Z' } as any;
  render(<ModalEditarPartido partido={partido} isOpen onClose={() => {}} onSaved={() => {}} />);
  cambiar();
  fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));
  await waitFor(() => expect(authFetch).toHaveBeenCalled());
  return (authFetch as jest.Mock).mock.calls[0][1].body;
};

it('cambiar sólo el estado no mueve la fecha', async () => {
  const body = await guardar(() => fireEvent.change(screen.getByLabelText('Estado'), { target: { value: 'finalizado' } }));
  expect(body).toEqual({ estado: 'finalizado', fecha: undefined });
});

it('cambiar la hora la manda con zona horaria', async () => {
  const body = await guardar(() => fireEvent.change(screen.getByLabelText('Fecha y hora'), { target: { value: '2026-11-21T19:00' } }));
  expect(body.fecha).toBe(new Date('2026-11-21T19:00').toISOString());
});
