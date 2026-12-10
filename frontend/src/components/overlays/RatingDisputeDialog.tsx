import { userFacingError } from '../../api/userFacingError';
import React, { useEffect, useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { gameApi } from '../../api';
import { useGame } from '../../state/GameContext';
import type { SubmitDisputeRequest } from '../../types/api';
import { AppDialog } from './AppDialog';

export const RatingDisputeDialog: React.FC = () => {
  const { disputeTargetCard, setDisputeTargetCard, session, sticker, setInspectedCard } = useGame();
  const [selectedCardId, setSelectedCardId] = useState<string>('');
  const [category, setCategory] = useState<SubmitDisputeRequest['reasonCategory']>('ovr_too_low');
  const [suggestedOvr, setSuggestedOvr] = useState<string>('');
  const [comment, setComment] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (disputeTargetCard) {
      setSelectedCardId(disputeTargetCard.card_id);
      setSuggestedOvr(String(disputeTargetCard.ovr));
      setSubmitted(false);
      setError('');
      setComment('');
    }
  }, [disputeTargetCard]);

  const availableCards = sticker?.lineup.map((l) => l.card) ??
    session?.slots.filter((s) => s.card !== null).map((s) => s.card!) ??
    (disputeTargetCard ? [disputeTargetCard] : []);

  const activeCard =
    availableCards.find((c) => c.card_id === selectedCardId) ?? disputeTargetCard;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCard) return;
    setSubmitting(true);
    setError('');
    try {
      await gameApi.submitRatingDispute({
        sessionId: session?.sessionId,
        cardId: activeCard.card_id,
        suggestedOvr: suggestedOvr ? Number(suggestedOvr) : undefined,
        reasonCategory: category,
        comment: comment.trim(),
      });
      setSubmitted(true);
    } catch (error) {
      setError(userFacingError(error, 'Could not submit your dispute.'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AppDialog
      open={Boolean(disputeTargetCard)}
      onClose={() => setDisputeTargetCard(null)}
      title="Dispute Card Strength"
      titleId="dispute-title"
      maxWidth="520px"
    >
      {submitted ? (
        <div style={{ textAlign: 'center', paddingBlock: '1rem', display: 'grid', gap: '0.75rem' }}>
          <CheckCircle2 size={38} color="var(--success)" style={{ marginInline: 'auto' }} />
          <h2 className="font-display" style={{ fontSize: '1.35rem', textTransform: 'uppercase' }}>
            Dispute submitted
          </h2>
          <button
            type="button"
            className="btn btn-dark"
            style={{ justifySelf: 'center' }}
            onClick={() => setDisputeTargetCard(null)}
          >
            Done
          </button>
        </div>
      ) : (
        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
          <div>
            <label htmlFor="disp-card" className="section-kicker" style={{ display: 'block', marginBottom: '0.3rem' }}>
              Player Card
            </label>
            <select
              id="disp-card"
              value={activeCard?.card_id ?? ''}
              onChange={(e) => {
                const next = availableCards.find((c) => c.card_id === e.target.value);
                setSelectedCardId(e.target.value);
                if (next) setSuggestedOvr(String(next.ovr));
              }}
              style={{
                inlineSize: '100%',
                padding: '0.5rem',
                borderRadius: 'var(--radius-sm)',
                border: '1px solid var(--border-strong)',
                background: 'var(--bg-surface)',
              }}
            >
              {availableCards.map((c) => (
                <option key={c.card_id} value={c.card_id}>
                  {c.player_name} ({c.team_code} {c.edition}) — OVR {c.ovr}
                </option>
              ))}
            </select>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(5rem, 7.5rem)', gap: '0.6rem' }}>
            <div>
              <label htmlFor="disp-reason" className="section-kicker" style={{ display: 'block', marginBottom: '0.3rem' }}>
                Issue Type
              </label>
              <select
                id="disp-reason"
                value={category}
                onChange={(e) =>
                  setCategory(e.target.value as SubmitDisputeRequest['reasonCategory'])
                }
                style={{
                  inlineSize: '100%',
                  padding: '0.5rem',
                  borderRadius: 'var(--radius-sm)',
                  border: '1px solid var(--border-strong)',
                  background: 'var(--bg-surface)',
                }}
              >
                <option value="ovr_too_low">OVR Rating Too Low</option>
                <option value="ovr_too_high">OVR Rating Too High</option>
                <option value="wrong_position">Wrong Position Tag</option>
                <option value="missing_chemistry">Missing Teammate Link</option>
                <option value="other">Other Evidence Note</option>
              </select>
            </div>
            <div>
              <label htmlFor="disp-ovr" className="section-kicker" style={{ display: 'block', marginBottom: '0.3rem' }}>
                Suggested OVR
              </label>
              <input
                id="disp-ovr"
                type="number"
                min={1}
                max={99}
                value={suggestedOvr}
                onChange={(e) => setSuggestedOvr(e.target.value)}
                style={{
                  inlineSize: '100%',
                  padding: '0.45rem 0.6rem',
                  borderRadius: 'var(--radius-sm)',
                  border: '1px solid var(--border-strong)',
                  background: 'var(--bg-surface)',
                }}
              />
            </div>
          </div>

          <div>
            <label htmlFor="disp-comment" className="section-kicker" style={{ display: 'block', marginBottom: '0.3rem' }}>
              Historical Rationale / Source Note
            </label>
            <textarea
              id="disp-comment"
              rows={3}
              required
              placeholder="Explain why this card's OVR, position, or chemistry link should be tuned..."
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              style={{
                inlineSize: '100%',
                padding: '0.55rem',
                borderRadius: 'var(--radius-sm)',
                border: '1px solid var(--border-strong)',
                background: 'var(--bg-surface)',
              }}
            />
          </div>

          {error && <p role="alert">{error}</p>}
          <div className="room-input-row">
            {activeCard ? (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setDisputeTargetCard(null);
                  setInspectedCard(activeCard);
                }}
              >
                View Card
              </button>
            ) : (
              <span />
            )}
            <button type="submit" className="btn btn-primary" disabled={submitting}>
              {submitting ? 'Submitting...' : 'Submit Dispute'}
            </button>
          </div>
        </form>
      )}
    </AppDialog>
  );
};
