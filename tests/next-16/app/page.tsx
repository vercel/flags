import { Suspense } from 'react';
import { checkoutLayout } from '../code.flags';
import {
  cookieFlag,
  exampleFlag,
  hostFlag,
  visitorFlag,
} from '../example.flags';
import { sectionVisitor } from '../marketing.flags';

async function Home() {
  const example = await exampleFlag();
  const host = await hostFlag();
  const cookie = await cookieFlag();
  const visitor = await visitorFlag({ input: { section: 'home' } });
  const section = await sectionVisitor({ input: { section: 'marketing' } });
  const layout = await checkoutLayout();
  return (
    <div>
      <h1>Example App Router Flag Value: {example ? 'true' : 'false'}</h1>
      <p>Host: {host}</p>
      <p>Cookie: {cookie}</p>
      <p>Visitor: {visitor}</p>
      <p>Section: {section}</p>
      <p>Checkout layout: {layout}</p>
    </div>
  );
}

export default function Page() {
  return (
    <Suspense>
      <Home />
    </Suspense>
  );
}
