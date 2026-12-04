import { Suspense } from 'react';
import {
  cookieFlag,
  exampleFlag,
  hostFlag,
  visitorFlag,
} from '../example.flags';

async function Home() {
  const example = await exampleFlag();
  const host = await hostFlag();
  const cookie = await cookieFlag();
  const visitor = await visitorFlag({ input: { section: 'home' } });
  return (
    <div>
      <h1>Example App Router Flag Value: {example ? 'true' : 'false'}</h1>
      <p>Host: {host}</p>
      <p>Cookie: {cookie}</p>
      <p>Visitor: {visitor}</p>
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
