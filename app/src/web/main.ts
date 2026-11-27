import { mount } from "svelte";
import "./app.css";
import App from "./App.svelte";
import { setLocale } from "./paraglide/runtime";
import { pickLocale } from "./lib/locale";

const locale = pickLocale(navigator.languages ?? [navigator.language]);
setLocale(locale, { reload: false });
document.documentElement.lang = locale;

mount(App, { target: document.getElementById("app")! });
