import { expect, test } from "bun:test";
import { describeClient } from "./client-software";

const mozilla = "Mozilla/5.0";
const webkit = "AppleWebKit/537.36 (KHTML, like Gecko)";
const apple = "AppleWebKit/605.1.15 (KHTML, like Gecko)";
const iphone = "(iPhone; CPU iPhone OS 18_1 like Mac OS X)";
const ipad = "(iPad; CPU OS 17_0 like Mac OS X)";
const android = "(Linux; Android 10; K)";
const windows = "(Windows NT 10.0; Win64; x64)";
const mac = "(Macintosh; Intel Mac OS X 10_15_7)";
const linux = "(X11; Linux x86_64)";

const CASES: [string, string, string][] = [
  ["Firefox", "macOS", `${mozilla} (Macintosh; Intel Mac OS X 10.15; rv:133.0) Gecko/20100101 Firefox/133.0`],
  ["Firefox", "Linux", `${mozilla} (X11; Ubuntu; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0`],
  ["Firefox", "Android", `${mozilla} (Android 15; Mobile; rv:133.0) Gecko/133.0 Firefox/133.0`],
  ["Firefox", "iOS", `${mozilla} ${iphone} ${apple} FxiOS/133.0 Mobile/15E148 Safari/605.1.15`],
  ["Edge", "Windows", `${mozilla} ${windows} ${webkit} Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0`],
  ["Edge", "Android", `${mozilla} ${android} ${webkit} Chrome/131.0.0.0 Mobile Safari/537.36 EdgA/131.0.0.0`],
  ["Edge", "iOS", `${mozilla} ${iphone} ${apple} Version/18.0 EdgiOS/131.0 Mobile/15E148 Safari/604.1`],
  ["Opera", "Windows", `${mozilla} ${windows} ${webkit} Chrome/131.0.0.0 Safari/537.36 OPR/116.0.0.0`],
  ["Opera", "iOS", `${mozilla} ${iphone} ${apple} Version/18.0 Mobile/15E148 Safari/604.1 OPT/5.0.0`],
  ["Samsung Internet", "Android", `${mozilla} ${android} ${webkit} SamsungBrowser/27.0 Chrome/125.0.0.0 Mobile Safari/537.36`],
  ["Chrome", "Windows", `${mozilla} ${windows} ${webkit} Chrome/131.0.0.0 Safari/537.36`],
  ["Chrome", "ChromeOS", `${mozilla} (X11; CrOS x86_64 14541.0.0) ${webkit} Chrome/131.0.0.0 Safari/537.36`],
  ["Chrome", "Linux", `${mozilla} ${linux} ${webkit} HeadlessChrome/131.0.0.0 Safari/537.36`],
  ["Chrome", "Android", `${mozilla} ${android} ${webkit} Chrome/131.0.0.0 Mobile Safari/537.36`],
  ["Chrome", "iPadOS", `${mozilla} ${ipad} ${apple} CriOS/131.0 Mobile/15E148 Safari/604.1`],
  ["Safari", "macOS", `${mozilla} ${mac} ${apple} Version/18.1 Safari/605.1.15`],
  ["Safari", "iOS", `${mozilla} ${iphone} ${apple} Version/18.1 Mobile/15E148 Safari/604.1`],
];

test("names the browser and the system, without a version", () => {
  for (const [browser, os, header] of CASES) expect(describeClient(header), header).toEqual({ browser, os });
});

test("what is not recognised has no name", () => {
  for (const header of [null, "", "curl/8.5.0"]) expect(describeClient(header), String(header)).toEqual({ browser: null, os: null });
  expect(describeClient(`${mozilla} ${linux}`)).toEqual({ browser: null, os: "Linux" });
});
