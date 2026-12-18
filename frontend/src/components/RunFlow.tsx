import { useEffect, useId, useRef, useState } from 'react';
import { Dice3, Network, Play } from 'lucide-react';
import { useGame } from '../state/GameContext';

const icons = [Dice3, Network, Play];
const colors = ['#ff7a28', '#36f2ae', '#ffe24e'];
const cycleMs = 4200;
const sliceSpan = .21;
const travelStart = .06;
const travelSpan = .8;
const clamp = (value: number) => Math.max(0, Math.min(1, value));

function flowColor(progress: number) {
  const first = progress < .5 ? 0 : 1;
  const blend = (progress * 2 - first) * 100;
  return `color-mix(in srgb, ${colors[first]}, ${colors[first + 1]} ${blend}%)`;
}

export function RunFlow() {
  const { t } = useGame();
  const id = useId();
  const stage = useRef<HTMLDivElement>(null);
  const badges = useRef<Array<HTMLButtonElement | null>>([]);
  const path = useRef<SVGPathElement>(null);
  const firstLeg = useRef<SVGPathElement>(null);
  const dots = useRef<SVGGElement>(null);
  const slice = useRef<SVGGElement>(null);
  const gradient = useRef<SVGLinearGradientElement>(null);
  const orb = useRef<SVGGElement>(null);
  const timeline = useRef({ phase: 0, hit: [.045, .39, .72] });
  const [geometry, setGeometry] = useState({ first: '', second: '', width: 1, height: 1 });

  useEffect(() => {
    const node = stage.current!;
    function measure() {
      const { left, top, width, height } = node.getBoundingClientRect();
      const [a, b, c] = badges.current.map(badge => {
        const rect = badge!.getBoundingClientRect();
        return { x: rect.left - left + rect.width / 2, y: rect.top - top + rect.height / 2 };
      });
      const horizontal = Math.abs(b.x - a.x) >= Math.abs(b.y - a.y);
      const amplitude = Math.min(76, Math.max(46, Math.min(b.x - a.x, c.x - b.x) * .205));
      const arc = (from: typeof a, to: typeof a, sign: number) => {
        const dx = (to.x - from.x) * .34;
        const dy = (to.y - from.y) * .35;
        return horizontal
          ? `C ${from.x + dx} ${from.y - amplitude * sign}, ${to.x - dx} ${to.y - amplitude * sign}, ${to.x} ${to.y}`
          : `C ${from.x + 28 * sign} ${from.y + dy}, ${to.x + 28 * sign} ${to.y - dy}, ${to.x} ${to.y}`;
      };
      setGeometry({ first: `M ${a.x} ${a.y} ${arc(a, b, 1)}`, second: arc(b, c, -1), width, height });
    }
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    for (const badge of badges.current) observer.observe(badge!);
    measure();
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!geometry.first) return;
    const node = stage.current!;
    const track = path.current!;
    const length = track.getTotalLength();
    if (!length) return;
    const midpoint = firstLeg.current!.getTotalLength() / length;
    timeline.current.hit = [.045, travelStart + midpoint * travelSpan / (1 + sliceSpan), travelStart + travelSpan / (1 + sliceSpan)];
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    let frame = 0;
    let last = 0;
    let drift = 0;

    function tick(now: number) {
      const elapsed = last ? Math.min(now - last, 50) : 0;
      last = now;
      const phase = timeline.current.phase = (timeline.current.phase + elapsed / cycleMs) % 1;
      drift = (drift + elapsed * .026) % 14;
      dots.current?.ownerSVGElement?.style.setProperty('--flow-drift', String(-drift));

      const progress = (phase - travelStart) / travelSpan * (1 + sliceSpan);
      const head = clamp(progress);
      const tail = clamp(progress - sliceSpan);
      const visible = clamp((head - tail) / (sliceSpan * .65));
      const energy = slice.current!;
      energy.setAttribute('opacity', String(visible));
      if (visible > .01) {
        const from = track.getPointAtLength(tail * length);
        const to = track.getPointAtLength(head * length);
        energy.setAttribute('stroke-dasharray', `0 ${tail * length} ${(head - tail) * length} ${length}`);
        const beam = gradient.current!;
        for (const [key, coordinate] of Object.entries({ x1: from.x, y1: from.y, x2: to.x, y2: to.y })) {
          beam.setAttribute(key, String(coordinate));
        }
        const tone = (u: number) => flowColor(u < midpoint ? u / midpoint * .5 : .5 + (u - midpoint) / (1 - midpoint) * .5);
        beam.children[0].setAttribute('stop-color', tone((tail + head) / 2));
        beam.children[1].setAttribute('stop-color', tone((tail + head) / 2));
        beam.children[2].setAttribute('stop-color', tone(head));
        orb.current!.setAttribute('transform', `translate(${to.x}, ${to.y})`);
        orb.current!.setAttribute('opacity', String(clamp(Math.min(head, 1 - head) / .06)));
        orb.current!.setAttribute('fill', tone(head));
      } else {
        orb.current?.setAttribute('opacity', '0');
      }

      badges.current.forEach((badge, i) => {
        const age = (phase - timeline.current.hit[i] + 1) % 1;
        const anticipation = clamp((age - .96) / .04);
        const glow = age <= .20 ? (1 - age / .20) ** 1.75 : anticipation ** 2 * (3 - 2 * anticipation);
        const ripple = clamp(age / .24);
        badge!.style.setProperty('--flow-glow', String(glow));
        badge!.style.setProperty('--flow-ripple', String(ripple));
        badge!.style.setProperty('--flow-ring-opacity', String((1 - ripple) ** 1.45 * .85));
        badge!.style.setProperty('--flow-sheen', `${-120 + clamp(age / .16) * 260}%`);
      });
      frame = requestAnimationFrame(tick);
    }

    let onScreen = false;
    function syncMotion() {
      cancelAnimationFrame(frame);
      last = 0;
      if (onScreen && !motion.matches) frame = requestAnimationFrame(tick);
      if (motion.matches) {
        slice.current?.setAttribute('opacity', '0');
        orb.current?.setAttribute('opacity', '0');
        dots.current?.ownerSVGElement?.style.removeProperty('--flow-drift');
        badges.current.forEach(badge => badge?.removeAttribute('style'));
      }
    }
    const observer = new IntersectionObserver(([entry]) => {
      onScreen = entry.isIntersecting;
      syncMotion();
    });
    observer.observe(node);
    motion.addEventListener('change', syncMotion);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      motion.removeEventListener('change', syncMotion);
    };
  }, [geometry]);

  const curve = `${geometry.first} ${geometry.second}`;
  return <section className="matchday-loop" aria-labelledby="loop-heading">
    <h2 id="loop-heading" className="font-display">How a run works</h2>
    <div ref={stage} className="run-flow">
      {geometry.first && <svg className="run-path" viewBox={`0 0 ${geometry.width} ${geometry.height}`} fill="none" aria-hidden="true">
        <defs>
          <linearGradient id={`${id}-gradient`} ref={gradient} gradientUnits="userSpaceOnUse">
            <stop offset="0" stopOpacity="0" />
            <stop offset=".35" stopOpacity=".6" />
            <stop offset=".84" stopOpacity=".98" />
            <stop offset="1" stopColor="white" />
          </linearGradient>
          <filter id={`${id}-bloom`} x="-100%" y="-100%" width="300%" height="300%">
            <feGaussianBlur stdDeviation="5" />
          </filter>
          <mask id={`${id}-dots`} maskUnits="userSpaceOnUse" x="-90" y="-90" width={geometry.width + 180} height={geometry.height + 180}>
            <path d={curve} className="run-mask-dots" stroke="white" strokeWidth="5.4" strokeDasharray="1 13" strokeLinecap="round" />
          </mask>
        </defs>
        <path ref={firstLeg} d={geometry.first} />
        <g ref={dots} className="run-path-dots" strokeWidth="4.2" strokeDasharray="1 13" strokeLinecap="round">
          <path ref={path} d={curve} />
        </g>
        <g ref={slice} className="run-path-slice" opacity="0" stroke={`url(#${id}-gradient)`}>
          <path d={curve} strokeWidth="12" filter={`url(#${id}-bloom)`} />
          <path d={curve} stroke="white" strokeWidth="9" mask={`url(#${id}-dots)`} />
          <path d={curve} strokeWidth="4.4" />
        </g>
        <g ref={orb} opacity="0" className="run-path-spark">
          <circle r="7.5" filter={`url(#${id}-bloom)`} />
          <circle r="3.4" fill="white" />
        </g>
      </svg>}
      <ol>{(['01', '02', '03'] as const).map((number, i) => {
        const Icon = icons[i];
        const key = `steps.${number}` as const;
        const title = t(`${key}.title`);
        return <li key={key} style={{ '--flow-color': colors[i] } as React.CSSProperties}>
          <button type="button" className="loop-icon" aria-label={`Replay from ${title}`}
            ref={el => { badges.current[i] = el; }}
            onClick={() => { timeline.current.phase = (timeline.current.hit[i] - .005 + 1) % 1; }}>
            <span><Icon size={21} aria-hidden="true" /></span>
          </button>
          <div><h3 className="font-display">{title}</h3><p>{t(`${key}.desc`)}</p></div>
        </li>;
      })}</ol>
    </div>
  </section>;
}
