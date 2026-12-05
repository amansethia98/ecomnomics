import { useId } from "react";

export type BotState = "asleep" | "waking" | "working" | "idle";
export type BotSize = "xs" | "sm" | "md" | "lg" | number;

const SIZES = { xs: 20, sm: 28, md: 40, lg: 64 } as const;
export const botPixels = (size: BotSize) => (typeof size === "number" ? size : SIZES[size]);

/**
 * The Ecomnomics bot: a small teal helper with a glass visor, two eyes and an
 * antenna lamp. One lightweight SVG; the motion is CSS (transform and opacity
 * only) in owner-motion.css, and it is fully still under "reduce motion".
 *
 * - asleep: eyes closed, lamp dim, a slow breath.
 * - waking: the eyes open and the lamp and glow come up, once.
 * - working: a small float, an occasional blink, a soft glow pulse.
 * - idle: eyes open, a blink now and then.
 *
 * It is made to be the avatar of the named bots in the Bots sidebar: give it a
 * `size` and a `state`, and a `label` when it stands alone (otherwise it is
 * decorative).
 */
export function EcomBot({
  state = "idle",
  size = "md",
  label,
  className = "",
}: {
  state?: BotState;
  size?: BotSize;
  /** Names the bot for a screen reader; without it the mark is decorative. */
  label?: string;
  className?: string;
}) {
  const px = botPixels(size);
  const id = useId().replace(/:/g, "");
  return (
    <svg
      viewBox="0 0 64 64"
      width={px}
      height={px}
      className={`owner-bot ${className}`}
      data-state={state}
      data-testid="ecom-bot"
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      focusable="false"
    >
      <defs>
        <radialGradient id={`${id}-glow`} cx="50%" cy="50%" r="50%">
          <stop offset="0%" className="owner-bot-glow-a" />
          <stop offset="100%" className="owner-bot-glow-b" />
        </radialGradient>
        <linearGradient id={`${id}-body`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" className="owner-bot-body-a" />
          <stop offset="100%" className="owner-bot-body-b" />
        </linearGradient>
      </defs>
      <circle className="owner-bot-glow" cx="32" cy="33" r="31" fill={`url(#${id}-glow)`} />
      <ellipse className="owner-bot-shadow" cx="32" cy="58" rx="13" ry="2.4" />
      <g className="owner-bot-body">
        <line className="owner-bot-stem" x1="32" y1="14" x2="32" y2="7.5" />
        <circle className="owner-bot-lamp" cx="32" cy="6" r="3.2" />
        <rect className="owner-bot-ear" x="5" y="29" width="5" height="12" rx="2.5" />
        <rect className="owner-bot-ear" x="54" y="29" width="5" height="12" rx="2.5" />
        <rect
          className="owner-bot-head"
          x="9"
          y="14"
          width="46"
          height="40"
          rx="15"
          fill={`url(#${id}-body)`}
        />
        <rect className="owner-bot-sheen" x="14" y="17.5" width="36" height="5" rx="2.5" />
        <rect className="owner-bot-visor" x="16" y="25" width="32" height="18" rx="9" />
        <g className="owner-bot-eyes">
          <ellipse className="owner-bot-eye" cx="25.5" cy="34" rx="3" ry="4.6" />
          <ellipse className="owner-bot-eye" cx="38.5" cy="34" rx="3" ry="4.6" />
        </g>
        <path className="owner-bot-smile" d="M28.5 48.5 Q32 51 35.5 48.5" />
      </g>
    </svg>
  );
}
