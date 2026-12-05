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
 * A block that comes in: a fade, never a slide, so nothing moves on first load. Going
 * out is a quick fade, and an incoming block waits for it (mode "wait"), so the old and
 * the new never show text over each other.
 */
export const blockIn: Variants = {
  hidden: { opacity: 0 },
  shown: { opacity: 1, transition: { duration: 0.16 } },
  gone: { opacity: 0, transition: { duration: 0.1 } },
};

/** The headline cards come in one after another, 40 ms apart. */
export const CARD_STAGGER = 0.04;
export const cardsIn: Variants = {
  hidden: {},
  shown: { transition: { staggerChildren: CARD_STAGGER } },
};
export const cardIn: Variants = {
  hidden: { opacity: 0 },
  shown: { opacity: 1 },
};

/** A module that a filter adds or removes (Platform comparison). */
/**
 * A module that comes or goes on a filter change (Platform comparison): it fades
 * and folds in the page flow, so the block below follows it at every frame and
 * never overlaps it. The margin cancels the column gap as it folds.
 */
export const moduleIn: Variants = {
  hidden: { opacity: 0, height: 0, marginTop: "-1.25rem" },
  shown: { opacity: 1, height: "auto", marginTop: 0 },
  gone: {
    opacity: 0,
    height: 0,
    marginTop: "-1.25rem",
    transition: { opacity: { duration: 0.12 }, default: { duration: 0.24 } },
  },
};
