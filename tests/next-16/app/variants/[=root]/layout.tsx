import { notFound } from 'next/navigation';
import { precomputed } from '@/variants';

export const generateStaticParams = precomputed.root.generateStaticParams;

export default async function Layout({
  children,
  params,
}: LayoutProps<'/variants/[=root]'>) {
  const { banner, theme } = precomputed.root.read(await params, notFound);
  return (
    <>
      <header data-theme={theme}>{banner ? 'Banner on' : 'Banner off'}</header>
      {children}
    </>
  );
}
