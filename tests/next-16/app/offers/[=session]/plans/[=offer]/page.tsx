import { precomputed, staticParams } from '@flags-sdk/precompute';

export const generateStaticParams = staticParams('offer');

export default async function Page({
  params,
}: PageProps<'/offers/[=session]/plans/[=offer]'>) {
  const { authenticated, offer } = await precomputed(params);
  return <h1>{[authenticated ? 'member' : 'visitor', offer].join(' ')}</h1>;
}
