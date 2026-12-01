import { EARLY_SPOTS } from '../site';

/*
 * The early-access offer as a garage's service-book stamp, unframed: inked type on the left, and
 * on the right a rev counter with a tick per Premium spot, the claimed ones inked heavy and the
 * needle on the latest. It presses onto the page and the needle sweeps up to the count, like a
 * cluster's ignition check (landing.css). Beside the form on wide screens, under it on phones.
 * Drawn on the server, so the gauge's trigonometry never has to match between two engines.
 */
const CX = 192;
const CY = 48;
const SWEEP = 240;

function point(tick: number, r: number) {
  const a = ((210 - (tick * SWEEP) / (EARLY_SPOTS - 1)) * Math.PI) / 180;
  return { x: +(CX + r * Math.cos(a)).toFixed(2), y: +(CY - r * Math.sin(a)).toFixed(2) };
}

export function EarlyStamp({ claimed }: { claimed: number | null }) {
  const tip = point(0, 19);
  return (
    <svg
      viewBox="0 0 240 88"
      role="img"
      aria-label={
        claimed === null
          ? `Premium free for the first ${EARLY_SPOTS} sign-ups`
          : `Premium free for the first ${EARLY_SPOTS} sign-ups: ${claimed} of ${EARLY_SPOTS} claimed`
      }
      className="stamp-press pointer-events-none mx-auto mt-6 block w-full max-w-80 -rotate-3 text-primary lg:absolute lg:-top-5 lg:left-full lg:ml-6 lg:mt-0 lg:w-64 lg:-rotate-6 xl:-top-6 xl:w-72"
    >
      <defs>
        {/* Worn ink: fractal noise knocks small holes out of everything drawn. */}
        <filter id="stamp-ink">
          <feTurbulence type="fractalNoise" baseFrequency="0.8" numOctaves="2" seed="4" />
          <feColorMatrix values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -2 1.9" />
          <feComposite in="SourceGraphic" operator="in" />
        </filter>
      </defs>
      <g filter="url(#stamp-ink)" fill="currentColor" stroke="currentColor" strokeLinecap="round">
        <path d="M150 6v76" strokeWidth="0.8" strokeDasharray="2 2.5" />

        <g stroke="none" fontWeight="800" textAnchor="middle">
          <text x="78" y="25" fontSize="10" letterSpacing="4">
            GET FREE
          </text>
          <text
            x="78"
            y="53"
            fontSize="27"
            fontWeight="900"
            textLength="124"
            lengthAdjust="spacingAndGlyphs"
          >
            PREMIUM
          </text>
          <text x="78" y="70" fontSize="8" textLength="124" lengthAdjust="spacing">
            FIRST {EARLY_SPOTS} SIGN-UPS
          </text>
        </g>

        {Array.from({ length: EARLY_SPOTS }, (_, i) => {
          const on = claimed !== null && i < claimed;
          const from = point(i, on ? 17 : 21);
          const to = point(i, 26);
          return (
            <line key={i} x1={from.x} y1={from.y} x2={to.x} y2={to.y} strokeWidth={on ? 2.4 : 1} />
          );
        })}
        {claimed !== null && claimed > 0 ? (
          <g
            className="stamp-needle"
            style={{ rotate: `${((claimed - 1) * SWEEP) / (EARLY_SPOTS - 1)}deg` }}
          >
            <line x1={CX} y1={CY} x2={tip.x} y2={tip.y} strokeWidth="1.8" />
          </g>
        ) : null}
        <circle cx={CX} cy={CY} r="2.6" stroke="none" />

        <g stroke="none" textAnchor="middle" className="font-mono">
          <text x={CX} y="72" fontSize="12" fontWeight="800">
            {claimed === null ? EARLY_SPOTS : `${claimed}/${EARLY_SPOTS}`}
          </text>
          <text x={CX} y="79.5" fontSize="5.5" fontWeight="700" letterSpacing="1.2">
            {claimed === null ? 'SPOTS' : 'CLAIMED'}
          </text>
        </g>
      </g>
    </svg>
  );
}
