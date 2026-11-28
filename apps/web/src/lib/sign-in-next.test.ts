import { expect, it } from "vitest";
import { newAccountDestination, ownerEntry, signInNext } from "./sign-in-next.js";

it("honours same-origin relative next paths and rejects absolute or protocol-relative URLs", () => {
  expect(signInNext("/platform-admin")).toBe("/platform-admin");
  expect(signInNext("/restaurants/r1/home")).toBe("/restaurants/r1/home");
  expect(signInNext("/integrations/setup")).toBe("/integrations/setup");
  expect(signInNext("/admin/plugins")).toBe("/admin/plugins");
  expect(signInNext("/mcp/oauth/callback?code=c&state=s")).toBe(
    "/mcp/oauth/callback?code=c&state=s",
  );
  expect(signInNext("/invite/abc_DEF-123")).toBe("/invite/abc_DEF-123");
  expect(signInNext("/app")).toBe("/app");
  expect(signInNext("/invite/abc/../../app")).toBe("/app");
  expect(signInNext(null)).toBeNull();
  expect(signInNext("https://example.com/invite/abc")).toBeNull();
  expect(signInNext("//example.com/invite/abc")).toBeNull();
  expect(signInNext("/\\example.com/invite/abc")).toBeNull();
  expect(signInNext("platform-admin")).toBeNull();
});

it("sends a signed-in person to the owner app, not the agent shell", () => {
  expect(ownerEntry(null)).toBe("/restaurants");
  expect(ownerEntry("/")).toBe("/restaurants");
  expect(ownerEntry("/app")).toBe("/restaurants");
  expect(ownerEntry("/app/board")).toBe("/app/board");
  expect(ownerEntry("/app/bot-1")).toBe("/app/bot-1");
  expect(ownerEntry("/app?settings=account")).toBe("/restaurants");
  expect(ownerEntry("/invite/abc_DEF-123")).toBe("/invite/abc_DEF-123");
  expect(ownerEntry("/restaurants/r1/home")).toBe("/restaurants/r1/home");
  expect(ownerEntry("/platform-admin")).toBe("/platform-admin");
});

it("starts a new account in onboarding unless it came for an invite", () => {
  expect(newAccountDestination("/invite/abc_DEF-123")).toBe("/invite/abc_DEF-123");
  expect(newAccountDestination("/integrations/setup")).toBe("/onboarding");
  expect(newAccountDestination(null)).toBe("/onboarding");
});
