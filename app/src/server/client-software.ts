/** The browser and the system behind the userAgent string a browser sends, as names without a version; null when not recognised. */
export interface ClientSoftware {
  browser: string | null;
  os: string | null;
}

// First match wins: most browsers also claim to be Chrome or Safari, and iOS devices claim to be Mac OS X.
const BROWSERS: [string, RegExp][] = [
  ["Firefox", /Firefox\/|FxiOS\//],
  ["Edge", /Edg\/|EdgA\/|EdgiOS\//],
  ["Opera", /OPR\/|OPT\/|OPiOS\/|Opera/],
  ["Samsung Internet", /SamsungBrowser\//],
  ["Chrome", /Chrome\/|CriOS\//],
  ["Safari", /Version\/[\d.]+ (Mobile\/\w+ )?Safari\//],
];

const SYSTEMS: [string, RegExp][] = [
  ["iOS", /iPhone|iPod/],
  ["iPadOS", /iPad/],
  ["Android", /Android/],
  ["ChromeOS", /CrOS/],
  ["Windows", /Windows/],
  ["macOS", /Macintosh/],
  ["Linux", /Linux/],
];

const match = (names: [string, RegExp][], header: string) => names.find(([, pattern]) => pattern.test(header))?.[0] ?? null;

export function describeClient(header: string | null | undefined): ClientSoftware {
  return { browser: match(BROWSERS, header ?? ""), os: match(SYSTEMS, header ?? "") };
}
