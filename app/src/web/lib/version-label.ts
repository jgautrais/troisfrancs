/** How a version is written: "v0.9.2" for a release number, as it is otherwise ("dev"). */
export const versionLabel = (version: string) => (/^\d+\.\d+\.\d+/.test(version) ? `v${version}` : version);
