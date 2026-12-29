/** Makes apps/api/.env from the example. An env file that exists is left alone. */
import { createEnvFile } from '../src/setup/create';

console.log(
  (await createEnvFile('.env.example', '.env'))
    ? 'Made apps/api/.env\n\nNext: open it, fill in the three JIRA_ lines and save. Then run `pnpm dev` and open http://localhost:5180'
    : 'apps/api/.env is already there, so nothing was changed.',
);
