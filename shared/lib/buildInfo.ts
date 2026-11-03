export type BuildInfo = {
  version: string;
  buildNumber: number;
  buildId: string;
  builtAt: string | null;
  revision: string | null;
  dirty: boolean;
};

declare const __BTD_BUILD__: BuildInfo | undefined;
export const DEVELOPMENT_BUILD: BuildInfo = { version: '0.4.0', buildNumber: 0, buildId: 'development', builtAt: null, revision: null, dirty: true };
export const BUILD: BuildInfo = typeof __BTD_BUILD__ === 'undefined' ? DEVELOPMENT_BUILD : __BTD_BUILD__;
