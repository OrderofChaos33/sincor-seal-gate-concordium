/**
 * Smoke test (the proof): transfer 1 CCD from the agent account to the
 * counterparty account on Concordium TESTNET, wait for finalization, and
 * print the tx hash plus both balances before/after.
 */
import { getBalanceMicroCcd, loadSecrets, transferCCD, waitForFinalized } from './chain.js';
import { ccdToMicroCcd, microCcdToCcdString } from './helpers.js';

async function main(): Promise<void> {
    const secrets = loadSecrets();
    const agent = secrets.accounts.agent.address;
    const counterparty = secrets.accounts.counterparty.address;
    const amount = ccdToMicroCcd('1');

    console.log('== Smoke test: 1 CCD agent -> counterparty (Concordium TESTNET) ==');
    console.log(`agent:        ${agent}`);
    console.log(`counterparty: ${counterparty}`);

    const agentBefore = await getBalanceMicroCcd(agent);
    const counterpartyBefore = await getBalanceMicroCcd(counterparty);
    console.log(`BEFORE agent balance:        ${microCcdToCcdString(agentBefore)} CCD`);
    console.log(`BEFORE counterparty balance: ${microCcdToCcdString(counterpartyBefore)} CCD`);

    const txHash = await transferCCD({ from: 'agent', to: counterparty, amountMicroCCD: amount }, secrets);
    console.log(`transfer submitted, tx hash: ${txHash}`);
    console.log(`CCDScan testnet: https://testnet.ccdscan.io/transaction/${txHash}`);

    const summary = await waitForFinalized(txHash);
    console.log(`finalized in block: ${summary.blockHash}`);

    const agentAfter = await getBalanceMicroCcd(agent);
    const counterpartyAfter = await getBalanceMicroCcd(counterparty);
    console.log(`AFTER agent balance:        ${microCcdToCcdString(agentAfter)} CCD`);
    console.log(`AFTER counterparty balance: ${microCcdToCcdString(counterpartyAfter)} CCD`);
    console.log(`counterparty delta: ${microCcdToCcdString(counterpartyAfter - counterpartyBefore)} CCD (expected 1)`);
    console.log(`SMOKE_TX_HASH=${txHash}`);

    if (counterpartyAfter - counterpartyBefore !== amount) {
        throw new Error('Counterparty did not receive exactly 1 CCD');
    }
    console.log('SMOKE TEST PASSED');
}

main().catch((err) => {
    console.error('SMOKE TEST FAILED:', err instanceof Error ? err.message : err);
    process.exit(1);
});
