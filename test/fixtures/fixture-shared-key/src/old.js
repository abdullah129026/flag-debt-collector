import { initialize } from 'launchdarkly-js-client-sdk';

const client = initialize('client-side-id', { key: 'user-1' });

export async function old() {
  const v = await client.variation('shared-key', false);
  if (v) return 1;
  return 0;
}
