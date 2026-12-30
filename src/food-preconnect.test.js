import { afterEach, expect, it, vi } from "vitest";
import config from "../vite.config.js";
import { PRODUCTION_ORIGIN, RESERVE_ORIGIN } from "./tbf-route.js";

afterEach(() => vi.unstubAllEnvs());

it("uses the mobile standby only for a production Food Cost build", () => {
  for (const [origin, mode, wanted] of [
    ["", "production", [PRODUCTION_ORIGIN, RESERVE_ORIGIN]],
    [PRODUCTION_ORIGIN, "production", [PRODUCTION_ORIGIN, RESERVE_ORIGIN]],
    [PRODUCTION_ORIGIN, "development", [PRODUCTION_ORIGIN]],
    ["https://api.example.org", "production", ["https://api.example.org"]]
  ]) {
    vi.stubEnv("VITE_TBF_API_ORIGIN", origin);
    const plugin=config({mode}).plugins.find(p=>p.name==="food-api-preconnect");
    const tags=plugin.transformIndexHtml();
    expect(tags.map(t=>t.attrs.href)).toEqual(wanted);
    expect(tags.every(t=>t.attrs.rel==="preconnect" && t.attrs.crossorigin==="anonymous")).toBe(true);
  }
});
