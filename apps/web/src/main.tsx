import { lazy, StrictMode, Suspense, useContext } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, Link, Outlet, RouterProvider, useLocation, useSearchParams } from 'react-router-dom';
// React Flow's base styles first, so global.css can override them.
import '@xyflow/react/dist/style.css';
import './styles/global.css';
import { ConfigProvider, useConfig } from './hooks/useConfig';
import { ThemeContext, useTheme, type ThemeChoice } from './hooks/useTheme';
import { MapListPage } from './pages/MapList';

// The canvas pages (React Flow) load on demand: the map list stays small.
const MapViewPage = lazy(() => import('./pages/MapView').then((m) => ({ default: m.MapViewPage })));
const MapEditorPage = lazy(() => import('./pages/MapEditor').then((m) => ({ default: m.MapEditorPage })));

function Shell({ setTheme }: { setTheme: (t: ThemeChoice) => void }) {
  const config = useConfig();
  const theme = useContext(ThemeContext);
  const [params] = useSearchParams();
  const location = useLocation();
  const kiosk = params.get('kiosk') === '1' && /^\/maps\/[^/]+$/.test(location.pathname);
  return (
    <div className={`app ${kiosk ? 'kiosk' : ''}`}>
      {!kiosk && (
        <header className="app-header">
          <Link to="/" className="brand">
            <img src="/favicon.svg" alt="" width={22} height={22} />
            Icinga Monitoring Map
          </Link>
          {config.mode === 'mock' && <span className="pill">mock data</span>}
          {!config.canEdit && <span className="pill">read-only</span>}
          <span className="spacer" />
          <label className="theme-select">
            <span className="visually-hidden">Theme</span>
            <select value={theme} onChange={(e) => setTheme(e.target.value as ThemeChoice)} aria-label="Theme">
              <option value="system">Theme: system</option>
              <option value="light">Theme: light</option>
              <option value="dark">Theme: dark</option>
            </select>
          </label>
        </header>
      )}
      <main className="app-main">
        <Suspense fallback={<div className="app-message muted">Loading…</div>}>
          <Outlet />
        </Suspense>
      </main>
    </div>
  );
}

function App() {
  const [theme, setTheme] = useTheme();
  return (
    <ThemeContext.Provider value={theme}>
      <ConfigProvider>
        <RouterProvider router={router(setTheme)} />
      </ConfigProvider>
    </ThemeContext.Provider>
  );
}

let routerInstance: ReturnType<typeof createBrowserRouter> | null = null;
/** Created once; the theme reaches pages through ThemeContext. */
function router(setTheme: (t: ThemeChoice) => void) {
  routerInstance ??= createBrowserRouter([
    {
      element: <Shell setTheme={setTheme} />,
      children: [
        { path: '/', element: <MapListPage /> },
        { path: '/maps/:id', element: <MapViewPage /> },
        { path: '/maps/:id/edit', element: <MapEditorPage /> },
        {
          path: '*',
          element: (
            <div className="app-message">
              Page not found. <Link to="/">All maps</Link>
            </div>
          ),
        },
      ],
    },
  ]);
  return routerInstance;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
