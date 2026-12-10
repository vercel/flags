'use client';
// A client component imports a flags file: in the browser, each flag is a
// stub with its data, without the source module and the SDK
import { sectionVisitor } from '../../marketing.flags';

export function Key() {
  return (
    <div>
      <p>Key: {sectionVisitor.key}</p>
      <p>Default value: {String(sectionVisitor.defaultValue)}</p>
    </div>
  );
}
