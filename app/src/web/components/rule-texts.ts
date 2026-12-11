import { m } from "../paraglide/messages";
import type { RuleTexts } from "../lib/recurrence-form";
import { formatDayShort } from "../lib/day-format";
import type { Locale } from "../lib/format";

/** The words of a rule sentence ("Every month, on day 5, no end") in the language of the page: the dialog's block and its banner share them. */
export function ruleTexts(locale: Locale): RuleTexts {
  const text = (key: string, extra: Record<string, unknown> = {}) => (m as unknown as Record<string, (input?: Record<string, unknown>) => string>)[key](extra);
  const intl = (options: Intl.DateTimeFormatOptions, day: string) => new Intl.DateTimeFormat(locale === "en" ? "en-GB" : locale, { ...options, timeZone: "UTC" }).format(new Date(`${day}T12:00:00Z`));
  return {
    every: (frequency, interval) => text(`recur_every_${frequency}_${interval === 1 ? "one" : "many"}`, { n: interval }),
    on: (frequency, day) =>
      frequency === "day" ? null
      : frequency === "week" ? m.recur_on_weekday({ weekday: intl({ weekday: "long" }, day) })
      : frequency === "month" ? m.recur_on_monthday({ day: Number(day.slice(8, 10)) })
      : m.recur_on_yearday({ date: intl({ day: "numeric", month: "long" }, day) }),
    end: (kind, endDate, count) =>
      kind === "date" ? m.recur_end_sentence_date({ date: formatDayShort(endDate, locale) })
      : kind === "count" ? (count === 1 ? m.recur_end_sentence_count_one() : m.recur_end_sentence_count_many({ count }))
      : m.recur_end_sentence_none(),
    shortMonth: m.recur_note_short_month(),
    leapDay: m.recur_note_leap(),
  };
}
