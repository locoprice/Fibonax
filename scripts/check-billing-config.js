#!/usr/bin/env node
// What Stripe charges and what the server counts must be what the pricing page
// promises. This gate fails CI when either drifts from PRICING in
// scripts/templates/pricing.html:
//
// 1. PLANS and FOUNDING_DEADLINE in services/supabase/functions/_shared/billing.ts
//    (the packs' euros, founding euros and FiboTokens, Pro's monthly euros,
//    the Founding Members deadline).
// 2. The numbers app.fibotoken_settings holds: the seed in
//    services/supabase/migrations/20261118120000_fibotokens.sql (free uses a day,
//    FiboTokens a use), then every later migration that updates that row.
//
// Run from the repository root: node scripts/check-billing-config.js

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

const PRICING_FILE = 'scripts/templates/pricing.html';
const BILLING_FILE = 'services/supabase/functions/_shared/billing.ts';
const MIGRATIONS_DIR = 'services/supabase/migrations';
const MIGRATION_FILE = `${MIGRATIONS_DIR}/20261118120000_fibotokens.sql`;

const problems = [];

const pricingMatch = read(PRICING_FILE).match(/var PRICING = (\{[\s\S]*?\n\});/);
if (!pricingMatch) {
  console.error(`X ${PRICING_FILE}: PRICING object not found`);
  process.exit(1);
}
const pricing = new Function(`return ${pricingMatch[1]}`)();

const billing = read(BILLING_FILE);
const plansMatch = billing.match(/export const PLANS = (\{[\s\S]*?\n\}) as const;/);
const deadlineMatch = billing.match(/export const FOUNDING_DEADLINE = '([^']+)';/);
if (!plansMatch || !deadlineMatch) {
  console.error(`X ${BILLING_FILE}: PLANS or FOUNDING_DEADLINE not found`);
  process.exit(1);
}
const plans = new Function(`return ${plansMatch[1]}`)();

const expectPlan = (plan, key, actual, expected) => {
  if (actual !== expected) problems.push(`${BILLING_FILE}: PLANS.${plan}.${key} is ${actual}, PRICING says ${expected}`);
};
expectPlan('pack25', 'euros', plans.pack25.euros, pricing.topUpEuros);
expectPlan('pack25', 'tokens', plans.pack25.tokens, pricing.fiboTokensPerTopUp);
expectPlan('pack25', 'foundingEuros', plans.pack25.foundingEuros, pricing.foundingTopUpEuros);
expectPlan('pack50', 'euros', plans.pack50.euros, pricing.pack50Euros);
expectPlan('pack50', 'tokens', plans.pack50.tokens, pricing.pack50Tokens);
expectPlan('pack50', 'foundingEuros', plans.pack50.foundingEuros, pricing.foundingPack50Euros);
expectPlan('pack100', 'euros', plans.pack100.euros, pricing.pack100Euros);
expectPlan('pack100', 'tokens', plans.pack100.tokens, pricing.pack100Tokens);
expectPlan('pack100', 'foundingEuros', plans.pack100.foundingEuros, pricing.foundingPack100Euros);
expectPlan('pro', 'euros', plans.pro.euros, pricing.monthlyEuros);
if (Date.parse(deadlineMatch[1]) !== Date.parse(pricing.deadline)) {
  problems.push(`${BILLING_FILE}: FOUNDING_DEADLINE is ${deadlineMatch[1]}, PRICING.deadline is ${pricing.deadline}`);
}

const seed = read(MIGRATION_FILE).match(
  /insert into app\.fibotoken_settings[\s\S]*?values \('([^']+)', (\d+), (\d+), (\d+), (\d+), (\d+), (\d+)\)/,
);
if (!seed) {
  problems.push(`${MIGRATION_FILE}: app.fibotoken_settings seed not found`);
} else {
  const [, countingFrom, ...numbers] = seed;
  const seeded = path.basename(MIGRATION_FILE);
  const held = {};
  fs.readdirSync(path.join(ROOT, MIGRATIONS_DIR)).filter((name) => name.endsWith('.sql') && name > seeded).sort().forEach((name) => {
    const sql = read(`${MIGRATIONS_DIR}/${name}`).replace(/--.*$/gm, '');
    for (const update of sql.matchAll(/update app\.fibotoken_settings\s+set([\s\S]*?);/g)) {
      for (const [, column, value] of update[1].matchAll(/(\w+)\s*=\s*(\d+)/g)) held[column] = { value, file: `${MIGRATIONS_DIR}/${name}` };
    }
  });
  const expected = [
    ['free_snippets_per_day', pricing.freeSnippetsPerDay],
    ['free_prompts_per_day', pricing.freePromptsPerDay],
    ['free_brains_per_day', pricing.freeBrainsPerDay],
    ['tokens_per_snippet', pricing.fiboTokensPerSnippet],
    ['tokens_per_prompt', pricing.fiboTokensPerPrompt],
    ['tokens_per_brain', pricing.fiboTokensPerBrain],
  ];
  expected.forEach(([name, value], i) => {
    const now = held[name] || { value: numbers[i], file: MIGRATION_FILE };
    if (Number(now.value) !== value) problems.push(`${now.file}: ${name} is ${now.value}, PRICING says ${value}`);
  });
  // Counting starts the day the packs go on sale, which is not the day the
  // Founding Members offer closes.
  const packsFrom = JSON.parse(read('app/src/config/fiboTokenRate.json')).packsFrom;
  if (Date.parse(countingFrom) !== Date.parse(`${packsFrom}T00:00:00+01:00`)) {
    problems.push(`${MIGRATION_FILE}: counting_from is ${countingFrom}, the packs go on sale ${packsFrom}`);
  }
}

if (problems.length > 0) {
  problems.forEach((p) => console.error(`X ${p}`));
  process.exit(1);
}
console.log('OK billing plans and server counting match PRICING');
