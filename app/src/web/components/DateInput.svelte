<script lang="ts">
  import { roomBelow } from "../actions/room-below";
  import { onMount, tick } from "svelte";
  import type { HTMLInputAttributes } from "svelte/elements";
  import { customCalendar, datePicker } from "../actions/date-picker";
  import { m } from "../paraglide/messages";
  import { currentLocale } from "../lib/current-locale.svelte";
  import { clampDay, dayName, isDisabled, monthGrid, monthStart, monthTitle, moveDay, addMonths, weekdayNames } from "../lib/date-picker";
  import { localToday } from "../lib/today";
  import { isValidDay } from "../../shared/day";

  /**
   * A date field (DESIGN.md, "Dates"): the browser's native `type="date"` field, so the segments, the typing and the
   * validation stay the browser's, in the box of the select menus with a calendar icon drawn at the end. With a mouse
   * or a trackpad the app draws its own calendar panel under the field (the native one is kept from opening); on a
   * touch screen the native calendar stays and a click anywhere opens it (`datePicker`). Choosing a
   * day fires `input` then `change` on the field, so the users of the field cannot tell it from typing. Every other
   * attribute goes to the input; `min` and `max` also bound the days of the panel.
   */
  let { value = $bindable(""), class: extra = "", ...rest }: Omit<HTMLInputAttributes, "type" | "value"> & { value?: string } = $props();

  let custom = $state(customCalendar());
  let open = $state(false);
  /** The focus is in the panel (opened by the button or Alt+Down), not in the field (opened by a click on it). */
  let inside = $state(false);
  let focusDay = $state("");
  let above = $state(false);
  let end = $state(false);
  let root = $state<HTMLSpanElement>();
  let input = $state<HTMLInputElement>();
  let panel = $state<HTMLDivElement>();

  const text = (v: unknown) => (typeof v === "string" && isValidDay(v) ? v : undefined);
  const min = $derived(text(rest.min));
  const max = $derived(text(rest.max));
  const today = $derived(open ? localToday() : "");
  const locale = $derived(currentLocale.value);
  const viewStart = $derived(focusDay ? monthStart(focusDay) : "");
  const grid = $derived(viewStart ? monthGrid(Number(viewStart.slice(0, 4)), Number(viewStart.slice(5, 7))) : []);
  const names = $derived(weekdayNames(locale));
  const prevDisabled = $derived(!!min && addMonths(viewStart, -1).slice(0, 7) < min.slice(0, 7));
  const nextDisabled = $derived(!!max && addMonths(viewStart, 1).slice(0, 7) > max.slice(0, 7));
  const dayId = (iso: string) => `${rest.id ?? "date"}-day-${iso}`;

  onMount(() => {
    const pointer = matchMedia("(pointer: fine)");
    const follow = () => {
      custom = customCalendar();
      if (!custom) open = false;
    };
    pointer.addEventListener("change", follow);
    return () => pointer.removeEventListener("change", follow);
  });

  async function show(focusIn: boolean) {
    if (!custom || rest.disabled || rest.readonly) return;
    const start = isValidDay(value) ? value : localToday();
    focusDay = clampDay(start, min, max);
    inside = focusIn;
    open = true;
    await tick();
    above = false;
    end = false;
    if (root && panel) {
      const box = root.getBoundingClientRect();
      const height = panel.getBoundingClientRect().height;
      above = roomBelow(box, root) < height + 8 && box.top > roomBelow(box, root);
      end = panel.getBoundingClientRect().right > window.innerWidth - 8;
    }
    if (focusIn) focusActive();
  }

  function hide(refocus: boolean) {
    open = false;
    inside = false;
    if (refocus) input?.focus();
  }

  function focusActive() {
    void tick().then(() => (document.getElementById(dayId(focusDay)) as HTMLElement | null)?.focus({ preventScroll: true }));
  }

  /** The chosen day goes into the field and fires the events typing would fire, then the panel closes. */
  function choose(iso: string) {
    if (isDisabled(iso, min, max) || !input) return;
    if (input.value !== iso) {
      input.value = iso;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
    }
    hide(true);
  }

  function shiftMonth(by: number) {
    focusDay = clampDay(addMonths(focusDay, by), min, max);
    // The month moves, the focus stays on the button pressed.
  }

  // The click of the field is what opens the browser's calendar (in the three engines): cancelled, so only ours opens.
  function onfieldclick(event: MouseEvent) {
    if (!custom) return;
    event.preventDefault();
    if (!open) void show(false);
  }

  function oninputkeydown(event: KeyboardEvent) {
    if (!custom) return;
    if ((event.altKey && event.key === "ArrowDown") || event.key === "F4") {
      event.preventDefault();
      void show(true);
    } else if (event.key === "Escape" && open) {
      // A second Escape closes the dialog.
      event.preventDefault();
      event.stopPropagation();
      hide(true);
    }
  }

  function onpanelkeydown(event: KeyboardEvent) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      return hide(true);
    }
    if (event.key === "Tab") {
      const items = [...(panel?.querySelectorAll<HTMLElement>("button:not(:disabled)") ?? [])].filter((b) => b.tabIndex >= 0);
      const at = items.indexOf(document.activeElement as HTMLElement);
      if (items.length === 0 || at < 0) return;
      event.preventDefault();
      items[(at + (event.shiftKey ? -1 : 1) + items.length) % items.length]!.focus();
      return;
    }
    if ((event.target as HTMLElement).getAttribute("role") !== "gridcell") return;
    const next = moveDay(focusDay, event.key, event.shiftKey, min, max);
    if (!next) return;
    event.preventDefault();
    focusDay = next;
    focusActive();
  }

  // A press outside the field and its panel closes the panel; leaving the field with Tab does too.
  function onwindowpointerdown(event: PointerEvent) {
    if (open && root && !root.contains(event.target as Node)) hide(false);
  }
  function onfocusout(event: FocusEvent) {
    const to = event.relatedTarget as Node | null;
    if (open && to && root && !root.contains(to)) hide(false);
  }

  // Typing in the field while the panel is open: the panel follows the date.
  $effect(() => {
    if (open && !inside && isValidDay(value)) focusDay = clampDay(value, min, max);
  });
