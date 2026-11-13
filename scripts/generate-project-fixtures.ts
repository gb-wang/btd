/** Writes the seeded attribution cases the Swift port checks (synthetic data only). */
import { resolve } from 'node:path';
import { randomCases } from '../shared/lib/projectsFixture';

const target = resolve(import.meta.dir, '../app/BtdKit/Tests/BtdKitTests/Fixtures/projects-random.json');
await Bun.write(target, JSON.stringify({ cases: randomCases() }) + '\n');
console.log('Wrote', target);
