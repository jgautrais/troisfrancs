/** Release number without the leading "v" ("dev" by default): use it in examples. */
export const version: string = import.meta.env.DOCS_VERSION;

/** What the navigation bar shows: the version, plus the short commit of a preview. */
export const versionLabel: string = import.meta.env.DOCS_COMMIT
  ? `${version} (${import.meta.env.DOCS_COMMIT})`
  : version;
