import { test } from '@playwright/test';
import { AN, BINH, CHI, devSignIn, onlyOnDev } from './bug-dev-support';

onlyOnDev();

/** Read-only: what do the three seed accounts look like on dev right now? Counts and kinds only. */
test('dev probe: seed accounts, friendships, conversations', async ({ browser }) => {
  const an = await devSignIn(browser, AN);
  const binh = await devSignIn(browser, BINH);
  const chi = await devSignIn(browser, CHI);
  for (const d of [an, binh, chi]) {
    const contacts = (await d.api.get('/contacts')) as { contactId: string }[];
    const convs = (await d.api.get('/conversations')) as { id: string; kind: string; name?: string }[];
    const inc = (await d.api.get('/friend-requests?direction=incoming')) as unknown[];
    const out = (await d.api.get('/friend-requests?direction=outgoing')) as unknown[];
    const ids = { an: an.id, binh: binh.id, chi: chi.id } as Record<string, string>;
    const friends = Object.entries(ids)
      .filter(([, id]) => contacts.some((c) => c.contactId === id))
      .map(([n]) => n);
    console.log(
      `${d.who}: friends-with=[${friends}] contacts=${contacts.length} convs=${convs.length} (direct ${convs.filter((c) => c.kind === 'direct').length}) incoming=${inc.length} outgoing=${out.length}`,
    );
  }
});
