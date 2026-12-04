import { getManifest } from '@flags-sdk/next/manifest';

// A page which shows the manifest of the flags, e.g. for debugging
export default async function Page() {
  const manifest = await getManifest();
  return (
    <ul>
      {Object.entries(manifest.definitions).map(([key, definition]) => (
        <li key={key}>
          Flag {key}: {definition.type ?? 'unknown'}
          {definition.source ? ` from ${definition.source}` : ''}
        </li>
      ))}
    </ul>
  );
}
