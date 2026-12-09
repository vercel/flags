<script lang="ts">
/** biome-ignore-all lint/correctness/noUnusedVariables: used in html */
import type { PageProps } from './$types';

const { data }: PageProps = $props();
</script>

<ul>
  {#each data.flags as flag (flag.key)}
    <li>Flag {flag.key}: {flag.type}{flag.source ? ` from ${flag.source}` : ''}</li>
  {/each}
</ul>
