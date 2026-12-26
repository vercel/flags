import { staticParams } from '@flags-sdk/precompute';

export const generateStaticParams = staticParams('session');

export default function Layout({
  children,
}: LayoutProps<'/offers/[=session]'>) {
  return children;
}
