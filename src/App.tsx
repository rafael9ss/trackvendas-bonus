import { lazy, Suspense, useEffect, useState } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { AppShell } from "./components/AppShell";
import { hasSupabaseConfig, supabase } from "./lib/supabase";

const LoginPage = lazy(() => import("./pages/LoginPage").then((module) => ({ default: module.LoginPage })));
const OnboardingPage = lazy(() => import("./pages/OnboardingPage").then((module) => ({ default: module.OnboardingPage })));
const SummaryPage = lazy(() => import("./pages/SummaryPage").then((module) => ({ default: module.SummaryPage })));
const MetaPage = lazy(() => import("./pages/MetaPage").then((module) => ({ default: module.MetaPage })));
const UtmsPage = lazy(() => import("./pages/UtmsPage").then((module) => ({ default: module.UtmsPage })));
const IntegrationsPage = lazy(() => import("./pages/IntegrationsPage").then((module) => ({ default: module.IntegrationsPage })));
const EventsPage = lazy(() => import("./pages/EventsPage").then((module) => ({ default: module.EventsPage })));

function ProtectedShell() {
  const demoMode = import.meta.env.VITE_DEMO_MODE === "true";
  const [authenticated, setAuthenticated] = useState(!hasSupabaseConfig && demoMode);
  const [checking, setChecking] = useState(hasSupabaseConfig);
  useEffect(() => {
    if (!supabase) return;
    void supabase.auth.getSession().then(({ data }) => { setAuthenticated(Boolean(data.session)); setChecking(false); });
    const { data } = supabase.auth.onAuthStateChange((_event, session) => setAuthenticated(Boolean(session)));
    return () => data.subscription.unsubscribe();
  }, []);
  if (checking) return <div className="route-loading" role="status">Validando sessão…</div>;
  if (!hasSupabaseConfig && !demoMode) return <div className="route-loading" role="alert">O painel ainda não foi instalado. Rode npm run instalar (ou npm run demo para ver com dados de mentira).</div>;
  return authenticated ? <AppShell /> : <Navigate to="/login" replace />;
}

export function App() {
  return (
    <Suspense fallback={<div className="route-loading" role="status">Carregando painel…</div>}><Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route element={<ProtectedShell />}>
        <Route path="/onboarding" element={<OnboardingPage />} />
        <Route path="/resumo" element={<SummaryPage />} />
        <Route path="/meta" element={<MetaPage />} />
        <Route path="/utms" element={<UtmsPage />} />
        <Route path="/integracoes" element={<IntegrationsPage />} />
        <Route path="/eventos" element={<EventsPage />} />
      </Route>
      <Route path="/" element={<Navigate to="/resumo" replace />} />
      <Route path="*" element={<Navigate to="/resumo" replace />} />
    </Routes></Suspense>
  );
}
