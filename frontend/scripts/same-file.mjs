// Fail when two files differ: used to check that src/api/schema.ts matches
// what openapi-typescript generates from backend/openapi.json.
import { readFileSync, rmSync } from 'node:fs';

const [committed, fresh] = process.argv.slice(2);
const same = readFileSync(committed, 'utf8') === readFileSync(fresh, 'utf8');
rmSync(fresh);
if (!same) {
  console.error(`${committed} is stale: run npm run gen:api`);
  process.exit(1);
}
