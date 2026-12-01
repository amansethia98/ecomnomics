import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const composeDir = path.resolve(import.meta.dirname, "../../compose");
const caddyfiles = ["Caddyfile.prod", "Caddyfile.cloudflare.example"];

// Top-level `handle` blocks of the HTTPS site in file order, with their upstream. Caddy sorts `handle`
// blocks with path matchers by specificity and keeps the matcher-less catch-all last; these sites only
// use plain paths and one trailing `*`, so first-match by longest matcher is the same routing.
function routes(config: string) {
  const site = config.slice(config.lastIndexOf("app.example.com} {"));
  const out: { matcher: string | null; upstream: string | undefined; body: string }[] = [];
  const re = /\n\thandle( [^\s{]+)? \{([\s\S]*?)\n\t\}/g;
  for (let m = re.exec(site); m; m = re.exec(site)) {
    out.push({
      matcher: m[1]?.trim() ?? null,
      upstream: /reverse_proxy (\S+)/.exec(m[2]!)?.[1],
      body: m[2]!,
    });
  }
  return out;
}

function upstreamFor(config: string, uriPath: string) {
  const table = routes(config);
  const matches = (matcher: string) =>
    matcher.endsWith("*") ? uriPath.startsWith(matcher.slice(0, -1)) : uriPath === matcher;
  const hit = table
    .filter((r) => r.matcher !== null && matches(r.matcher))
    .sort((a, b) => b.matcher!.length - a.matcher!.length)[0];
  return (hit ?? table.find((r) => r.matcher === null))?.upstream;
}

describe.each(caddyfiles)("%s agent API route", (filename) => {
  const config = readFileSync(path.join(composeDir, filename), "utf8");

  it("sends /agent/v1/* to the API with the deploy retry and client address", () => {
    const route = routes(config).find((r) => r.matcher === "/agent/v1/*");
    expect(route?.upstream).toBe("api:3100");
    expect(route?.body).toContain("import deploy_retry");
    expect(route?.body).toContain("header_up X-Forwarded-For {client_ip}");
  });

  it("routes agent paths, including nested paths, to the API", () => {
    for (const p of [
      "/agent/v1/restaurant",
      "/agent/v1/fetch-plan",
      "/agent/v1/fetches",
      "/agent/v1/fetches/check",
      "/agent/v1/metric-reports",
      "/agent/v1/payout-reports",
      "/agent/v1/actions/abc",
    ]) {
      expect(upstreamFor(config, p), p).toBe("api:3100");
    }
  });

  it("does not widen the API surface beyond /agent/v1/", () => {
    for (const p of [
      "/agent",
      "/agent/",
      "/agents",
      "/agentx/v1/restaurant",
      "/agent/v2/restaurant",
      "/agent/v1",
    ]) {
      expect(upstreamFor(config, p), p).toBe("web:5173");
    }
  });

  it("keeps the existing routes unchanged", () => {
    expect(upstreamFor(config, "/health")).toBe("api:3100");
    expect(upstreamFor(config, "/ready")).toBe("api:3100");
    expect(upstreamFor(config, "/api/auth/session")).toBe("api:3100");
    expect(upstreamFor(config, "/rpc/computer/status")).toBe("api:3100");
    expect(upstreamFor(config, "/")).toBe("web:5173");
    expect(upstreamFor(config, "/sign-in")).toBe("web:5173");
  });

  it("still logs agent requests through the redacting access log", () => {
    const site = config.slice(config.lastIndexOf("app.example.com} {"));
    expect(site).toContain("import access_log");
    expect(config).toContain("request>headers>Authorization delete");
  });
});
