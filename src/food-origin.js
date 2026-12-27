import { PRODUCTION_ORIGIN as defaultApiOrigin } from "./tbf-route.js";
export { defaultApiOrigin };

// Missing GitHub Actions variables are passed as an empty string. Reject a
// malformed override before publishing any HTML or building a signed URL.
export function foodApiOrigin(value) {
  if (value === undefined || value === "") return defaultApiOrigin;
  if (typeof value !== "string" ||
      !/^https:\/\/(?:[a-z0-9.-]+|\[[0-9a-f:]+\])(?::\d+)?$/u.test(value) ||
      !URL.canParse(value) || new URL(value).origin !== value) {
    throw new Error("VITE_TBF_API_ORIGIN must be an HTTPS origin without a trailing slash");
  }
  return value;
}
