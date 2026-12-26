import { precomputed, staticParams } from '@flags-sdk/next-precompute';

export const generateStaticParams = staticParams('root');

export default async function Layout({
  params,
  children,
}: LayoutProps<'/variants/[=root]'>) {
  const { theme } = await precomputed(params);
  return <section data-theme={theme}>{children}</section>;
}
