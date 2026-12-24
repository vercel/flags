import { notFound } from 'next/navigation';
import { precomputed } from '@/variants';

export const generateStaticParams = precomputed.pricing.generateStaticParams;

export default async function Page({
  params,
}: PageProps<'/variants/[=root]/pricing/[=pricing]'>) {
  const { banner, monthly, yearly } = precomputed.read(await params, notFound);
  return <p>{[banner, monthly, yearly].join(',')}</p>;
}
