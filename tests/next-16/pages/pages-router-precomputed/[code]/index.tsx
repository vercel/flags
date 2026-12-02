import type {
  GetStaticPaths,
  GetStaticProps,
  InferGetStaticPropsType,
} from 'next';
import { cookieFlag, exampleFlag, hostFlag } from '../../../example.flags';
import { precomputedFlags } from '../../../precomputed-flags';

export const getStaticPaths = (async () => {
  return {
    paths: [],
    fallback: 'blocking',
  };
}) satisfies GetStaticPaths;

export const getStaticProps = (async (context) => {
  if (typeof context.params?.code !== 'string') return { notFound: true };

  const example = await exampleFlag(context.params.code, precomputedFlags);
  const host = await hostFlag(context.params.code, precomputedFlags);
  const cookie = await cookieFlag(context.params.code, precomputedFlags);

  return { props: { example, host, cookie } };
}) satisfies GetStaticProps<{ example: boolean; host: string; cookie: string }>;

export default function Page({
  example,
  cookie,
  host,
}: InferGetStaticPropsType<typeof getStaticProps>) {
  return (
    <div>
      <p>Pages Router Precomputed Example: {example ? 'true' : 'false'}</p>
      <p>Pages Router Precomputed Cookie: {cookie}</p>
      <p>Pages Router Precomputed Host: {host}</p>
    </div>
  );
}
