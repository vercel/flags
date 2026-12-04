<script lang="ts">
/** biome-ignore-all lint/correctness/noUnusedVariables: used in html */
import type { PageProps } from './$types';

const { data }: PageProps = $props();
</script>

<h1>{data.post.title}</h1>
<div>{@html data.post.content}</div>
<br />
<br />
<div>Dashboard Flag Value: {@html data.dashboard}</div>
<div>Host: {@html data.host}</div>
<div>Cookie: {@html data.cookie}</div>
<div>Visitor: {data.visitor}</div>
<div>Section: {data.section}</div>
