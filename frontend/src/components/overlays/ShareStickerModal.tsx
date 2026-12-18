import React, { useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import { stickerPresentation, stickerShirt } from '../../config/stickerPresentation';
import type { TournamentSticker } from '../../types/game';
import { AppDialog } from './AppDialog';

interface ShareStickerModalProps {
  open: boolean;
  onClose: () => void;
  sticker: TournamentSticker | null;
}

const displayFont = '"Unbounded Variable", system-ui, sans-serif';
const textFont = '"Figtree Variable", system-ui, sans-serif';

function textLines(ctx: CanvasRenderingContext2D, text: string, width: number) {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (line && ctx.measureText(next).width > width) {
      lines.push(line);
      line = word;
    } else {
      line = next;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function roundedFill(ctx: CanvasRenderingContext2D, color: string | CanvasGradient,
  x: number, y: number, width: number, height: number, radius: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, radius);
  ctx.fillStyle = color;
  ctx.fill();
}

function renderSticker(canvas: HTMLCanvasElement, sticker: TournamentSticker) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const presentation = stickerPresentation(sticker);
  const w = 720;
  const inset = 46;
  const content = w - inset * 2;
  const ink = '#1c1145', night = '#130a29', white = '#fff', lemon = '#ffe066';
  const titleWidth = presentation.challenge ? content - 166 : content;
  const titleFont = `850 45px ${displayFont}`;
  ctx.font = titleFont;
  const title = textLines(ctx, presentation.title, titleWidth);
  ctx.font = `700 17px ${textFont}`;
  const runnersUp = textLines(ctx, presentation.runnersUp.trim(), content);
  const titleY = 120;
  const recordY = titleY + 13 + title.length * 48;
  const statsTop = Math.max(recordY + (presentation.finish ? 62 : 29), presentation.challenge ? 251 : 0);
  const bootY = statsTop + 104;
  const gridY = bootY + 18 + runnersUp.length * 20;
  const rows = Math.ceil((sticker.lineup.length + Number(sticker.stickerNumber > 0)) / 4);
  const gap = 10;
  const tileWidth = (content - 3 * gap) / 4;
  const tileHeight = 108;
  const h = gridY + Math.max(1, rows) * (tileHeight + gap) + 31;
  canvas.width = w;
  canvas.height = h;

  const foil = ctx.createLinearGradient(0, 0, w, h);
  foil.addColorStop(0, '#fff197');
  foil.addColorStop(.22, '#ffdb55');
  foil.addColorStop(.47, '#ffa0c7');
  foil.addColorStop(.7, '#83f2d3');
  foil.addColorStop(1, '#ffdf64');
  roundedFill(ctx, foil, 7, 7, w - 14, h - 14, 41);
  roundedFill(ctx, '#2c168e', 21, 21, w - 42, h - 42, 29);

  ctx.fillStyle = white;
  ctx.font = `850 21px ${displayFont}`;
  ctx.fillText('FCa32', inset, 65);
  ctx.textAlign = 'right';
  ctx.font = `780 18px ${textFont}`;
  ctx.fillText(presentation.edition, w - inset, 63, content - 109);
  if (presentation.seed) {
    ctx.font = `650 12px ${textFont}`;
    ctx.fillStyle = '#ddd0f9';
    ctx.fillText(presentation.seed, w - inset, 79);
  }

  ctx.textAlign = 'left';
  ctx.fillStyle = white;
  ctx.font = titleFont;
  title.forEach((line, index) => ctx.fillText(line, inset, titleY + index * 48, titleWidth));
  ctx.font = `750 18px ${textFont}`;
  ctx.fillText(presentation.record, inset, recordY, titleWidth);
  if (presentation.finish) {
    const finish = `${presentation.finish.label} · ${presentation.finish.value}`;
    ctx.font = `800 12px ${textFont}`;
    roundedFill(ctx, lemon, inset, recordY + 12, Math.min(titleWidth, ctx.measureText(finish).width + 20), 21, 10);
    ctx.fillStyle = ink;
    ctx.fillText(finish, inset + 10, recordY + 26, titleWidth - 20);
  }

  if (presentation.challenge) {
    ctx.save();
    ctx.translate(w - inset - 67, 159);
    ctx.rotate(.13);
    ctx.fillStyle = '#ff7d33';
    ctx.strokeStyle = ink;
    ctx.lineWidth = 2.4;
    ctx.beginPath(); ctx.arc(0, 0, 66, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.arc(0, 0, 62, 0, Math.PI * 2); ctx.stroke();
    ctx.textAlign = 'center';
    ctx.fillStyle = ink;
    ctx.font = `850 32px ${displayFont}`;
    ctx.fillText(presentation.challenge.target, 0, 5, 104);
    ctx.font = `800 14px ${textFont}`;
    ctx.fillText(presentation.challenge.passed ? 'Perfect run' : 'Challenge failed', 0, 25);
    ctx.restore();
  }

  roundedFill(ctx, night, inset, statsTop, content, 74, 14);
  ctx.textAlign = 'center';
  presentation.stats.forEach(({label, value}, index) => {
    const x = inset + content * (index + .5) / 4;
    ctx.fillStyle = lemon;
    ctx.font = `850 28px ${displayFont}`;
    ctx.fillText(String(value), x, statsTop + 34);
    ctx.fillStyle = '#cbb9ec';
    ctx.font = `750 14px ${textFont}`;
    ctx.fillText(label, x, statsTop + 55);
  });

  ctx.textAlign = 'left';
  ctx.font = `800 17px ${textFont}`;
  ctx.fillStyle = white;
  ctx.fillText('Golden Boot:', inset, bootY);
  const bootOffset = ctx.measureText('Golden Boot: ').width;
  ctx.fillStyle = lemon;
  ctx.fillText(presentation.goldenBoot, inset + bootOffset, bootY, content - bootOffset);
  ctx.font = `700 16px ${textFont}`;
  ctx.fillStyle = white;
  runnersUp.forEach((line, index) => ctx.fillText(line, inset, bootY + (index + 1) * 20, content));

  ctx.textAlign = 'center';
  sticker.lineup.forEach((item, index) => {
    const x = inset + (index % 4) * (tileWidth + gap);
    const y = gridY + Math.floor(index / 4) * (tileHeight + gap);
    const center = x + tileWidth / 2;
    const palette = stickerShirt(item, sticker.competition);
    roundedFill(ctx, item.isGoldenHighlight ? lemon : white, x, y, tileWidth, tileHeight, 11);
    roundedFill(ctx, palette.primary, x + 4, y + 4, tileWidth - 8, 47, 8);
    ctx.fillStyle = palette.text;
    ctx.font = `850 23px ${displayFont}`;
    ctx.fillText(String(item.card.shirt_numbers[0] ?? item.role), center, y + 35, tileWidth - 20);
    ctx.fillStyle = ink;
    ctx.font = `850 13px ${textFont}`;
    const wrappedName = textLines(ctx, item.card.player_name, tileWidth - 14);
    const split = Math.ceil(wrappedName.length / 2);
    const names = wrappedName.length <= 2 ? wrappedName : [
      wrappedName.slice(0, split).join(' '), wrappedName.slice(split).join(' '),
    ];
    names.forEach((line, index) => ctx.fillText(line, center, y + 65 + index * 15, tileWidth - 14));
    ctx.fillStyle = '#514578';
    ctx.font = `750 11px ${textFont}`;
    ctx.fillText(`${item.card.team_name} ${item.card.edition}`, center, y + 99, tileWidth - 14);
  });

  if (sticker.stickerNumber > 0) {
    const x = inset + (sticker.lineup.length % 4) * (tileWidth + gap);
    const y = gridY + Math.floor(sticker.lineup.length / 4) * (tileHeight + gap);
    ctx.setLineDash([5, 4]);
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#9577ff';
    ctx.beginPath(); ctx.roundRect(x, y, tileWidth, tileHeight, 11); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = white;
    ctx.font = `800 15px ${textFont}`;
    ctx.fillText('Sticker', x + tileWidth / 2, y + 48);
    ctx.fillText(`${sticker.stickerNumber} of ${sticker.totalStickersInAlbum}`, x + tileWidth / 2, y + 68);
  }
}

const stickerImages = new WeakMap<TournamentSticker, string>();

function getStickerImage(sticker: TournamentSticker) {
  const cached = stickerImages.get(sticker);
  if (cached) return cached;
  const canvas = document.createElement('canvas');
  renderSticker(canvas, sticker);
  const image = canvas.toDataURL('image/png');
  stickerImages.set(sticker, image);
  return image;
}

export function downloadSticker(sticker: TournamentSticker) {
  const link = document.createElement('a');
  link.download = `FCa32-${sticker.leagueId ?? sticker.competition}-${sticker.seedNumber || 'sticker'}.png`;
  link.href = getStickerImage(sticker);
  link.click();
}

export const ShareStickerModal: React.FC<ShareStickerModalProps> = ({ open, onClose, sticker }) => {
  const [preview, setPreview] = useState<{ sticker: TournamentSticker; image: string }>();
  const image = preview && preview.sticker === sticker ? preview.image : undefined;
  useEffect(() => {
    if (open && sticker) setPreview({ sticker, image: getStickerImage(sticker) });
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
          <button type="button" className="btn btn-primary btn-sm" disabled={!image}
            onClick={() => { if (sticker) downloadSticker(sticker); }}>
            <Download size={15} aria-hidden="true" />
            <span>Download PNG</span>
          </button>
        </>
      }
    >
      <div className="sticker-export-preview">
        {image && <img src={image} alt="Collectible sticker preview" />}
      </div>
    </AppDialog>
  );
};
