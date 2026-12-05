import { useEffect, useId, useState } from "react";
import { canAnimate } from "./blocks/motion";

export type BotState = "asleep" | "waking" | "working" | "idle";
export type BotSize = "xs" | "sm" | "md" | "lg" | "xl" | number;

const SIZES = { xs: 20, sm: 28, md: 40, lg: 64, xl: 96 } as const;
export const botPixels = (size: BotSize) => (typeof size === "number" ? size : SIZES[size]);

/**
 * The next blink: somewhere between 2 and 6 seconds away, and now and then a
 * double blink, so it never ticks like a metronome. `random` is injectable for tests.
 */
export function nextBlink(random: () => number = Math.random): { wait: number; double: boolean } {
  return { wait: 2000 + Math.round(random() * 4000), double: random() < 0.22 };
}

/** Blinks on a natural, uneven rhythm while the eyes are open; never under reduced motion. */
function useBlink(open: boolean): boolean {
  const [shut, setShut] = useState(false);
  useEffect(() => {
    if (!open || !canAnimate()) return;
    let timer = 0;
    let live = true;
    const close = (then: () => void) => {
      setShut(true);
      timer = window.setTimeout(() => {
        if (!live) return;
        setShut(false);
        then();
      }, 120);
    };
    const schedule = () => {
      const { wait, double } = nextBlink();
      timer = window.setTimeout(() => {
        if (!live) return;
        close(() => {
          if (double) timer = window.setTimeout(() => live && close(schedule), 160);
          else schedule();
        });
      }, wait);
    };
    schedule();
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [open]);
  return shut;
}

/**
 * The Ecomnomics bot: a small glass helper. A translucent teal shell lit from the
 * top left, a dark glass face plate with a soft reflection, two eyes that glow,
 * a lamp on its antenna, and a soft shadow under it. One SVG with gradients only
 * (no filters, no images); the motion is CSS (transform and opacity) in
 * owner-motion.css plus a blink on an uneven 2–6 s rhythm, and all of it stops
 * under "reduce motion".
 *
 * - asleep: lids closed, lamp dim, a slow breath.
 * - waking: the eyes open, the glow and lamp come up, once.
 * - working: a small float, the eye glow pulses, natural blinks.
 * - idle: a slow breath and natural blinks.
 *
 * Give it a `size` and a `state`, and a `label` when it stands alone (otherwise it is decorative).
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
  const blinking = useBlink(state === "working" || state === "idle");
  const ref = (name: string) => `url(#${id}-${name})`;
  return (
    <svg
      viewBox="0 0 64 64"
      width={px}
      height={px}
      className={`owner-bot ${className}`}
      data-state={state}
      data-blink={blinking ? "" : undefined}
      data-testid="ecom-bot"
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      focusable="false"
    >
      <defs>
        {/* Halo behind the bot. */}
        <radialGradient id={`${id}-halo`} cx="50%" cy="48%" r="50%">
          <stop offset="0%" className="owner-bot-halo-a" />
          <stop offset="100%" className="owner-bot-halo-b" />
        </radialGradient>
        {/* Glass shell: light from the top left, deeper colour below, a little see-through. */}
        <linearGradient id={`${id}-shell`} x1="0.2" y1="0" x2="0.8" y2="1">
          <stop offset="0%" className="owner-bot-shell-a" />
          <stop offset="55%" className="owner-bot-shell-b" />
          <stop offset="100%" className="owner-bot-shell-c" />
        </linearGradient>
        {/* Inner shade along the bottom of the shell, for depth. */}
        <radialGradient id={`${id}-shade`} cx="50%" cy="110%" r="70%">
          <stop offset="0%" className="owner-bot-shade-a" />
          <stop offset="100%" className="owner-bot-shade-b" />
        </radialGradient>
        {/* Dark glass face plate, lighter at the top. */}
        <linearGradient id={`${id}-face`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" className="owner-bot-face-a" />
          <stop offset="100%" className="owner-bot-face-b" />
        </linearGradient>
        <radialGradient id={`${id}-eye`} cx="50%" cy="50%" r="50%">
          <stop offset="0%" className="owner-bot-eyeglow-a" />
          <stop offset="100%" className="owner-bot-eyeglow-b" />
        </radialGradient>
        <radialGradient id={`${id}-ground`} cx="50%" cy="50%" r="50%">
          <stop offset="0%" className="owner-bot-ground-a" />
          <stop offset="100%" className="owner-bot-ground-b" />
        </radialGradient>
      </defs>
      <circle className="owner-bot-halo" cx="32" cy="32" r="31" fill={ref("halo")} />
      <ellipse
        className="owner-bot-shadow"
        cx="32"
        cy="58.5"
        rx="15"
        ry="3.2"
        fill={ref("ground")}
      />
      <g className="owner-bot-body">
        <path className="owner-bot-stem" d="M32 15.5 V8.5" />
        <circle className="owner-bot-lamp-glow" cx="32" cy="7" r="5.5" fill={ref("eye")} />
        <circle className="owner-bot-lamp" cx="32" cy="7" r="2.6" />
        <rect
          className="owner-bot-ear"
          x="4.5"
          y="28"
          width="6"
          height="13"
          rx="3"
          fill={ref("shell")}
        />
        <rect
          className="owner-bot-ear"
          x="53.5"
          y="28"
          width="6"
          height="13"
          rx="3"
          fill={ref("shell")}
        />
        {/* The shell, its inner shade, its rim and two highlights. */}
        <rect
          className="owner-bot-shell"
          x="9"
          y="15"
          width="46"
          height="40"
          rx="16"
          fill={ref("shell")}
        />
        <rect x="9" y="15" width="46" height="40" rx="16" fill={ref("shade")} />
        <rect className="owner-bot-rim" x="9.5" y="15.5" width="45" height="39" rx="15.5" />
        <path className="owner-bot-highlight" d="M16 24 C 17 19.5, 21 17.5, 27 17.4" />
        <ellipse className="owner-bot-spec" cx="45.5" cy="20.5" rx="3" ry="1.5" />
        {/* Face plate with a diagonal reflection. */}
        <rect
          className="owner-bot-face"
          x="15"
          y="24"
          width="34"
          height="21"
          rx="10.5"
          fill={ref("face")}
        />
        <path className="owner-bot-reflect" d="M22 24.6 L30 24.6 L22.5 44.4 L17.5 44.4 Z" />
        <g className="owner-bot-eyes">
          <ellipse
            className="owner-bot-eye-glow"
            cx="25"
            cy="34.5"
            rx="6.5"
            ry="7.5"
            fill={ref("eye")}
          />
          <ellipse
            className="owner-bot-eye-glow"
            cx="39"
            cy="34.5"
            rx="6.5"
            ry="7.5"
            fill={ref("eye")}
          />
          <rect className="owner-bot-eye" x="22.4" y="29.5" width="5.2" height="10" rx="2.6" />
          <rect className="owner-bot-eye" x="36.4" y="29.5" width="5.2" height="10" rx="2.6" />
          <path className="owner-bot-lid" d="M21.5 35 Q25 37.6 28.5 35" />
          <path className="owner-bot-lid" d="M35.5 35 Q39 37.6 42.5 35" />
        </g>
        <path className="owner-bot-smile" d="M28.8 49.2 Q32 51.4 35.2 49.2" />
      </g>
    </svg>
  );
}
