import React from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { ControlPage } from './features/control/ControlPage';
import { BroadcastPage } from './features/broadcast/BroadcastPage';
import { OverlayPage } from './features/overlay/OverlayPage';
import { CameraCapturePage } from './features/camera';
import LoginPage from './features/auth/pages/LoginPage';
import OlvidePasswordPage from './features/auth/pages/OlvidePasswordPage';
import ResetPasswordPage from './features/auth/pages/ResetPasswordPage';
import RegisterPage from './features/auth/pages/RegisterPage';
import { AuthProvider, useAuth } from './app/providers/AuthContext';
import { ToastProvider } from './shared/components/Toast/ToastProvider';

import BarraNavegacion from './shared/components/BarraNavegacion';
import { ConfigPage } from './features/config/ConfigPage';
import ErrorBoundary from './shared/components/ErrorBoundary';

const IconoPartidos = (props: React.SVGProps<SVGSVGElement>) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} {...props}>
    <path strokeLinecap="round" strokeLinejoin="round" d="M6.75 3v2.25M17.25 3v2.25M3 18.75V7.5a2.25 2.25 0 0 1 2.25-2.25h13.5A2.25 2.25 0 0 1 21 7.5v11.25m-18 0A2.25 2.25 0 0 0 5.25 21h13.5A2.25 2.25 0 0 0 21 18.75m-18 0v-7.5A2.25 2.25 0 0 1 5.25 9h13.5A2.25 2.25 0 0 1 21 11.25v7.5" />
  </svg>
);

const ProtectedRoute = ({ children }: { children: JSX.Element }) => {
  const { isAuthenticated, loading } = useAuth();
  const location = useLocation();

  if (loading) return <div className="p-4">Cargando...</div>;
  if (!isAuthenticated) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }
  return children;
};

function AppContent() {
  const { user, logout, isAuthenticated } = useAuth();

  return (
    <Routes>
      {/* Ruta Overlay: Sin Layout, pantalla completa, pública (o protegida si se desea) */}
      <Route path="/overlay" element={<OverlayPage />} />
      {/* Consola de transmisión: elige cámara al aire y gráficos. Requiere login (el servidor además exige permiso sobre el partido). */}
      <Route path="/broadcast" element={<ProtectedRoute><BroadcastPage /></ProtectedRoute>} />

      {/* Mesa de control: ocupa la pantalla entera, sin la barra de la app. Se sale con «Volver». */}
      <Route path="/control" element={<ProtectedRoute><ControlPage /></ProtectedRoute>} />

      {/* Rutas de Cámara: Públicas para acceso desde móviles */}
      <Route path="/camera/:matchId/:slot" element={<CameraCapturePage />} />

      {/* Rutas de Autenticación */}
      <Route path="/login" element={<LoginPage />} />
      <Route path="/olvide-password" element={<OlvidePasswordPage />} />
      <Route path="/reset-password/:token" element={<ResetPasswordPage />} />
      <Route path="/register" element={<RegisterPage />} />

      {/* Rutas de Gestión: Con Layout y Protegidas */}
      <Route path="*" element={
        <ProtectedRoute>
          <div className="min-h-dvh bg-slate-50">
            <BarraNavegacion
              simple
              marca="OT"
              nombre="Overtime Partido"
              bajada="Control de partido en vivo"
              inicio="/config"
              principales={[{ to: '/config', label: 'Mis partidos', Icon: IconoPartidos }]}
              autenticado={isAuthenticated}
              cuenta={user?.nombre || user?.email}
              onSalir={logout}
            />

            <div className="container mx-auto mt-4">
              <Routes>
                <Route path="/" element={<Navigate to="/config" replace />} />
                <Route path="/config" element={<ConfigPage />} />
                <Route path="/stats" element={<Navigate to="/config" replace />} />
              </Routes>
            </div>
          </div>
        </ProtectedRoute>
      } />
    </Routes>
  );
}

function App() {
  return (
    <Router>
      <ToastProvider>
        <AuthProvider>
          <ErrorBoundary>
            <React.Suspense fallback={<div className="p-6 text-center">Cargando módulo...</div>}>
              <AppContent />
            </React.Suspense>
          </ErrorBoundary>
        </AuthProvider>
      </ToastProvider>
    </Router>
  );
}

export default App;
