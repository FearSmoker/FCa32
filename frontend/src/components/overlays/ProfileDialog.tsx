import { useEffect, useState, type FormEvent } from 'react';
import { IdCard, LoaderCircle, MailCheck } from 'lucide-react';
import { communityApi } from '../../api/community';
import { ApiClientError } from '../../api/httpClient';
import { userFacingError } from '../../api/userFacingError';
import { useAccount } from '../../state/AccountContext';
import { useGame } from '../../state/GameContext';
import { AppDialog } from './AppDialog';

function isInvalidLink(err: unknown) {
  return err instanceof ApiClientError && err.payload.code === 'LINK_EXPIRED';
}

export function ProfileDialog() {
  const {state, error: profileError, profileOpen, setProfileOpen, signInLink, clearLink, setUser, refresh} = useAccount();
  const {setView} = useGame();
  const [email, setEmail] = useState('');
  const [handle, setHandle] = useState('');
  const [confirmation, setConfirmation] = useState<'sent' | 'resent' | null>(null);
  const [showEmailForm, setShowEmailForm] = useState(false);
  const [linkCheck, setLinkCheck] = useState<{ link: NonNullable<typeof signInLink>; invalid: boolean; message: string } | null>(null);
  const [linkAttempt, setLinkAttempt] = useState(0);
  const [signingOut, setSigningOut] = useState<'pending' | 'leaving' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const user = state?.user;
  const checked = linkCheck?.link === signInLink ? linkCheck : null;

  useEffect(() => {
    if (!signInLink || !profileOpen) return;
    const controller = new AbortController();
    setLinkCheck(null);
    setError('');
    void communityApi.checkLink(signInLink.token, controller.signal).then(() => {
      if (!controller.signal.aborted) setLinkCheck({ link: signInLink, invalid: false, message: '' });
    }).catch(err => {
      if (!controller.signal.aborted) setLinkCheck({ link: signInLink, invalid: isInvalidLink(err),
        message: userFacingError(err, 'Could not check this sign-in link. Please try again.') });
    });
    return () => controller.abort();
  }, [signInLink, linkAttempt, profileOpen]);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try { await action(); } catch (err) { setError(userFacingError(err, 'Please try again.')); }
    finally { setBusy(false); }
  };
  function send(resend = false) {
    void run(async () => { await communityApi.requestLink(email); setConfirmation(resend ? 'resent' : 'sent'); });
  }
  function saveHandle(event: FormEvent) {
    event.preventDefault();
    void run(async () => setUser((await communityApi.setHandle(handle)).user));
  }
  function showLinkForm(address: string) {
    setEmail(address);
    setConfirmation(null);
    setShowEmailForm(true);
    clearLink(signInLink);
    setError('');
  }

  function signOut() {
    setSigningOut('pending');
    void run(async () => {
      try { await communityApi.signOut(); }
      catch (err) { setSigningOut(null); throw err; }
      setSigningOut('leaving');
      if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
        await new Promise<void>(resolve => window.setTimeout(resolve, 240));
      }
      setProfileOpen(false);
      window.requestAnimationFrame(() => location.replace('/'));
    });
  }

  return <AppDialog open={profileOpen} onClose={() => setProfileOpen(false)} title="Your FCa32 profile"
    titleId="member-profile-title" maxWidth="520px" dismissible={!busy && !signingOut}>
    <div className="member-card" data-signing-out={signingOut ?? undefined}>
      <div className="member-card-heading">
        <IdCard size={23} aria-hidden="true" />
        <strong>{user?.handle ? '@' + user.handle : 'FCa32 membership'}</strong>
      </div>
      {signInLink ? !checked ? <p role="status">Checking your sign-in link…</p> : checked.message ? <>
        <p role="alert" className="community-error">{checked.message}</p>
        <button type="button" className="btn"
          onClick={checked.invalid ? () => showLinkForm(email || user?.email || '') : () => setLinkAttempt(i => i + 1)}>
          {checked.invalid ? 'Request a new link' : 'Retry link check'}
        </button>
      </> : <>
        <p>Continue with the sign-in link from your email.</p>
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void run(async () => {
          try { setUser((await communityApi.confirmLink(signInLink.token)).user); }
          catch (err) {
            if (!isInvalidLink(err)) throw err;
            setLinkCheck({ link: signInLink, invalid: true, message: userFacingError(err, 'This sign-in link is invalid.') });
            return;
          }
          clearLink(signInLink);
          setConfirmation(null);
          setShowEmailForm(false);
        })}>{busy ? 'Signing in…' : 'Complete sign-in'}</button>
      </> : user && !showEmailForm ? <>
        <p className="member-email">{user.email}</p>
        {!user.handle ? <form className="community-form" onSubmit={saveHandle}>
          <label>Choose your public handle
            <input required value={handle} onChange={event => setHandle(event.target.value)} minLength={3} maxLength={24}
              pattern="[A-Za-z0-9_]{3,24}" autoComplete="username" placeholder="your_handle" />
          </label>
          <button className="btn btn-primary" type="submit" disabled={busy}>Save handle</button>
        </form> : <div className="community-actions">
          {user.admin && <button type="button" className="btn btn-sm" disabled={busy || signingOut !== null}
            onClick={() => { setProfileOpen(false); setView('rating-review'); }}>Review queue</button>}
          <button type="button" className="btn btn-sm member-sign-out" disabled={busy || signingOut !== null} onClick={signOut}>
            {signingOut && <LoaderCircle size={15} className="member-sign-out-spinner" aria-hidden="true" />}
            {signingOut ? 'Signing out…' : 'Sign out'}
          </button>
          {signingOut && <span className="visually-hidden" role="status">Signing out</span>}
        </div>}
      </> : profileError ? <>
        <p role="alert">{profileError}</p>
        <button type="button" className="btn btn-sm" onClick={() => void refresh()}>Retry</button>
      </> : !state ? <p role="status">Loading your profile…</p>
        : !state.enabled || !state.canSend ? <p>Email sign-in is currently unavailable.</p>
        : confirmation ? <>
          <p className="community-icon-text" role="status"><MailCheck size={21} aria-hidden="true" />
            {confirmation === 'resent' ? 'A new sign-in link was sent. Check your inbox.' : 'Check your inbox for a sign-in link.'}</p>
          <div className="community-actions">
            <button type="button" className="btn btn-sm" disabled={busy} onClick={() => send(true)}>{busy ? 'Sending…' : 'Resend link'}</button>
            <button type="button" className="btn btn-sm" disabled={busy} onClick={() => showLinkForm('')}>Use a different email</button>
          </div>
        </> : <form className="community-form" onSubmit={event => { event.preventDefault(); send(); }}>
          <p>Sign in to keep stickers and track your ratings contributions. New members choose a handle after opening the link.</p>
          <label>Email address<input type="email" name="email" required autoComplete="email" maxLength={254} value={email}
            onChange={event => setEmail(event.target.value)} placeholder="you@example.com" /></label>
          <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Sending…' : 'Email me a sign-in link'}</button>
        </form>}
      {error && <p role="alert" className="community-error">{error}</p>}
    </div>
  </AppDialog>;
}
