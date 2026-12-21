// Development example of the mobile Flow chart: not part of the build (`vite build` only builds index.html).
// Run `vite` and open /src/web/dev/flow-drill.html?lang=fr&case=standard|long|drawn|empty (no case: all of them).
import { mount } from "svelte";
import "../app.css";
import { applyLocale } from "../lib/current-locale.svelte";
import Example from "./FlowDrillExample.svelte";

const params = new URLSearchParams(location.search);
applyLocale(params.get("lang") === "fr" ? "fr" : "en");
mount(Example, { target: document.getElementById("app")!, props: { only: params.get("case") } });
