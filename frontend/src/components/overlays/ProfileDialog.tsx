import { useState, type FormEvent } from 'react';
import { IdCard, MailCheck } from 'lucide-react';
import { communityApi } from '../../api/community';
import { userFacingError } from '../../api/userFacingError';
import { useAccount } from '../../state/AccountContext';
import { useGame } from '../../state/GameContext';
import { AppDialog } from './AppDialog';

export function ProfileDialog() {
  const {state, error: profileError, profileOpen, setProfileOpen, linkToken, clearLink, setUser, refresh} = useAccount();
  const {setView} = useGame();
  const [email, setEmail] = useState('');
  const [handle, setHandle] = useState('');
  const [confirmation, setConfirmation] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const user = state?.user;
  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try { await action(); } catch (err) { setError(userFacingError(err, 'Please try again.')); }
    finally { setBusy(false); }
  };
  function send(event: FormEvent) {
    event.preventDefault();
    void run(async () => { await communityApi.requestLink(email); setConfirmation(true); });
  }
  function saveHandle(event: FormEvent) {
    event.preventDefault();
    void run(async () => setUser((await communityApi.setHandle(handle)).user));
  }
  function openView(view: 'album' | 'ratings' | 'rating-review') {
    setProfileOpen(false);
    setView(view);
  }

  return <AppDialog open={profileOpen} onClose={() => setProfileOpen(false)} title="Your FCa32 profile"
    titleId="member-profile-title" maxWidth="520px" dismissible={!busy}>
    <div className="member-card">
      <div className="member-card-heading">
        <IdCard size={23} aria-hidden="true" />
        <strong>{user?.handle ? '@' + user.handle : 'FCa32 membership'}</strong>
      </div>
      {linkToken ? <>
        <p>Continue with the sign-in link from your email.</p>
        <button type="button" className="btn btn-primary" disabled={busy}
          onClick={() => void run(async () => {setUser((await communityApi.confirmLink(linkToken)).user);clearLink();setConfirmation(false);})}>
          {busy ? 'Signing in…' : 'Complete sign-in'}
        </button>
        {error && <button type="button" className="btn" onClick={() => {clearLink();setError('');}}>Request a new link</button>}
      </> : user ? <>
        <p className="member-email">{user.email}</p>
        {!user.handle && <form className="community-form" onSubmit={saveHandle}>
          <label>Choose your public handle
            <input required value={handle} onChange={event => setHandle(event.target.value)} minLength={3} maxLength={24}
              pattern="[A-Za-z0-9_]{3,24}" autoComplete="username" placeholder="your_handle" />
          </label>
          <button className="btn btn-primary" type="submit" disabled={busy}>Save handle</button>
        </form>}
        <div className="community-actions">
          <button type="button" className="btn btn-sm" onClick={() => openView('album')}>Sticker Album</button>
          <button type="button" className="btn btn-sm" onClick={() => openView('ratings')}>Ratings Community</button>
          {user.admin && <button type="button" className="btn btn-sm" onClick={() => openView('rating-review')}>Review queue</button>}
          <button type="button" className="btn btn-sm" disabled={busy}
            onClick={() => void run(async () => {await communityApi.signOut();setUser(null);setConfirmation(false);})}>Sign out</button>
        </div>
      </> : profileError ? <>
        <p role="alert">{profileError}</p>
        <button type="button" className="btn btn-sm" onClick={() => void refresh()}>Retry</button>
      </> : !state ? <p role="status">Loading your profile…</p>
        : !state.enabled || !state.canSend ? <p>Email sign-in is currently unavailable.</p>
        : confirmation ? <>
          <p className="community-icon-text" role="status"><MailCheck size={21} aria-hidden="true" /> Check your inbox for a sign-in link.</p>
          <button type="button" className="btn btn-sm" onClick={() => setConfirmation(false)}>Use a different email or resend</button>
        </> : <form className="community-form" onSubmit={send}>
          <p>Sign in to keep stickers and track your ratings contributions. New members choose a handle after opening the link.</p>
          <label>Email address<input type="email" name="email" required autoComplete="email" maxLength={254} value={email}
            onChange={event => setEmail(event.target.value)} placeholder="you@example.com" /></label>
          <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Sending…' : 'Email me a sign-in link'}</button>
        </form>}
      {error && <p role="alert" className="community-error">{error}</p>}
    </div>
  </AppDialog>;
}
