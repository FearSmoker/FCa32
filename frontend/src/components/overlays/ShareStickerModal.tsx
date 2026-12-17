import React, { useEffect, useRef } from 'react';
import { Download } from 'lucide-react';
import { COMPETITIONS_META, getCupChallenge } from '../../config/brand';
import type { TournamentSticker } from '../../types/game';
import { AppDialog } from './AppDialog';

interface ShareStickerModalProps {
  open: boolean;
  onClose: () => void;
  sticker: TournamentSticker | null;
}

function drawGoldBadge(ctx: CanvasRenderingContext2D, left: number, top: number, width: number, height: number) {
  const gold = ctx.createLinearGradient(left, top, left + width, top + height);
  gold.addColorStop(0, '#fff0aa');
  gold.addColorStop(1, '#d9ad48');
  ctx.beginPath();
  ctx.roundRect(left, top, width, height, 9);
  ctx.fillStyle = gold;
  ctx.fill();
  ctx.strokeStyle = '#9b6e19';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = '#34250d';
}

function renderSticker(canvas: HTMLCanvasElement, sticker: TournamentSticker) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const w = 720;
  const h = 960;
  canvas.width = w;
  canvas.height = h;

  const accent = '#ffda50';
  const foil = ctx.createLinearGradient(0, 0, w, h);
  foil.addColorStop(0, '#ffeb86');
  foil.addColorStop(.35, '#ffa6d4');
  foil.addColorStop(.65, '#68f1c6');
  foil.addColorStop(1, '#ffe276');
  ctx.beginPath();
  ctx.roundRect(10, 10, w - 20, h - 20, 40);
  ctx.fillStyle = foil;
  ctx.fill();
  const paper = ctx.createLinearGradient(0, 0, w, h);
  paper.addColorStop(0, '#3e20bc');
  paper.addColorStop(1, '#2a146f');
  ctx.beginPath();
  ctx.roundRect(21, 21, w - 42, h - 42, 31);
  ctx.fillStyle = paper;
  ctx.fill();

  // Header
  ctx.fillStyle = '#fbf5ff';
  ctx.font = '800 42px sans-serif';
  ctx.fillText('FCa32', 48, 80);

  ctx.fillStyle = '#ddd0f9';
  ctx.font = '700 20px sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText(
    `${(sticker.leagueName ?? COMPETITIONS_META[sticker.competition].name).toUpperCase()}${sticker.seedNumber && sticker.seedNumber > 0 ? ` · Seed #${sticker.seedNumber}` : ''}`,
    w - 48,
    74,
    w - 250,
  );
  ctx.textAlign = 'left';

  ctx.fillStyle = accent;
  ctx.fillRect(48, 98, w - 96, 4);

  // Sticker Pill & Outcome
  ctx.fillStyle = '#fbf5ff';
  ctx.font = '700 18px sans-serif';
  if (sticker.stickerNumber > 0) ctx.fillText(`STICKER #${sticker.stickerNumber}/${sticker.totalStickersInAlbum}`, 48, 134);

  ctx.textAlign = 'right';
  ctx.fillText(`${sticker.leagueName ? sticker.featuredTeamName : sticker.featuredTeamCode} ${sticker.featuredEdition}`,
    w - 48, 134, w - 300);
  ctx.textAlign = 'left';

  ctx.textAlign = 'center';
  ctx.font = '800 34px sans-serif';
  ctx.fillStyle = '#fbf5ff';
  const rank = sticker.finalLeaguePosition;
  const finish = rank ? `#${rank}` : sticker.finishLabel;
  const badgeWidth = rank ? 99 : 185;
  ctx.fillText(sticker.finishLabel ? 'TOURNAMENT COMPLETE' : sticker.outcomeHeadline,
    finish ? w / 2 - badgeWidth / 2 : w / 2, 194, w - 96 - (finish ? badgeWidth + 14 : 0));
  if (finish) {
    const left = w - 48 - badgeWidth;
    const center = left + badgeWidth / 2;
    drawGoldBadge(ctx, left, 153, badgeWidth, 62);
    ctx.font = '800 11px sans-serif';
    ctx.fillText(rank ? 'FINAL RANK' : 'FINAL FINISH', center, 172);
    ctx.font = rank ? '800 31px sans-serif' : '800 21px sans-serif';
    ctx.fillText(finish, center, 198, badgeWidth - 18);
  }

  // Big W-D-L Record
  const challenge = getCupChallenge(sticker);
  const recordX = challenge ? 266 : w / 2;
  const record = `${sticker.wins}-${sticker.draws}-${sticker.losses}`;
  ctx.font = '800 84px sans-serif';
  ctx.fillStyle = '#ffda50';
  ctx.fillText(record, recordX + 4, 282, 410);
  ctx.fillStyle = '#fbf5ff';
  ctx.fillText(record, recordX, 278, 410);
  if (challenge) {
    ctx.font = '700 13px sans-serif';
    ctx.fillText('W · D · L', recordX, 300);
    drawGoldBadge(ctx, 502, 220, 170, 72);
    ctx.font = '800 13px sans-serif';
    ctx.fillText(`${challenge.target} CHALLENGE`, 587, 245, 150);
    ctx.font = '800 24px sans-serif';
    ctx.fillText(challenge.passed ? 'PASSED' : 'FAILED', 587, 273);
  }

  // 4-Box Stats
  const statItems = [
    ['GOALS FOR', String(sticker.goalsFor)],
    ['AGAINST', String(sticker.goalsAgainst)],
    ['OVR', String(sticker.overallRating ?? '—')],
    ['POINTS', String(sticker.points)],
  ];
  ctx.beginPath();
  ctx.roundRect(48, 315, w - 96, 86, 13);
  ctx.fillStyle = '#150c2b';
  ctx.fill();
  statItems.forEach(([label, val], idx) => {
    const colW = (w - 96) / 4;
    const cx = 48 + colW * idx + colW / 2;
    ctx.fillStyle = accent;
    ctx.font = '800 34px sans-serif';
    ctx.fillText(val, cx, 362);
    ctx.fillStyle = '#ddd0f9';
    ctx.font = '700 13px sans-serif';
    ctx.fillText(label, cx, 386);
  });

  ctx.textAlign = 'left';
  ctx.fillStyle = '#ffda50';
  ctx.font = '800 20px sans-serif';
  ctx.fillText(`Golden Boot · ${sticker.goldenBootLeader.playerName}, ${sticker.goldenBootLeader.goals} goals`, 48, 439, w - 96);

  const gap = 9;
  const tile = (w - 96 - gap * 3) / 4;
  ctx.textAlign = 'center';
  sticker.lineup.slice(0, 11).forEach((item, index) => {
    const x = 48 + (index % 4) * (tile + gap);
    const y = 461 + Math.floor(index / 4) * 148;
    const highlighted = item.isGoldenHighlight;
    ctx.beginPath();
    ctx.roundRect(x, y, tile, 137, 12);
    ctx.fillStyle = highlighted ? '#fff0aa' : '#fcfaff';
    ctx.fill();
    ctx.beginPath();
    ctx.roundRect(x + 4, y + 4, tile - 8, 63, 8);
    ctx.fillStyle = highlighted ? '#ffda50' : item.card.team_code === 'ARG' ? '#7dc8ea'
      : item.card.team_code === 'BRA' ? '#ffda50' : '#5540d1';
    ctx.fill();
    ctx.font = '800 32px sans-serif';
    ctx.fillStyle = highlighted || ['ARG', 'BRA'].includes(item.card.team_code) ? '#180e34' : '#ffffff';
    ctx.fillText(String(item.card.shirt_numbers[0] ?? item.role), x + tile / 2, y + 47);
    ctx.fillStyle = '#180e34';
    ctx.font = '800 16px sans-serif';
    ctx.fillText(item.card.player_name, x + tile / 2, y + 94, tile - 15);
    ctx.fillStyle = '#554067';
    ctx.font = '600 13px sans-serif';
    ctx.fillText(`${sticker.leagueName ? item.card.team_name : item.card.team_code} ${item.card.edition}`,
      x + tile / 2, y + 115, tile - 15);
  });
}

