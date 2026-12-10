<script lang="ts">
  import { m } from "../paraglide/messages";
  import { FREQUENCIES, INTERVAL_MAX, OCCURRENCES_MAX, horizonOf } from "../../shared/recurrence";
  import { datePicker } from "../actions/date-picker";
  import { currentLocale } from "../lib/current-locale.svelte";
  import { formatDayShort } from "../lib/day-format";
  import { ruleHint, ruleSentence, type EndKind, type RepeatError, type RepeatField, type RepeatFields, type RuleTexts } from "../lib/recurrence-form";

  /**
   * The "Repeat" block of the operation dialog (DESIGN.md, "Repeat in the operation dialog"): the switch, and while it is
   * on the rule (every N units, end) with its sentence. The page owns the fields and the errors; the block shows an
   * error once its field was left, or after a save attempt (`submitted`).
   */
  let { on = $bindable(), fields = $bindable(), start, today, existing, errors, submitted }: {
    on: boolean;
    fields: RepeatFields;
    /** Date of the first occurrence (the date field of the dialog). */
    start: string;
    today: string;
    /** An operation that is not yet an occurrence, being edited. */
    existing: boolean;
    errors: RepeatError[];
    submitted: boolean;
  } = $props();

  const locale = $derived(currentLocale.value);
  let touched = $state<RepeatField[]>([]);
  const touch = (field: RepeatField) => {
    if (!touched.includes(field)) touched = [...touched, field];
  };
  const errorOf = (field: RepeatField) => (submitted || touched.includes(field) ? errors.find((e) => e.field === field) : undefined);
  const text = (key: string, extra: Record<string, unknown> = {}) =>
    (m as unknown as Record<string, (input?: Record<string, unknown>) => string>)[key]({ max: key.includes("interval") ? INTERVAL_MAX : OCCURRENCES_MAX, horizon: formatDayShort(horizonOf(today), locale), ...extra });

  const plural = $derived(fields.interval.trim() === "1" ? "one" : "many");
  const unitLabel = (frequency: string) => text(`recur_unit_${frequency}_${plural}`);
  const intl = (options: Intl.DateTimeFormatOptions, day: string) => new Intl.DateTimeFormat(locale === "en" ? "en-GB" : locale, { ...options, timeZone: "UTC" }).format(new Date(`${day}T12:00:00Z`));

  const texts: RuleTexts = $derived({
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
  });
  const sentence = $derived(ruleSentence(fields, start, texts));
  const hint = $derived.by(() => {
    const h = ruleHint(fields, start, today);
    const horizon = formatDayShort(h.horizon, locale);
    if (h.total === null || h.last === null) return m.recur_hint_open({ horizon });
    const total = h.total === 1 ? m.recur_hint_end_one({ last: formatDayShort(h.last, locale) }) : m.recur_hint_end({ count: h.total, last: formatDayShort(h.last, locale) });
    return h.beyondHorizon ? `${total} ${m.recur_hint_beyond({ horizon })}` : total;
  });

  const endKinds: { value: EndKind; label: () => string }[] = [
    { value: "none", label: () => m.recur_end_none() },
    { value: "date", label: () => m.recur_end_date() },
    { value: "count", label: () => m.recur_end_count() },
  ];
</script>

<div class="sheet-wide repeat" data-testid="repeat-block">
  <label class="repeat-switch">
    <input type="checkbox" role="switch" class="sr-only" bind:checked={on} aria-describedby="repeat-state" data-testid="repeat-switch" />
    <span class="repeat-track" aria-hidden="true"><span class="repeat-thumb"></span></span>
    <span class="repeat-text">
      <span class="repeat-name">{m.recur_repeat_label()}</span>
      <span id="repeat-state" class="repeat-state">{on ? m.recur_state_on() : m.recur_state_off()}</span>
    </span>
  </label>

  {#if on}
    <div class="repeat-card" role="group" aria-label={m.recur_rule_label()}>
      <div class="repeat-line">
        <span class="repeat-word">{m.recur_every()}</span>
        <input id="recur-interval" class="input repeat-interval" inputmode="numeric" autocomplete="off" aria-label={m.recur_every()} bind:value={fields.interval}
          onblur={() => touch("interval")}
          aria-invalid={errorOf("interval") ? "true" : undefined} aria-describedby={errorOf("interval") ? "recur-interval-error" : undefined} data-invalid={errorOf("interval") ? "true" : undefined} />
        <select id="recur-unit" class="input repeat-unit" aria-label={m.recur_unit_label()} bind:value={fields.frequency}>
          {#each FREQUENCIES as f (f)}<option value={f}>{unitLabel(f)}</option>{/each}
        </select>
      </div>
      {#if errorOf("interval")}<p id="recur-interval-error" class="m-0 text-sm text-danger" role="alert">{text(errorOf("interval")!.key)}</p>{/if}

      <div class="repeat-line">
        <span class="repeat-word">{m.recur_end_label()}</span>
        <select id="recur-end-kind" class="input repeat-end" aria-label={m.recur_end_label()} bind:value={fields.endKind}>
          {#each endKinds as k (k.value)}<option value={k.value}>{k.label()}</option>{/each}
        </select>
        {#if fields.endKind === "date"}
          <input id="recur-end-date" type="date" class="input repeat-end-date" aria-label={m.recur_end_date_label()} use:datePicker bind:value={fields.endDate}
            onblur={() => touch("endDate")}
            aria-invalid={errorOf("endDate") ? "true" : undefined} aria-describedby={errorOf("endDate") ? "recur-end-date-error" : undefined} data-invalid={errorOf("endDate") ? "true" : undefined} />
        {:else if fields.endKind === "count"}
          <input id="recur-count" class="input repeat-count" inputmode="numeric" autocomplete="off" aria-label={m.recur_end_count_label()} bind:value={fields.count}
            onblur={() => touch("count")}
            aria-invalid={errorOf("count") ? "true" : undefined} aria-describedby={errorOf("count") ? "recur-count-error" : undefined} data-invalid={errorOf("count") ? "true" : undefined} />
          <span class="repeat-word">{fields.count.trim() === "1" ? m.recur_occurrence_one() : m.recur_occurrence_many()}</span>
        {/if}
      </div>
      {#if errorOf("endDate")}<p id="recur-end-date-error" class="m-0 text-sm text-danger" role="alert">{text(errorOf("endDate")!.key)}</p>{/if}
      {#if errorOf("count")}<p id="recur-count-error" class="m-0 text-sm text-danger" role="alert">{text(errorOf("count")!.key)}</p>{/if}

      <div class="repeat-sentence">
        <p class="repeat-rule" role="status" data-testid="repeat-sentence">{sentence}</p>
        <p class="repeat-hint" data-testid="repeat-hint">{hint}</p>
        {#if existing}<p class="repeat-hint">{m.recur_become_first()}</p>{/if}
      </div>
    </div>
  {/if}
</div>
