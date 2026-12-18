import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { communityApi, type Account, type AccountState } from '../api/community';
import { userFacingError } from '../api/userFacingError';

type SignInLink = { token: string };

interface AccountContextValue {
  state: AccountState | null;
  error: string;
  profileOpen: boolean;
  setProfileOpen: (open: boolean) => void;
  signInLink: SignInLink | null;
  clearLink: (link: SignInLink | null) => void;
  setUser: (user: Account | null) => void;
  refresh: () => Promise<void>;
}
const AccountContext = createContext<AccountContextValue | null>(null);

export function AccountProvider({children}: {children: ReactNode}) {
  const [state, setState] = useState<AccountState | null>(null);
  const [error, setError] = useState('');
  const [signInLink, setSignInLink] = useState<SignInLink | null>(null);
  const [profileOpen, setProfileOpen] = useState(() => new URLSearchParams(location.search).get('community') === 'profile');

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
    const readLink = () => {
      const token = new URLSearchParams(location.hash.slice(1)).get('sign-in');
      if (token === null) return;
      setSignInLink({token});
      setProfileOpen(true);
      const url = new URL(location.href);
      url.hash = '';
      history.replaceState(history.state, '', url);
    };
    readLink();
    window.addEventListener('hashchange', readLink);
    return () => {
      controller.abort();
      window.removeEventListener('hashchange', readLink);
    };
  }, []);

  return <AccountContext.Provider value={{
    state, error, profileOpen, setProfileOpen, signInLink, refresh,
    clearLink: link => setSignInLink(current => current === link ? null : current),
    setUser: user => setState(previous => ({enabled: true, canSend: previous?.canSend ?? true, user})),
  }}>{children}</AccountContext.Provider>;
}

export function useAccount() {
  const account = useContext(AccountContext);
  if (!account) throw new Error('AccountProvider is required.');
  return account;
}
