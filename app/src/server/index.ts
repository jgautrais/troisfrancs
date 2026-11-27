import { resolve } from "node:path";
import { createApp } from "./app";

const app = createApp({
  version: process.env.VERSION || "dev",
  webRoot: resolve(process.env.WEB_ROOT || "dist/web"),
});

export default {
  port: Number(process.env.PORT) || 3000,
  fetch: app.fetch,
};
