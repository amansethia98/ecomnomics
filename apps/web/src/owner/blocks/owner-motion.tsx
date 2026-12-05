import type { Transition, Variants } from "motion/react";
import { LazyMotion, MotionConfig } from "motion/react";

const loadFeatures = () => import("./motion-features").then((module) => module.default);

/** One curve and one pace for every owner transition: quick start, soft landing. */
export const OWNER_EASE = [0.16, 1, 0.3, 1] as const;
export const OWNER_TRANSITION: Transition = { duration: 0.32, ease: OWNER_EASE };

/**
 * Motion for the owner screens. `reducedMotion="user"` follows the person's
 * setting: under "reduce motion" moves and layout slides are dropped and only
 * fades remain. Features load lazily, so the first paint never waits for them.
 */
export function OwnerMotion({ children }: { children: React.ReactNode }) {
  return (
    <MotionConfig reducedMotion="user" transition={OWNER_TRANSITION}>
      <LazyMotion features={loadFeatures} strict>
        {children}
      </LazyMotion>
    </MotionConfig>
  );
}

/**
 * Whether entrances play at all: a real browser. A test DOM (no matchMedia, no
 * frames) starts everything at its final state, so nothing is ever hidden there.
 * Reduced motion is not checked here: MotionConfig turns entrances into fades.
 */
export function canEnter(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    typeof window.requestAnimationFrame === "function"
  );
}

/**
 * Whether figures roll (NumberFlow): a real browser that can run its digit
 * animation. Anywhere else the figure is plain text, already final.
 */
export function canRoll(): boolean {
  if (!canEnter()) return false;
  // NumberFlow animates with the Web Animations API; without it the figure is plain text.
  return typeof Element !== "undefined" && typeof Element.prototype.animate === "function";
}

/** A block that comes in: fades and rises a few pixels (transform and opacity only). */
export const blockIn: Variants = {
  hidden: { opacity: 0, y: 8 },
  shown: { opacity: 1, y: 0 },
  gone: { opacity: 0, y: -4, transition: { duration: 0.2 } },
};

/** The headline cards come in one after another, 40 ms apart. */
export const CARD_STAGGER = 0.04;
export const cardsIn: Variants = {
  hidden: {},
  shown: { transition: { staggerChildren: CARD_STAGGER } },
};
export const cardIn: Variants = {
  hidden: { opacity: 0, y: 6, scale: 0.98 },
  shown: { opacity: 1, y: 0, scale: 1 },
};

/** A module that a filter adds or removes (Platform comparison). */
export const moduleIn: Variants = {
  hidden: { opacity: 0, scale: 0.98, y: -6 },
  shown: { opacity: 1, scale: 1, y: 0 },
  gone: { opacity: 0, scale: 0.98, transition: { duration: 0.2 } },
};
