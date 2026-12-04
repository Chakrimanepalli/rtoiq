// Operator tool: print the claim hashes for an identity so a mistaken/squatted trial claim can be released.
//   TRIAL_CLAIM_HMAC_KEY=... node --experimental-strip-types scripts/dev/hashTrialClaim.mts gstin 27AAPFU0939F1ZV
// Kinds: tenant | owner | gstin | store. Prints every variant (current, previous, legacy) so each can be
// looked up in public.trial_claims. See docs/TRIAL_LIFECYCLE.md, "Releasing a claim".
const [kind, ...rest] = process.argv.slice(2);
const value = rest.join(' ');
if (!['tenant', 'owner', 'gstin', 'store'].includes(kind || '') || !value) {
  console.error('usage: hashTrialClaim.mts <tenant|owner|gstin|store> <value>');
  process.exit(2);
}
const { trialClaimVariants } = await import(new URL('../../server/trial.ts', import.meta.url).href);
for (const v of trialClaimVariants(kind as 'tenant' | 'owner' | 'gstin' | 'store', value)) console.log(v);
