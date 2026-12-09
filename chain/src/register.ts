/**
 * register.ts — generic Concordium TESTNET contract-update sender.
 *
 * Added by Builder C for the CIS-8004 Agent Registry registration:
 * builds an UpdateContract account transaction from a raw parameter hex
 * (as produced by the hosted Agent Registry MCP `build_register` tool),
 * signs it with the sender account key from ../secrets.local.json and
 * submits it. TESTNET ONLY.
 *
 * Library use:
 *   sendContractUpdate({ from, contractIndex, contractSubindex,
 *                        receiveName, parameterHex, maxEnergy? }) -> txHash
 *
 * CLI use:
 *   npx tsx src/register.ts --receive CIS-8004.register --param-hex <hex> \
 *       --index 12802 --subindex 0 --from agent [--energy 50000]
 *   Prints the tx hash, waits for finalization, prints the finalized
 *   summary (events included) as JSON.
 */
import {
    AccountAddress,
    AccountTransactionType,
    CcdAmount,
    ContractAddress,
    Energy,
    Parameter,
    ReceiveName,
    TransactionExpiry,
    TransactionHash,
    buildBasicAccountSigner,
    signTransaction,
    type AccountTransaction,
    type UpdateContractInput,
} from '@concordium/web-sdk';
import { getClient, loadSecrets, waitForFinalized, type Secrets } from './chain.js';

export interface ContractUpdateParams {
    /** 'agent' | 'counterparty' | base58 address present in secrets. */
    from: string;
    contractIndex: number | bigint;
    contractSubindex?: number | bigint;
    /** Full receive name, e.g. "CIS-8004.register". */
    receiveName: string;
    /** Raw parameter bytes as hex (no length prefix; the SDK adds it). */
    parameterHex: string;
    amountMicroCCD?: bigint;
    maxEnergy?: bigint;
}

function resolveSigner(secrets: Secrets, from: string): { address: string; signingKey: string } {
    if (from === 'agent') return secrets.accounts.agent;
    if (from === 'counterparty') return secrets.accounts.counterparty;
    for (const acct of Object.values(secrets.accounts)) {
        if (acct.address === from) return acct;
    }
    throw new Error(`No signing key available for sender ${from}`);
}

/** Submit a contract update on testnet; returns the transaction hash (hex). */
export async function sendContractUpdate(
    params: ContractUpdateParams,
    secrets: Secrets = loadSecrets(),
): Promise<string> {
    const sender = resolveSigner(secrets, params.from);
    const client = getClient();
    const senderAddress = AccountAddress.fromBase58(sender.address);
    const nonce = (await client.getNextAccountNonce(senderAddress)).nonce;
    const expiry = TransactionExpiry.fromDate(new Date(Date.now() + 5 * 60_000));

    if (!params.receiveName.includes('.')) {
        throw new Error(`receiveName must look like "Contract.entrypoint", got ${params.receiveName}`);
    }

    const payload: UpdateContractInput = {
        amount: CcdAmount.fromMicroCcd(params.amountMicroCCD ?? 0n),
        address: ContractAddress.create(params.contractIndex, params.contractSubindex ?? 0),
        receiveName: ReceiveName.fromString(params.receiveName),
        message: Parameter.fromHexString(params.parameterHex),
        maxContractExecutionEnergy: Energy.create(params.maxEnergy ?? 50_000n),
    };

    const transaction: AccountTransaction = {
        type: AccountTransactionType.Update,
        header: { sender: senderAddress, nonce, expiry },
        payload,
    };

    const signer = buildBasicAccountSigner(sender.signingKey);
    const signature = await signTransaction(transaction, signer);
    const hash = await client.sendAccountTransaction(transaction, signature);
    return TransactionHash.toHexString(hash);
}

// --- CLI ---
const isMain = import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
    const args = process.argv.slice(2);
    const get = (flag: string, dflt?: string): string => {
        const i = args.indexOf(flag);
        if (i >= 0 && args[i + 1]) return args[i + 1];
        if (dflt !== undefined) return dflt;
        throw new Error(`Missing required ${flag}`);
    };
    const txHash = await sendContractUpdate({
        from: get('--from', 'agent'),
        contractIndex: Number(get('--index')),
        contractSubindex: Number(get('--subindex', '0')),
        receiveName: get('--receive'),
        parameterHex: get('--param-hex'),
        maxEnergy: BigInt(get('--energy', '50000')),
    });
    console.log(JSON.stringify({ txHash }));
    const summary = await waitForFinalized(txHash);
    console.log(
        JSON.stringify(summary, (_k, v) => (typeof v === 'bigint' ? v.toString() : v), 2),
    );
}
