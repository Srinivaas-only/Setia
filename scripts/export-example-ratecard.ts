/** Write the demo AV rate card as an EXAMPLE CSV folder owners can copy. */
import { mkdirSync, writeFileSync } from 'node:fs';
import { catalogueToCsvs } from '../lib/ai/ratecard-import';
import { demoAVCatalogue, demoAVRules, demoAVInventory } from '../lib/engine/__tests__/fixtures/demo-av';

const dir = 'templates/ratecard/example-av';
mkdirSync(dir, { recursive: true });
for (const [name, text] of Object.entries(catalogueToCsvs(demoAVCatalogue, demoAVRules, demoAVInventory))) {
  writeFileSync(`${dir}/${name}.csv`, text.endsWith('\n') ? text : `${text}\n`);
}
