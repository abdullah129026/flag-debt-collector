import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseFileContent } from '../lib/scan/parse.js';
import { applyDeletions, countRemovedLines } from '../lib/scan/loc.js';

const fixtureDir = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'fixture-a');
const code = readFileSync(join(fixtureDir, 'src/checkout.js'), 'utf8');

function sitesFor(key) {
  return parseFileContent(code, 'src/checkout.js', null).sites.filter((s) => s.key === key);
}

test('if guard unwraps the winning branch', () => {
  const { newContent, changed } = applyDeletions(code, sitesFor('new_checkout_enabled'), true);
  assert.equal(changed, true);
  assert.equal(newContent.includes('if (flags.new_checkout_enabled)'), false);
  assert.equal(newContent.includes('return <NewCheckout />;'), true);
});

test('ternary replaces with the winning arm', () => {
  const { newContent } = applyDeletions(code, sitesFor('beta_search').filter((s) => s.shape === 'ternary'), true);
  assert.equal(newContent.includes("const label = 'new search';"), true);
  assert.equal(newContent.includes('old search'), false);
});

test('early-return guard deletes when the flag is always true', () => {
  const { newContent } = applyDeletions(code, sitesFor('maintenance_mode'), true);
  assert.equal(newContent.includes('if (!flags.maintenance_mode) return;'), false);
  assert.equal(newContent.includes('return renderMaintenance();'), true);
});

test('early-return guard keeps the code when the flag is always false', () => {
  const { newContent, changed } = applyDeletions(code, sitesFor('maintenance_mode'), false);
  assert.equal(changed, false);
  assert.equal(newContent, code);
});

test('combined guard produces no deletion', () => {
  const { newContent, changed, skipped } = applyDeletions(code, sitesFor('beta_search').filter((s) => s.shape === 'combined'), true);
  assert.equal(changed, false);
  assert.equal(skipped, 1);
  assert.equal(newContent, code);
});

test('logical guard deletes the guarded expression when always false', () => {
  const { newContent } = applyDeletions(code, sitesFor('promo_banner'), false);
  assert.equal(newContent.includes('flags.promo_banner && <Promo />'), false);
});

test('countRemovedLines counts diff removals, not the header', () => {
  const diff = '--- a/x.js\n+++ b/x.js\n@@ -1,3 +1,2 @@\n context\n-removed\n+added\n';
  assert.equal(countRemovedLines(diff), 1);
});

test('guard polarity: negated logical, === false, and !! keep the live branch', () => {
  const src = (body) => `
import { useFlags } from 'launchdarkly-react-client-sdk';
function A() {
  const flags = useFlags();
  ${body}
}
`;
  const run = (body, winning) => {
    const content = src(body);
    const sites = parseFileContent(content, 'src/a.js', null).sites.filter((s) => s.key === 'new_ui');
    return applyDeletions(content, sites, winning).newContent;
  };

  // !flag && renderOld() runs only while the flag is off.
  let out = run('!flags.new_ui && renderOld();', true);
  assert.equal(out.includes('renderOld'), false);
  out = run('!flags.new_ui && renderOld();', false);
  assert.equal(out.includes('renderOld();'), true);
  assert.equal(out.includes('!flags.new_ui'), false);

  // flag === false takes the first branch while the flag is off.
  const cmp = 'if (flags.new_ui === false) { renderOld(); } else { renderNew(); }';
  out = run(cmp, true);
  assert.equal(out.includes('renderNew();'), true);
  assert.equal(out.includes('renderOld'), false);
  out = run(cmp, false);
  assert.equal(out.includes('renderOld();'), true);
  assert.equal(out.includes('renderNew'), false);

  // !!flag is a truthy test.
  const dbl = 'if (!!flags.new_ui) { renderNew(); } else { renderOld(); }';
  out = run(dbl, true);
  assert.equal(out.includes('renderNew();'), true);
  assert.equal(out.includes('renderOld'), false);
});

test('else-if chain and non-block branch survive the deletion splice', () => {
  const src = (body) => `
import { useFlags } from 'launchdarkly-react-client-sdk';
function A() {
  const flags = useFlags();
  ${body}
}
`;
  const run = (body, winning) => {
    const content = src(body);
    const sites = parseFileContent(content, 'src/a.js', null).sites.filter((s) => s.key === 'new_ui');
    assert.ok(sites.length > 0, 'site detected');
    return applyDeletions(content, sites, winning).newContent;
  };

  // Winning false: the else-if chain is the live code and stays whole.
  let out = run(
    'if (flags.new_ui) { renderNew(); } else if (other) { renderMid(); } else { renderOld(); }',
    false
  );
  assert.equal(out.includes('if (other) { renderMid(); } else { renderOld(); }'), true);
  assert.equal(out.includes('renderNew'), false);

  // Winning true with a single-statement branch holding an object literal:
  // the statement is kept verbatim, not unwrapped to the object's innards.
  out = run('if (flags.new_ui) render({ a: 1 }); else renderOld();', true);
  assert.equal(out.includes('render({ a: 1 });'), true);
  assert.equal(out.includes('renderOld'), false);
});