export function downloadSticker(sticker: TournamentSticker, canvas?: HTMLCanvasElement) {
  const image = canvas ?? document.createElement('canvas');
  if (!canvas) renderSticker(image, sticker);
  const link = document.createElement('a');
  link.download = `FCa32-${sticker.leagueId ?? sticker.competition}-${sticker.seedNumber || 'sticker'}.png`;
  link.href = image.toDataURL('image/png');
  link.click();
}

export const ShareStickerModal: React.FC<ShareStickerModalProps> = ({ open, onClose, sticker }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (open && sticker && canvasRef.current) renderSticker(canvasRef.current, sticker);
  }, [open, sticker]);

  return (
    <AppDialog
      open={open}
      onClose={onClose}
      title="Export Collectible Sticker Image"
      titleId="share-image-title"
      maxWidth="480px"
      footer={
        <>
          <button type="button" className="btn btn-sm" onClick={onClose}>
            Close
          </button>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => { if (sticker && canvasRef.current) downloadSticker(sticker, canvasRef.current); }}>
            <Download size={15} aria-hidden="true" />
            <span>Download PNG</span>
          </button>
        </>
      }
    >
      <div className="sticker-export-preview">
        <canvas ref={canvasRef} role="img" aria-label="Collectible sticker preview" />
      </div>
    </AppDialog>
  );
};
