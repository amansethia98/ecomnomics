/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_DEFAULT_UI_LOCALE?: string;
  /** Dev only: the dev page reads this restaurant from a local snapshot preview API. */
  readonly VITE_OWNER_PREVIEW_RESTAURANT?: string;
  /** Build id (`YYYYMMDDHHMMSS`) of a production build; empty on the dev server. */
  readonly RAKAZO_BUILD?: string;
  /** Dev only: the dev Topline page reads this restaurant from a local snapshot preview API. */
  readonly VITE_OWNER_PREVIEW_RESTAURANT?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

declare module "*.po" {
  export const messages: Record<string, unknown>;
}
