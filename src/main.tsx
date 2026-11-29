import { createRoot } from 'react-dom/client';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { finishAuthCallback } from './auth';
import { useAccountSession } from './useAccountSession';
import type { AccountIdentity } from './useAccountSession';
import { AccountPlan } from './accountPlan';
import { Policy } from './Policy';
import { Account } from './Account';
import { App } from './App';
import { Landing } from './Landing';
import { initializeTheme } from './theme';
import './style.css';
import './dark-mode.css';

const OPENING_SCREEN_MS = 2_000;

function subscribe(callback: () => void) {
  window.addEventListener('hashchange', callback);
  return () => window.removeEventListener('hashchange', callback);
}

function currentView() {
  const hash = location.hash;
  if (['#terms', '#privacy', '#login', '#signup', '#account', '#app'].includes(hash)) return hash;
  const installed = matchMedia('(display-mode: standalone)').matches
    || (navigator as Navigator & { standalone?: boolean }).standalone;
  return installed || ['#overview', '#bills', '#schedule'].includes(location.hash) ? 'planner' : 'landing';
}

function LoadingPage({ message }: { message: string }) {
  return <main className="session-loading" role="status">
    <img src="/icons/billwise-mark.png" width="75" height="75" alt="" />
    <span>{message}</span>
  </main>;
}

function Workspace({ user, account }: { user: AccountIdentity; account: boolean }) {
  const [store] = useState(() => new AccountPlan(user.id));
  const { plan, status } = useSyncExternalStore(store.subscribe, store.read);
  useEffect(store.start, [store]);
  return <>
    {status && <div className="sync-status" role="status">{status}
      {status.includes('unavailable') && <button className="secondary" onClick={store.sync}>Retry sync</button>}
    </div>}
    {account ? <Account user={user} signup={false} verificationError="" initialError="" onTheme={store.saveTheme} />
      : <App plan={plan} store={store} />}
  </>;
}

function Entry({ callbackError, opening }: { callbackError: string; opening: boolean }) {
  const view = useSyncExternalStore(subscribe, currentView);
  const [initialError, setInitialError] = useState(callbackError);
  useEffect(() => {
    if (view !== '#login') setInitialError('');
  }, [view]);
  const { user, verificationError } = useAccountSession();
  const publicPage = view === 'landing' || view === '#privacy' || view === '#terms';
  let destination = '';
  if (!publicPage && user !== undefined) {
    if (!user && view !== '#login' && view !== '#signup') destination = '#login';
    if (user && ['#app', '#login', '#signup'].includes(view)) destination = '#overview';
  }
  useEffect(() => {
    if (destination) location.replace(destination);
  }, [destination]);
  if (opening) return <LoadingPage message="Opening BillWise…" />;
  if (view === 'landing') return <Landing />;
  if (view === '#terms' || view === '#privacy') return <Policy privacy={view === '#privacy'} />;
  if (user === undefined || destination) return <LoadingPage message="Opening BillWise…" />;
  if (user) return <Workspace key={user.id} user={user} account={view === '#account'} />;
  return <Account key={view} signup={view === '#signup'} user={user}
    verificationError={verificationError} initialError={initialError} />;
}

function Startup({ callback }: { callback: Promise<string> }) {
  const [opening, setOpening] = useState(true);
  const [callbackError, setCallbackError] = useState<string>();

  useEffect(() => {
    const timer = window.setTimeout(() => setOpening(false), OPENING_SCREEN_MS);
    void callback.then(setCallbackError);
    return () => window.clearTimeout(timer);
  }, [callback]);

  if (callbackError === undefined) {
    const signingIn = new URLSearchParams(location.search).get('auth') === 'callback';
    return <LoadingPage message={signingIn ? 'Finishing sign-in…' : 'Opening BillWise…'} />;
  }
  return <Entry callbackError={callbackError} opening={opening} />;
}

initializeTheme();
const root = document.getElementById('root');
if (!root) throw new Error('Missing app container.');
createRoot(root).render(<Startup callback={finishAuthCallback()} />);

if (import.meta.env.PROD && window.isSecureContext && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(error => {
      console.warn('BillWise offline setup failed.', error);
    });
  });
}
