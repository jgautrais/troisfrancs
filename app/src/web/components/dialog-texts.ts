import { m } from "../paraglide/messages";
import { horizonOf, INTERVAL_MAX } from "../../shared/recurrence";
import type { OfferState, PendingChange } from "../lib/payee-offer";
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

/** The offer of a default category, as its button says it, or the confirmation of the answer. */
export const offerText = ({ kind, offer }: OfferState) =>
  kind === "offer" ? m.payee_offer_accept({ payee: offer.payee, category: offer.category })
  : kind === "accepted" ? m.payee_offer_accepted({ payee: offer.payee, category: offer.category })
  : m.payee_offer_muted({ payee: offer.payee });

/** The same, read aloud: the offer says it is a suggestion. */
export const offerAnnouncement = (state: OfferState | null) =>
  !state ? "" : state.kind === "offer" ? m.payee_offer_announce({ payee: state.offer.payee, category: state.offer.category }) : offerText(state);

/** The toast when the item is saved and the answer to the offer is not. */
export function offerFailedText({ kind, payee }: PendingChange, recurrence: boolean) {
  if (kind === "muted") return recurrence ? m.payee_offer_mute_failed_recurrence({ payee }) : m.payee_offer_mute_failed_transaction({ payee });
  return recurrence ? m.payee_offer_failed_recurrence({ payee }) : m.payee_offer_failed_transaction({ payee });
}
