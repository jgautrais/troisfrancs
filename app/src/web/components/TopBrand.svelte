<script lang="ts">
  import { m } from "../paraglide/messages";
  import Logo from "./Logo.svelte";
</script>

<!-- The header where there is no side menu (DESIGN.md, "Bottom bar and sheets"): it scrolls away with the page. -->
<header class="top-brand">
  <a href="/" aria-label={m.app_name()}><Logo /><span>troisfrancs</span></a>
</header>

<style>
  .top-brand { padding: env(safe-area-inset-top, 0px) var(--space-3) 0; background: var(--bg-paper); border-bottom: 1px solid var(--line-strong); }
  a { display: inline-flex; min-height: 3rem; align-items: center; gap: var(--space-2); color: var(--ink); font-family: var(--font-display); font-size: var(--text-base); font-weight: var(--weight-semibold); letter-spacing: var(--tracking-display); text-decoration: none; }
  a :global(svg) { width: 22px; height: 22px; }
  @media (min-width: 761px) { .top-brand { padding-inline: var(--space-5); } }
</style>
