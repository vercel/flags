import { precomputed, staticParams } from '@flags-sdk/next-precompute';

export const generateStaticParams = staticParams('pricing', {
  filter: ({ market }) => market === 'US',
});

export default async function Page({
  params,
}: PageProps<'/variants/[=root]/pricing/[=pricing]'>) {
  const { theme, market, discount } = await precomputed(params);
  const offer: 'sale' | 'standard' = discount ? 'sale' : 'standard';
  return <h1>{[theme, market, offer].join(' ')}</h1>;
}
