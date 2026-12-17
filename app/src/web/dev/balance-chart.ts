// Development example of the Balance chart: not part of the build (`vite build` only builds index.html).
// Run `vite` and open /src/web/dev/balance-chart.html?lang=fr
import { mount } from "svelte";
import "../app.css";
import { applyLocale } from "../lib/current-locale.svelte";
import Example from "./BalanceChartExample.svelte";

const params = new URLSearchParams(location.search);
applyLocale(params.get("lang") === "fr" ? "fr" : "en");
mount(Example, { target: document.getElementById("app")! });
