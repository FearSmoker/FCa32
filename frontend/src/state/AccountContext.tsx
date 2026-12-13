import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { communityApi, type Account, type AccountState } from '../api/community';
import { userFacingError } from '../api/userFacingError';

interface AccountContextValue {
  state: AccountState | null;
  error: string;
  profileOpen: boolean;
  setProfileOpen: (open: boolean) => void;
  linkToken: string | null;
  clearLink: () => void;
  setUser: (user: Account | null) => void;
  refresh: () => Promise<void>;
}
const AccountContext = createContext<AccountContextValue | null>(null);

export function AccountProvider({children}: {children: ReactNode}) {
  const [state, setState] = useState<AccountState | null>(null);
  const [error, setError] = useState('');
  const [linkToken, setLinkToken] = useState(() => new URLSearchParams(location.hash.slice(1)).get('sign-in'));
  const [profileOpen, setProfileOpen] = useState(() =>
    !!linkToken || new URLSearchParams(location.search).get('community') === 'profile');

  const refresh = async () => {
    setError('');
    try { setState(await communityApi.account()); }
    catch (err) { setError(userFacingError(err, 'The profile could not be loaded.')); }
  };

  useEffect(() => {
    const controller = new AbortController();
    void communityApi.account(controller.signal).then((next) => {
      if (!controller.signal.aborted) setState(next);
    }).catch(err => {
      if (!controller.signal.aborted) setError(userFacingError(err, 'The profile could not be loaded.'));
    });
    if (new URLSearchParams(location.hash.slice(1)).has('sign-in')) {
      const url = new URL(location.href);
      url.hash = '';
      history.replaceState(history.state, '', url);
    }
    return () => controller.abort();
  }, []);

  return <AccountContext.Provider value={{
    state, error, profileOpen, setProfileOpen, linkToken, clearLink: () => setLinkToken(null), refresh,
    setUser: user => setState(previous => ({enabled: true, canSend: previous?.canSend ?? true, user})),
  }}>{children}</AccountContext.Provider>;
}

export function useAccount() {
  const account = useContext(AccountContext);
  if (!account) throw new Error('AccountProvider is required.');
  return account;
}
