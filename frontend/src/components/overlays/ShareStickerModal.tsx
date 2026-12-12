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

export const ShareStickerModal: React.FC<ShareStickerModalProps> = ({
  open,
  onClose,
  sticker,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!open || !sticker || !canvasRef.current) return;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = 720;
    const h = 960;
    canvas.width = w;
    canvas.height = h;

    const isUcl = sticker.competition === 'ucl';
    const accent = sticker.leagueName ? '#157a49' : isUcl ? '#1e3a8a' : '#b8860b';

    ctx.fillStyle = '#f5f2ea';
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = accent;
    ctx.lineWidth = 10;
    ctx.strokeRect(20, 20, w - 40, h - 40);

    // Header
    ctx.fillStyle = '#101622';
    ctx.font = '800 42px sans-serif';
    ctx.fillText('FCa32', 48, 80);

    ctx.fillStyle = '#4a5264';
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
    ctx.fillStyle = '#101622';
    ctx.font = '700 18px sans-serif';
    if (sticker.stickerNumber > 0) ctx.fillText(`STICKER #${sticker.stickerNumber}/${sticker.totalStickersInAlbum}`, 48, 134);

    ctx.textAlign = 'right';
    ctx.fillText(`${sticker.leagueName ? sticker.featuredTeamName : sticker.featuredTeamCode} ${sticker.featuredEdition}`,
      w - 48, 134, w - 300);
    ctx.textAlign = 'left';

    ctx.textAlign = 'center';
    ctx.font = '800 34px sans-serif';
    ctx.fillStyle = '#101622';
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
    ctx.fillStyle = '#c89417';
    ctx.fillText(record, recordX + 4, 282, 410);
    ctx.fillStyle = '#101622';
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
    ctx.strokeStyle = '#101622';
    ctx.lineWidth = 2;
    ctx.strokeRect(48, 315, w - 96, 86);
    statItems.forEach(([label, val], idx) => {
      const colW = (w - 96) / 4;
      const cx = 48 + colW * idx + colW / 2;
      ctx.fillStyle = idx === 3 ? '#c89417' : '#101622';
      ctx.font = '800 34px sans-serif';
      ctx.fillText(val, cx, 362);
      ctx.fillStyle = '#4a5264';
      ctx.font = '700 13px sans-serif';
      ctx.fillText(label, cx, 386);
    });

    // Lineup Rows
    ctx.textAlign = 'left';
    let y = 435;
    sticker.lineup.slice(0, 11).forEach((item) => {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(48, y, w - 96, 40);
      ctx.strokeStyle = item.isGoldenHighlight ? '#c89417' : '#d5d0c3';
      ctx.lineWidth = item.isGoldenHighlight ? 2.5 : 1.2;
      ctx.strokeRect(48, y, w - 96, 40);

      ctx.fillStyle = '#6a7285';
      ctx.font = '700 15px monospace';
      ctx.fillText(item.role, 64, y + 25);

      ctx.fillStyle = item.isGoldenHighlight ? '#8c6509' : '#101622';
      ctx.font = '700 17px sans-serif';
      ctx.fillText(item.card.player_name, 116, y + 25, w - 360);

      ctx.textAlign = 'right';
      ctx.fillStyle = '#4a5264';
      ctx.font = '700 14px sans-serif';
      ctx.fillText(`${sticker.leagueName ? item.card.team_name : item.card.team_code} ${item.card.edition}`, w - 64, y + 25, 165);
      ctx.textAlign = 'left';

      y += 45;
    });
  }, [open, sticker]);

  const handleDownload = () => {
    if (!canvasRef.current || !sticker) return;
    const link = document.createElement('a');
    link.download = `FCa32-${sticker.leagueId ?? sticker.competition}-${sticker.seedNumber || 'sticker'}.png`;
    link.href = canvasRef.current.toDataURL('image/png');
    link.click();
  };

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
          <button type="button" className="btn btn-primary btn-sm" onClick={handleDownload}>
            <Download size={15} aria-hidden="true" />
            <span>Download PNG</span>
          </button>
        </>
      }
    >
      <div className="sticker-export-preview">
        <canvas ref={canvasRef} />
      </div>
    </AppDialog>
  );
};
