'use client';
// A client component imports a flags file: in the browser, each flag is a
// stub with only its key, without the source module and the SDK
import { sectionVisitor } from '../../marketing.flags';

export function Key() {
  return <p>Key: {sectionVisitor.key}</p>;
}
