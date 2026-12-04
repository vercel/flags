import {
  cookieFlag,
  hostFlag,
  showDashboard,
  visitorFlag,
} from '$lib/example.flags';
import { sectionVisitor } from '$lib/marketing.flags';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async () => {
  const dashboard = await showDashboard();
  const host = await hostFlag();
  const cookie = await cookieFlag();
  const visitor = await visitorFlag({ input: { section: 'home' } });
  const section = await sectionVisitor({ input: { section: 'marketing' } });

  return {
    post: {
      title: dashboard ? 'New Dashboard' : `Old Dashboard`,
      content: `Content for page goes here`,
    },
    dashboard,
    host,
    cookie,
    visitor,
    section,
  };
};
