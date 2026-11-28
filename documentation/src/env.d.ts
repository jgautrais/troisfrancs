/// <reference path="../.astro/types.d.ts" />

interface ImportMetaEnv {
  /** Release number without the leading "v", "dev" by default. */
  readonly DOCS_VERSION: string;
  /** Short commit of a preview build, empty otherwise. */
  readonly DOCS_COMMIT: string;
}
