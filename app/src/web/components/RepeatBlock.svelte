<script lang="ts">
  import { m } from "../paraglide/messages";
  import { FREQUENCIES, INTERVAL_MAX, OCCURRENCES_MAX, horizonOf } from "../../shared/recurrence";
  import { ruleTexts } from "./rule-texts";
  import DateInput from "./DateInput.svelte";
  import { isValidDay } from "../../shared/day";
  import SelectMenu from "./SelectMenu.svelte";
  import { currentLocale } from "../lib/current-locale.svelte";
  import { formatDayShort } from "../lib/day-format";
  import { ruleHint, ruleSentence, type EndKind, type RepeatError, type RepeatField, type RepeatFields } from "../lib/recurrence-form";

  /**
   * The "Repeat" block of the operation dialog (DESIGN.md, "Repeat in the operation dialog"): the switch, and while it is
   * on the rule (every N units, end) with its sentence. The page owns the fields and the errors; the block shows an
   * error once its field was left, or after a save attempt (`submitted`).
   */
  let { on = $bindable(), fields = $bindable(), start, today, existing, errors, submitted, fixed = false, transfer = false }: {
    on: boolean;
    fields: RepeatFields;
    /** Date of the first occurrence (the date field of the dialog). */
    start: string;
    today: string;
    /** An operation that is not yet an occurrence, being edited. */
    existing: boolean;
    errors: RepeatError[];
    submitted: boolean;
    /** The rule editor: the block is always on and has no switch. */
    fixed?: boolean;
    /** The block repeats a transfer: the note on an existing one says "transfer". */
    transfer?: boolean;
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
  const texts = $derived(ruleTexts(locale));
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
  {#if !fixed}
  <label class="repeat-switch">
    <input type="checkbox" role="switch" class="sr-only" bind:checked={on} aria-describedby="repeat-state" data-testid="repeat-switch" />
    <span class="repeat-track" aria-hidden="true"><span class="repeat-thumb"></span></span>
    <span class="repeat-text">
      <span class="repeat-name">{m.recur_repeat_label()}</span>
      <span id="repeat-state" class="repeat-state">{on ? m.recur_state_on() : m.recur_state_off()}</span>
    </span>
  </label>
  {/if}

  {#if on || fixed}
    <div class="repeat-card" role="group" aria-label={m.recur_rule_label()}>
      <div class="repeat-line">
        <span class="repeat-word">{m.recur_every()}</span>
        <input id="recur-interval" class="input repeat-interval" inputmode="numeric" autocomplete="off" aria-label={m.recur_every()} bind:value={fields.interval}
          onblur={() => touch("interval")}
          aria-invalid={errorOf("interval") ? "true" : undefined} aria-describedby={errorOf("interval") ? "recur-interval-error" : undefined} data-invalid={errorOf("interval") ? "true" : undefined} />
        <SelectMenu id="recur-unit" class="repeat-unit" label={m.recur_unit_label()} bind:value={fields.frequency}
          options={FREQUENCIES.map((f) => ({ value: f, label: unitLabel(f) }))} />
      </div>
      {#if errorOf("interval")}<p id="recur-interval-error" class="m-0 text-sm text-danger" role="alert">{text(errorOf("interval")!.key)}</p>{/if}

      <div class="repeat-line">
        <span class="repeat-word">{m.recur_end_label()}</span>
        <SelectMenu id="recur-end-kind" class="repeat-end" label={m.recur_end_label()} bind:value={fields.endKind}
          options={endKinds.map((k) => ({ value: k.value, label: k.label() }))} />
        {#if fields.endKind === "date"}
          <DateInput id="recur-end-date" class="repeat-end-date" aria-label={m.recur_end_date_label()} min={isValidDay(start) ? start : undefined} bind:value={fields.endDate}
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
        {#if existing}<p class="repeat-hint">{transfer ? m.recur_become_first_transfer() : m.recur_become_first()}</p>{/if}
      </div>
    </div>
  {/if}
</div>
