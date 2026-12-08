/// <reference types="vite/client" />

declare module '*.md?raw' {
  const content: string;
  export default content;
}

interface ImportMetaEnv {
  readonly VITE_GOOGLE_TAG_ID?: string;
  /** @deprecated use VITE_GOOGLE_TAG_ID */
  readonly VITE_GA_MEASUREMENT_ID?: string;
}
