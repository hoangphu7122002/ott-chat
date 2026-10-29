import { db } from '@ott/platform/postgres';
import { createDirectoryWriter } from '@chat/adapters/outbound/store/directory-writer.js';
import { createHandler } from './main.js';

export const handler = createHandler({
  directory: createDirectoryWriter(db),
});
