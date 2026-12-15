<script lang="ts">
  import { m } from "../paraglide/messages";
  import { currentLocale } from "../lib/current-locale.svelte";
  import { currencyOptions, filterCurrencies } from "../lib/currencies";
  import { nextIndex } from "../lib/workspace-menu";

  /** Search field plus a listbox (ARIA combobox, list always shown): arrows move, Enter chooses. */
  let { id, label, value, onchoose, only }: { id: string; label: string; value: string; onchoose: (code: string) => void; /** Offer these codes only (the currencies of the accounts, for a Budget). */ only?: readonly string[] } = $props();

  let query = $state("");
  let active = $state(0);
  const all = $derived(currencyOptions(currentLocale.value).filter((o) => only === undefined || only.includes(o.code)));
  const shown = $derived(filterCurrencies(all, query));
  const optionId = (code: string) => `${id}-opt-${code}`;
  const activeId = $derived(shown[active] ? optionId(shown[active].code) : undefined);

  function onkeydown(e: KeyboardEvent) {
    if (["ArrowDown", "ArrowUp"].includes(e.key) || (e.key === "Home" && e.ctrlKey) || (e.key === "End" && e.ctrlKey)) {
      e.preventDefault();
      active = nextIndex(active, e.key, shown.length);
      document.getElementById(optionId(shown[active]?.code))?.scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter") {
      // Enter never submits the surrounding form from the search field.
      e.preventDefault();
      if (shown[active]) onchoose(shown[active].code);
    }
  }
</script>

<div class="flex flex-col gap-2">
  <label class="label" for="{id}-search">{label}</label>
  <input
    id="{id}-search"
    class="input"
    type="search"
    role="combobox"
    autocomplete="off"
    autocapitalize="off"
    spellcheck="false"
    aria-expanded="true"
    aria-controls="{id}-list"
    aria-autocomplete="list"
    aria-activedescendant={activeId}
    placeholder={m.currency_search_placeholder()}
    bind:value={query}
    oninput={() => (active = 0)}
    {onkeydown}
  />
  <p class="sr-only" role="status" aria-live="polite">{shown.length === 0 ? m.currency_none_found() : m.currency_results({ count: shown.length })}</p>
  {#if shown.length === 0}
    <p class="m-0 text-sm text-ink-muted">{m.currency_none_found()}</p>
  {:else}
    <ul id="{id}-list" role="listbox" aria-label={label} class="currency-list m-0 list-none p-0">
      {#each shown as option, i (option.code)}
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <li
          id={optionId(option.code)}
          role="option"
          aria-selected={option.code === value}
          class="currency-option"
          class:is-active={i === active}
          onclick={() => onchoose(option.code)}
        >
          <span class="currency-code">{option.code}</span>
          <span>{option.name}</span>
        </li>
      {/each}
    </ul>
  {/if}
</div>