</script>

<svelte:window onpointerdown={onwindowpointerdown} />

<span class="date-box {extra}" bind:this={root} data-custom={custom ? "" : undefined} data-open={open ? "" : undefined} data-above={above ? "" : undefined} data-end={end ? "" : undefined} {onfocusout}>
  <input {...rest} bind:this={input} type="date" class="input date-input" use:datePicker bind:value onclick={onfieldclick} onkeydown={oninputkeydown} />
  {#if custom}
    <button type="button" class="date-open" aria-label={m.datepicker_open()} aria-haspopup="dialog" aria-expanded={open}
      disabled={rest.disabled || rest.readonly || undefined} onclick={() => (open ? hide(true) : void show(true))}>
      <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
        <rect x="2" y="3.5" width="12" height="10.5" fill="none" stroke="currentColor" stroke-width="1.5" />
        <path d="M2 7h12M5.5 1.75v3M10.5 1.75v3" fill="none" stroke="currentColor" stroke-width="1.5" />
      </svg>
    </button>
  {:else}
    <svg class="date-icon" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
      <rect x="2" y="3.5" width="12" height="10.5" fill="none" stroke="currentColor" stroke-width="1.5" />
      <path d="M2 7h12M5.5 1.75v3M10.5 1.75v3" fill="none" stroke="currentColor" stroke-width="1.5" />
    </svg>
  {/if}

  {#if custom && open}
    <!-- A press on the panel keeps the focus where it is (the field while typing) instead of moving it to the button pressed. -->
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <div class="dp-panel" bind:this={panel} role="dialog" tabindex="-1" aria-label={m.datepicker_label()} onkeydown={onpanelkeydown} onmousedown={(e) => { if (!inside) e.preventDefault(); }}>
      <div class="dp-head">
        <button type="button" class="dp-nav" aria-label={m.datepicker_prev()} disabled={prevDisabled} onclick={() => shiftMonth(-1)}>
          <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true" focusable="false"><path d="M7.75 2 3.75 6l4 4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="square" /></svg>
        </button>
        <div id="{rest.id ?? 'date'}-title" class="dp-title" aria-live="polite">{monthTitle(viewStart, locale)}</div>
        <button type="button" class="dp-nav" aria-label={m.datepicker_next()} disabled={nextDisabled} onclick={() => shiftMonth(1)}>
          <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true" focusable="false"><path d="M4.25 2l4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="square" /></svg>
        </button>
      </div>
      <div class="dp-grid" role="grid" aria-labelledby="{rest.id ?? 'date'}-title">
        <div class="dp-row" role="row">
          {#each names as name (name.long)}
            <div class="dp-weekday" role="columnheader" aria-label={name.long}><span aria-hidden="true">{name.short}</span></div>
          {/each}
        </div>
        {#each grid as week (week[0]!.iso)}
          <div class="dp-row" role="row">
            {#each week as day (day.iso)}
              {@const off = isDisabled(day.iso, min, max)}
              <button type="button" role="gridcell" id={dayId(day.iso)} class="dp-day" tabindex={day.iso === focusDay ? 0 : -1}
                aria-label={dayName(day.iso, locale)} aria-selected={day.iso === value} aria-current={day.iso === today ? "date" : undefined}
                aria-disabled={off ? "true" : undefined} data-day={day.iso} data-outside={day.inMonth ? undefined : ""}
                data-today={day.iso === today ? "" : undefined} data-selected={day.iso === value ? "" : undefined}
                onclick={() => choose(day.iso)}>{day.day}</button>
            {/each}
          </div>
        {/each}
      </div>
      <div class="dp-foot">
        <button type="button" class="dp-today" disabled={isDisabled(today, min, max)} onclick={() => choose(today)}>{m.datepicker_today()}</button>
      </div>
    </div>
  {/if}
</span>
