export const MCP_OAUTH_CALLBACK_PATH = "/mcp/oauth/callback";
export const SLACK_INSTALL_CALLBACK_PATH = "/messaging/slack/callback";

const INVITE_PATH = /^\/invite\/[A-Za-z0-9_-]{1,200}$/;

/** The page sign-in or sign-up may return to. Same-origin relative paths only, so `next` can't redirect off the app. */
export function signInNext(next: string | null): string | null {
  if (!next) return null;
  if (!next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) return null;
  if (
    next.includes("\\") ||
    [...next].some((char) => {
      const code = char.charCodeAt(0);
      return code < 32 || code === 127;
    })
  )
    return null;
  try {
    const url = new URL(next, "https://example.invalid");
    if (url.origin !== "https://example.invalid" || url.username || url.password) return null;
    const path = `${url.pathname}${url.search}${url.hash}`;
    if (!path.startsWith("/") || path.startsWith("//")) return null;
    return path;
  } catch {
    return null;
  }
}

/** Where a new account starts: an invite it came for, otherwise onboarding. */
export function newAccountDestination(next: string | null): string {
  return next && INVITE_PATH.test(next) ? next : "/onboarding";
}

/**
 * Where a sign-in with no page of its own returns. The site root and the bare agent
 * shell open the restaurant list. A page the person asked for still opens, including
 * a bot chat, because onboarding and a protected link finish there.
 */
export function ownerEntry(next: string | null): string {
  if (!next || next === "/" || next === "/app" || next.startsWith("/app?")) {
    return "/restaurants";
  }
  return next;
}
