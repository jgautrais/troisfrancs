<script lang="ts">
  import { m } from "../paraglide/messages";
  import type { InstalledVersion, Release } from "../lib/api";
  import { versionLabel } from "../lib/version-label";

  interface Props {
    /** Undefined while loading, null when it could not be read. */
    installed: InstalledVersion | null | undefined;
    /** A newer release, for a signed-in user only. */
    newer: Release | null;
    /** The two ends of the line, for a panel; else one run of text with a separator (footer). */
    spread?: boolean;
  }

  let { installed, newer, spread = false }: Props = $props();

  // The padding makes a link 44px high for a finger, the negative margin leaves the line as thin as its text.
  const link = "-my-3.5 inline-block py-3.5 underline underline-offset-2";
</script>

<p class="flex min-h-4 flex-wrap items-center gap-x-2 gap-y-6 font-mono text-ink-muted {spread ? 'justify-between text-sm' : 'text-xs'}">
  {#if installed}
    {#if installed.releaseUrl}
      <a href={installed.releaseUrl} target="_blank" rel="noopener noreferrer" class="{link} text-ink-muted">{versionLabel(installed.version)}</a>
    {:else}
      <span>{versionLabel(installed.version)}</span>
    {/if}
  {:else if installed === null}
    <span>{m.footer_version_unknown()}</span>
  {/if}
  {#if newer}
    <span class="inline-flex items-center gap-2 whitespace-nowrap">
      {#if !spread}<span aria-hidden="true">·</span>{/if}
      <span class="dot bg-ink" aria-hidden="true"></span>
      <a href={newer.url} target="_blank" rel="noopener noreferrer" class="{link} text-ink">{m.version_available({ version: versionLabel(newer.version) })}</a>
    </span>
  {/if}
</p>
