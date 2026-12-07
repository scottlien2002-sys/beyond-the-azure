/** Build-time values injected by vite.config.ts `define`. */
declare const __BTA_COMMIT__: string;
declare const __BTA_STAGE__: string;
declare const __BTA_BUILD_TIME__: string;

export const BUILD = {
  commit: typeof __BTA_COMMIT__ === "string" ? __BTA_COMMIT__ : "dev",
  stage: typeof __BTA_STAGE__ === "string" ? __BTA_STAGE__ : "dev",
  builtAt: typeof __BTA_BUILD_TIME__ === "string" ? __BTA_BUILD_TIME__ : "",
} as const;
