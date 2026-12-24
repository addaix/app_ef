/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Base URL of the app_ef backend (qh-over-EfService). Mounted on enlace,
   *  the platform's build injects `/api/app_ef`; unset → the local dev default. */
  readonly VITE_API_BASE?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
