import { mount } from "svelte";
import "./app.css";
import App from "./App.svelte";
import { applyLocale } from "./lib/current-locale.svelte";
import { pickLocale } from "./lib/locale";

applyLocale(pickLocale(navigator.languages ?? [navigator.language]));

mount(App, { target: document.getElementById("app")! });
