import { m } from "../paraglide/messages";
import { horizonOf, INTERVAL_MAX } from "../../shared/recurrence";
import { currentLocale } from "../lib/current-locale.svelte";
import { formatDayShort } from "../lib/day-format";

type Message = (input?: Record<string, unknown>) => string;

/** A message by its key, with the horizon and the interval limit some of them name, for the keys the pure modules name (errors, scope cards). */
export const dialogText = (today: string, key: string) => (m as unknown as Record<string, Message>)[key]({ horizon: formatDayShort(horizonOf(today), currentLocale.value), max: INTERVAL_MAX });

export const scopeText = (key: string, count?: number) => (m as unknown as Record<string, Message>)[key]({ count });

export const countText = (n: number) => (n === 1 ? m.recur_scope_count_one() : m.recur_scope_count_many({ count: n }));

/** The toast of a changed rule: how many occurrences it reached, how many exceptions it detached. */
export const updatedText = (count: number, detached = 0) =>
  (count === 1 ? m.recur_toast_rule_updated_one() : m.recur_toast_rule_updated_many({ count })) +
  (detached === 0 ? "" : detached === 1 ? m.recur_toast_detached_one() : m.recur_toast_detached_many({ count: detached }));
