import { domMax } from "motion/react";

/**
 * Motion's animation and layout features, loaded in their own chunk after the
 * first paint (LazyMotion), so they never hold up the figures.
 */
export default domMax;
