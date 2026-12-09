/**
 * SINCOR Concordium TESTNET chain module.
 *
 * Exposes the primitives the SEAL-Gate demo needs:
 *   - getBalance(address)
 *   - transferCCD({ from, to, amountMicroCCD, memo? }) -> txHash
 *   - waitForFinalized(txHash)
 *
 * TESTNET ONLY. Keys are read from ../secrets.local.json (gitignored).
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    AccountAddress,
    AccountTransactionType,
    CcdAmount,
    TransactionExpiry,
    TransactionHash,
    buildBasicAccountSigner,
    signTransaction,
    type AccountTransaction,
    type BlockItemSummaryInBlock,
    type ConcordiumGRPCClient,
    type SimpleTransferPayload,
    type SimpleTransferWithMemoPayload,
} from '@concordium/web-sdk';
import { ConcordiumGRPCNodeClient, credentials } from '@concordium/web-sdk/nodejs';
import { encodeMemo, microCcdToCcdString } from './helpers.js';

export const NODE_ADDRESS = 'grpc.testnet.concordium.com';
export const NODE_PORT = 20000;
export const SECRETS_PATH = join(dirname(fileURLToPath(import.meta.url)), '..', 'secrets.local.json');

export interface AccountSecrets {
    credNumber: number;
    address: string;
    signingKey: string; // hex, testnet throwaway key
}

export interface Secrets {
    network: 'Testnet';
    seedPhrase: string;
    identityIndex: number;
    identityProviderIndex: number;
    identityObject: unknown;
    accounts: {
        agent: AccountSecrets;
        counterparty: AccountSecrets;
    };
}

export function loadSecrets(path: string = SECRETS_PATH): Secrets {
    return JSON.parse(readFileSync(path, 'utf8')) as Secrets;
}

let clientSingleton: ConcordiumGRPCClient | undefined;

/** Shared testnet gRPC client (TLS to the public testnet node). */
export function getClient(): ConcordiumGRPCClient {
    if (!clientSingleton) {
        clientSingleton = new ConcordiumGRPCNodeClient(NODE_ADDRESS, NODE_PORT, credentials.createSsl(), {
            timeout: 30_000,
        });
    }
    return clientSingleton;
}

/** Resolve an account label ('agent' | 'counterparty') or a raw base58 address to its secrets entry. */
function resolveAccount(secrets: Secrets, from: string): AccountSecrets {
    if (from === 'agent') return secrets.accounts.agent;
    if (from === 'counterparty') return secrets.accounts.counterparty;
    for (const acct of Object.values(secrets.accounts)) {
        if (acct.address === from) return acct;
    }
    throw new Error(`No signing key available for sender ${from}; pass 'agent', 'counterparty', or a known address`);
}

/** Balance of an account in micro CCD. Returns 0n if the account does not exist yet. */
export async function getBalanceMicroCcd(address: string): Promise<bigint> {
    const client = getClient();
    try {
        const info = await client.getAccountInfo(AccountAddress.fromBase58(address));
        return info.accountAmount.microCcdAmount;
    } catch {
        return 0n;
    }
}

/** Balance of an account as a decimal CCD string (e.g. "1999.99982"). */
export async function getBalance(address: string): Promise<string> {
    return microCcdToCcdString(await getBalanceMicroCcd(address));
}

export interface TransferParams {
    /** 'agent' | 'counterparty' | base58 address of a known account (signing key must be in secrets). */
    from: string;
    /** Base58 recipient address. */
    to: string;
    /** Amount in micro CCD (1 CCD = 1_000_000). */
    amountMicroCCD: bigint;
    /** Optional UTF-8 memo (max 256 bytes) — used for on-chain audit anchoring. */
    memo?: string;
}

/**
 * Transfer CCD on testnet, optionally with a memo. Returns the transaction hash (hex).
 * The transaction is submitted but not necessarily finalized; use waitForFinalized.
 */
export async function transferCCD(params: TransferParams, secrets: Secrets = loadSecrets()): Promise<string> {
    const sender = resolveAccount(secrets, params.from);
    const client = getClient();
    const senderAddress = AccountAddress.fromBase58(sender.address);
    const nonce = (await client.getNextAccountNonce(senderAddress)).nonce;
    const expiry = TransactionExpiry.fromDate(new Date(Date.now() + 5 * 60_000));

    const basePayload: SimpleTransferPayload = {
        amount: CcdAmount.fromMicroCcd(params.amountMicroCCD),
        toAddress: AccountAddress.fromBase58(params.to),
    };

    let transaction: AccountTransaction;
    if (params.memo !== undefined) {
        const payload: SimpleTransferWithMemoPayload = { ...basePayload, memo: encodeMemo(params.memo) };
        transaction = {
            type: AccountTransactionType.TransferWithMemo,
            header: { sender: senderAddress, nonce, expiry },
            payload,
        };
    } else {
        transaction = {
            type: AccountTransactionType.Transfer,
            header: { sender: senderAddress, nonce, expiry },
            payload: basePayload,
        };
    }

    const signer = buildBasicAccountSigner(sender.signingKey);
    const signature = await signTransaction(transaction, signer);
    const hash = await client.sendAccountTransaction(transaction, signature);
    return TransactionHash.toHexString(hash);
}

/** Wait until a transaction is finalized; resolves with the block item summary. */
export async function waitForFinalized(txHash: string, timeoutMs = 120_000): Promise<BlockItemSummaryInBlock> {
    const client = getClient();
    return client.waitForTransactionFinalization(TransactionHash.fromHexString(txHash), timeoutMs);
}
