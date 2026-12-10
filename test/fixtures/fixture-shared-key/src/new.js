import * as configcat from 'configcat-js';

const client = configcat.getClient('configcat-sdk-1/abc');

export async function fresh() {
  const v = await client.getValue('shared-key', false);
  if (v) return 1;
  return 0;
}
