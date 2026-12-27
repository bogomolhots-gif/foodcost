import { stubFoodFetch } from "./food-fetch.fixture.js";
import { afterEach, expect, it, vi } from "vitest";
import { defaultApiOrigin, foodApiOrigin } from "./food-origin.js";
import { bowlCatalogUrl } from "./station-catalog.js";

afterEach(() => vi.unstubAllGlobals());

it("accepts a canonical HTTPS origin or the temporary default for an empty Actions variable", () => {
  expect(defaultApiOrigin).toBe("https://tbf-api-karen-djin.waw0.amvera.tech");
  expect(foodApiOrigin()).toBe(defaultApiOrigin);
  expect(foodApiOrigin("")).toBe(defaultApiOrigin);
  expect(foodApiOrigin("https://api.example.org:8443")).toBe("https://api.example.org:8443");
  for (const invalid of ["http://api.example.org", "//example.org", "https://user:pass@api.example.org",
    "https://@api.example.org", "https://api.example.org/", "https://api.example.org/food",
    "https://api.example.org/..", "https://api.example.org?", "https://api.example.org#",
    "https://api.example.org:98001", "https://", " ", null]) {
    expect(() => foodApiOrigin(invalid)).toThrow(/VITE_TBF_API_ORIGIN/);
  }
  expect(bowlCatalogUrl).toBe("https://bogomolhots-gif.github.io/tbf-app/food-bowls.json");
});

it("limits signed requests to the built Food API even with a conflicting launch query", async () => {
  vi.stubGlobal("location", new URL("https://example.invalid/foodcost/?api=https://else.invalid&VITE_TBF_API_ORIGIN=https://else.invalid"));
  const signed = stubFoodFetch(async () => ({ ok: true, json: async () => ({ ok: true }) }));
  vi.resetModules();
  const { requestFoodApi } = await import("./food-api.js");
  for (const path of ["../me", "%2e%2e/me", "adsgram/../../me", "/food/activity", "//else.invalid/",
    "https://else.invalid/", "catalog\\..\\me", "api#fragment", "catalog/%2F..%2Fme", "", undefined]) {
    await expect(requestFoodApi("synthetic", path)).rejects.toThrow("Invalid Food Cost API path");
  }
  expect(fetch).not.toHaveBeenCalled();
  const path = "catalog/flavors?" + new URLSearchParams({ q: "киви / лимон?" });
  await requestFoodApi("synthetic", path);
  expect(signed).toHaveBeenCalledOnce();
  expect(signed).toHaveBeenCalledWith(foodApiOrigin(process.env.VITE_TBF_API_ORIGIN) + "/food/" + path,
    expect.objectContaining({ credentials: "omit", redirect: "error", referrerPolicy: "no-referrer",
      cache: "no-store", headers: { "X-Telegram-Init-Data": "synthetic" } }));
});
