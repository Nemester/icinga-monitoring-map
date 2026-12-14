import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { errorMessage, type UiConfig } from '@icinga-monitoring-map/shared';
import { api } from '../api/client';

const ConfigContext = createContext<UiConfig | null>(null);

export function ConfigProvider({ children }: { children: ReactNode }) {
  const [config, setConfig] = useState<UiConfig | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api
      .config()
      .then(setConfig)
      .catch((e: unknown) => setError(errorMessage(e)));
  }, []);
  if (error) return <div className="app-message">Could not load configuration: {error}</div>;
  if (!config) return <div className="app-message">Loading…</div>;
  return <ConfigContext.Provider value={config}>{children}</ConfigContext.Provider>;
}

export function useConfig(): UiConfig {
  const c = useContext(ConfigContext);
  if (!c) throw new Error('useConfig outside ConfigProvider');
  return c;
}
