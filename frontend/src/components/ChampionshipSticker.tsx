import { useRef, type PointerEvent } from 'react';
import { stickerPresentation, stickerShirt } from '../config/stickerPresentation';
import type { DraftCard, TournamentSticker } from '../types/game';

export function ChampionshipSticker({ sticker, onPlayerClick }: {
  sticker: TournamentSticker; onPlayerClick?: (card: DraftCard) => void;
}) {
  const presentation = stickerPresentation(sticker);
  const { challenge } = presentation;
  const foil = useRef<HTMLElement>(null);

  function moveFoil(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerType !== 'mouse' || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const x = (event.clientX - rect.left) / rect.width;
    const y = (event.clientY - rect.top) / rect.height;
    const style = foil.current?.style;
    style?.setProperty('--foil-x', `${x * 100}%`);
    style?.setProperty('--foil-y', `${y * 100}%`);
    style?.setProperty('--foil-tilt-x', `${(.5 - y) * 9}deg`);
    style?.setProperty('--foil-tilt-y', `${(x - .5) * 11}deg`);
  }

  function resetFoil() {
    for (const name of ['--foil-x', '--foil-y', '--foil-tilt-x', '--foil-tilt-y']) foil.current?.style.removeProperty(name);
  }

  return <div className="sticker-perspective" onPointerMove={moveFoil} onPointerLeave={resetFoil}>
    <article ref={foil} className="sticker-frame" data-comp={presentation.isLeague ? 'leagues' : sticker.competition}>
        <span className="sticker-foil-glare" aria-hidden="true" />
        <header className="sticker-masthead">
          <div className="sticker-brand">
            <span className="brand-mark">FCa32</span>
          </div>
          <div className="sticker-edition">
            <strong>{presentation.edition}</strong>
            {presentation.seed && <span className="font-mono">{presentation.seed}</span>}
          </div>
        </header>

        <div className="sticker-title-panel">
          <div>
            <h2 className="sticker-outcome font-display">{presentation.title}</h2>
            <p className="sticker-readable-record">{presentation.record}</p>
            {presentation.finish && <div className="sticker-rank sticker-finish">
              <span>{presentation.finish.label}</span>
              <strong className="font-display">{presentation.finish.value}</strong>
            </div>}
          </div>
          {challenge && <div className="sticker-round-seal" data-passed={challenge.passed}>
            <strong className="font-display">{challenge.target}</strong>
            <small>{challenge.passed ? 'Perfect run' : 'Challenge failed'}</small>
          </div>}
        </div>

        <div className="sticker-stats">
          {presentation.stats.map(({label, value}) => <div key={label}>
            <strong className="font-display tabular-nums">{value}</strong>
            <span className="section-kicker">{label}</span>
          </div>)}
        </div>

        <p className="sticker-golden-boot">Golden Boot: {' '}
          <strong>{presentation.goldenBoot}</strong>{presentation.runnersUp}
        </p>

        {/* 11-Card Lineup Stack */}
        <div className="matchday-sticker-lineup">
          {sticker.lineup.map((item) => {
            const shirt = item.card.shirt_numbers[0];
            const palette = stickerShirt(item, sticker.competition);
            const Tile = onPlayerClick ? 'button' : 'div';
            return (
              <Tile
                key={item.card.card_id}
                type={onPlayerClick ? 'button' : undefined}
                className={`sticker-lineup-item ${item.isGoldenHighlight ? 'is-gold' : ''}`}
                data-team={item.card.team_code}
                data-role={item.role}
                onClick={() => onPlayerClick?.(item.card)}
              >
                <span className="sticker-shirt-number font-display tabular-nums"
                  style={{ backgroundColor: palette.primary, color: palette.text }}>
                  {shirt ?? item.role}
                </span>
                <span className="sticker-player-name">{item.card.player_name}</span>
                <span className="sticker-lineup-team" title={`${item.card.team_name} ${item.card.edition}`}>
                  {item.card.team_name} {item.card.edition}
                </span>
              </Tile>
            );
          })}
          {sticker.stickerNumber > 0 && <div className="sticker-card-index"><strong>Sticker</strong>
            {sticker.stickerNumber} of {sticker.totalStickersInAlbum}
          </div>}
        </div>
      </article>
  </div>;
}
