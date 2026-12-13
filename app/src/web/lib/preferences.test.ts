import { expect, test } from "bun:test";
import en from "../../../messages/en.json";
import fr from "../../../messages/fr.json";
import { changeLocale, changePreference, type Preferences } from "./preferences";

const before: Preferences = { transfersInNet: false, addButton: true };

test("a saved change returns the preferences the server answered", async () => {
  const sent: unknown[] = [];
  const out = await changePreference(before, "transfersInNet", true, async (patch) => {
    sent.push(patch);
    return { transfersInNet: true, addButton: true };
  });
  expect(sent).toEqual([{ transfersInNet: true }]);
  expect(out).toEqual({ preferences: { transfersInNet: true, addButton: true }, saved: true });
});

test("a failed save (null answer or thrown error) gives back the previous state", async () => {
  expect(await changePreference(before, "addButton", false, async () => null)).toEqual({ preferences: before, saved: false });
  expect(await changePreference(before, "addButton", false, async () => { throw new Error("offline"); })).toEqual({ preferences: before, saved: false });
});

test("every settings message exists in both catalogs", () => {
  for (const key of ["user_settings", "settings_title", "settings_language", "settings_transfers_in_net", "settings_transfers_in_net_help", "settings_add_button", "settings_preferences", "settings_saved", "settings_save_failed"]) {
    expect(key in en).toBe(true);
    expect(key in fr).toBe(true);
  }
});

test("a language change is kept when the save succeeds and stays the previous one when it fails", async () => {
  const sent: string[] = [];
  expect(await changeLocale("fr", "en", async (locale) => { sent.push(locale); return null; })).toEqual({ locale: "en", saved: true });
  expect(sent).toEqual(["en"]);
  expect(await changeLocale("fr", "en", async () => "error_generic")).toEqual({ locale: "fr", saved: false });
  expect(await changeLocale("fr", "en", async () => { throw new Error("offline"); })).toEqual({ locale: "fr", saved: false });
});
