/**
 * One-time TESTNET setup:
 *   1. Generate a 24-word seed phrase (testnet throwaway).
 *   2. Create an identity request and submit it to the Concordium testnet IP
 *      (https://id-service.testnet.concordium.com/api/v0/identity) — no real-world
 *      verification on testnet; the IP auto-issues and redirects to redirect_uri#code_uri=...
 *   3. Retrieve the identity object from the code_uri.
 *   4. Deploy TWO credentials (credNumber 0 = agent, 1 = counterparty) -> two accounts.
 *   5. Fund both accounts from the testnet faucet (one GTU drop each).
 *   6. Write everything to ../secrets.local.json (gitignored). The seed phrase is
 *      NEVER printed.
 *
 * If secrets.local.json already exists, this script refuses to overwrite it.
 */
import { existsSync, writeFileSync } from 'node:fs';
import {
    AttributesKeys,
    ConcordiumHdWallet,
    TransactionExpiry,
    createCredentialPayloadNoSeed,
    createIdentityRequestWithKeys,
    getAccountAddress,
    serializeCredentialDeploymentPayload,
    signCredentialTransaction,
    type AttributeKeyString,
    type CredentialInputNoSeed,
    type IdentityObjectV1,
    type IdentityProvider,
} from '@concordium/web-sdk';
import { generateMnemonic } from 'bip39';
import { SECRETS_PATH, getBalanceMicroCcd, getClient, type Secrets } from './chain.js';
import { microCcdToCcdString } from './helpers.js';

const WALLET_PROXY = 'https://wallet-proxy.testnet.concordium.com';
const REDIRECT_URI = 'http://localhost:3000/identity-callback';
const IDENTITY_INDEX = 0;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface IpInfoEntry extends IdentityProvider {
    metadata: { issuanceStart: string; recoveryStart: string; support: string; icon: string };
}

async function getTestnetIdentityProvider(): Promise<IpInfoEntry> {
    const res = await fetch(`${WALLET_PROXY}/v0/ip_info`);
    if (!res.ok) throw new Error(`ip_info failed: HTTP ${res.status}`);
    const providers = (await res.json()) as IpInfoEntry[];
    const testIp = providers.find((p) => p.ipInfo.ipIdentity === 0);
    if (!testIp) throw new Error('Concordium testnet IP (ipIdentity 0) not found in ip_info');
    return testIp;
}

/**
 * Submit the identity request to the test IP and complete its test verification
 * form programmatically, ending at our redirect_uri with #code_uri=...
 *
 * Notes (verified live 2026-12-08):
 * - The issuanceStart in ip_info metadata points at /api/v0/identity, which now
 *   rejects every request with HTTP 400 "Malformed request". The same request
 *   against /api/v1/identity is accepted and 302-redirects to the test IP's
 *   verifier page (id-verifier.testnet.concordium.com), a plain HTML form
 *   (no JavaScript) where clearly-test attribute values are entered.
 * - We POST that form directly (application/x-www-form-urlencoded) and walk
 *   the redirect chain back to redirect_uri#code_uri=...
 * Returns the code_uri (URL where the identity object can be retrieved).
 */
async function submitIdentityRequest(issuanceStart: string, identityRequest: unknown): Promise<string> {
    const v1IssuanceStart = issuanceStart.replace('/api/v0/', '/api/v1/');
    const params = new URLSearchParams({
        scope: 'identity',
        response_type: 'code',
        redirect_uri: REDIRECT_URI,
        state: JSON.stringify({ idObjectRequest: identityRequest }),
    });
    const startRes = await fetch(`${v1IssuanceStart}?${params.toString()}`, { redirect: 'manual' });
    const verifierUrl = startRes.headers.get('location');
    console.log(`  issuance start: HTTP ${startRes.status}${verifierUrl ? ` -> ${verifierUrl.slice(0, 110)}...` : ''}`);
    if (!verifierUrl) {
        throw new Error(`Identity issuance did not redirect (HTTP ${startRes.status}): ${(await startRes.text()).slice(0, 300)}`);
    }

    // Fetch the verifier form and extract its hidden fields.
    const formRes = await fetch(verifierUrl);
    if (!formRes.ok) throw new Error(`Verifier page failed: HTTP ${formRes.status}`);
    const html = await formRes.text();
    const hidden = (name: string): string => {
        const m = html.match(new RegExp(`name="${name}"[^>]*value="([^"]*)"`));
        if (!m) throw new Error(`Verifier form is missing hidden field ${name}`);
        return m[1];
    };
    const form = new URLSearchParams({
        id_cred_pub: hidden('id_cred_pub'),
        endpoint_version: hidden('endpoint_version'),
        id_cred_pub_signature: hidden('id_cred_pub_signature'),
        // Clearly-test attribute values (testnet test IP only; no real person).
        firstName: 'Test',
        lastName: 'Agent',
        sex: '0',
        dob: '19900101',
        countryOfResidence: 'US',
        nationality: 'US',
        idDocType: '1',
        idDocNo: 'TEST0001',
        idDocIssuer: 'US',
        idDocIssuedAt: '20200101',
        idDocExpiresAt: '20300101',
        nationalIdNo: '',
        taxIdNo: '',
        expiry: '2030-01',
    });
    const verifierOrigin = new URL(verifierUrl).origin;
    let res = await fetch(`${verifierOrigin}/api/submit`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: form.toString(),
        redirect: 'manual',
    });

    // Walk the redirect chain until the IP redirects to our redirect_uri.
    let url = '';
    for (let hop = 0; hop < 15; hop++) {
        const location = res.headers.get('location');
        console.log(`  submit hop ${hop}: HTTP ${res.status}${location ? ` -> ${location.slice(0, 110)}...` : ''}`);
        if (!location) {
            throw new Error(`Identity flow stopped without redirect (HTTP ${res.status}): ${(await res.text()).slice(0, 500)}`);
        }
        if (location.startsWith(REDIRECT_URI)) {
            const marker = '#code_uri=';
            const idx = location.indexOf(marker);
            if (idx < 0) throw new Error(`Redirect to redirect_uri without code_uri: ${location}`);
            return decodeURIComponent(location.slice(idx + marker.length));
        }
        url = new URL(location, url || verifierOrigin).toString();
        res = await fetch(url, { redirect: 'manual' });
    }
    throw new Error('Identity issuance redirect chain too long');
}

async function retrieveIdentity(codeUri: string): Promise<IdentityObjectV1> {
    for (let attempt = 0; attempt < 30; attempt++) {
        const res = await fetch(codeUri);
        if (!res.ok) throw new Error(`Identity retrieval failed: HTTP ${res.status}`);
        const container = (await res.json()) as {
            status: string;
            detail?: string;
            token?: { identityObject: { value: IdentityObjectV1 } };
        };
        if (container.status === 'done' && container.token) {
            return container.token.identityObject.value;
        }
        if (container.status === 'error') {
            throw new Error(`Identity issuance failed at IP: ${container.detail ?? 'unknown error'}`);
        }
        console.log(`  identity status: ${container.status}, polling again in 2s...`);
        await sleep(2000);
    }
    throw new Error('Identity still pending after 60s');
}

async function deployCredential(
    wallet: ConcordiumHdWallet,
    identityProvider: IdentityProvider,
    identity: IdentityObjectV1,
    credNumber: number,
): Promise<{ address: string; signingKey: string; txHash: string }> {
    const client = getClient();
    const ipIndex = identityProvider.ipInfo.ipIdentity;
    const prfKey = wallet.getPrfKey(ipIndex, IDENTITY_INDEX).toString('hex');
    const idCredSec = wallet.getIdCredSec(ipIndex, IDENTITY_INDEX).toString('hex');
    const blindingRandomness = wallet.getSignatureBlindingRandomness(ipIndex, IDENTITY_INDEX).toString('hex');
    const publicKey = wallet.getAccountPublicKey(ipIndex, IDENTITY_INDEX, credNumber).toString('hex');
    const credentialPublicKeys = {
        keys: { 0: { schemeId: 'Ed25519' as const, verifyKey: publicKey } },
        threshold: 1,
    };
    const attributeRandomness: Record<string, string> = {};
    for (const key of Object.keys(AttributesKeys).filter((v) => isNaN(Number(v)))) {
        attributeRandomness[key] = wallet
            .getAttributeCommitmentRandomness(ipIndex, IDENTITY_INDEX, credNumber, AttributesKeys[key as AttributeKeyString])
            .toString('hex');
    }
    const cryptographicParameters = await client.getCryptographicParameters();
    console.log('  got cryptographic parameters');
    const input: CredentialInputNoSeed = {
        revealedAttributes: [],
        idObject: identity,
        globalContext: cryptographicParameters,
        credNumber,
        ipInfo: identityProvider.ipInfo,
        arsInfos: identityProvider.arsInfos,
        attributeRandomness: attributeRandomness as CredentialInputNoSeed['attributeRandomness'],
        credentialPublicKeys,
        idCredSec,
        prfKey,
        sigRetrievelRandomness: blindingRandomness,
    };
    const expiry = TransactionExpiry.fromDate(new Date(Date.now() + 10 * 60_000));
    console.log('  building credential payload...');
    const payload = createCredentialPayloadNoSeed(input, expiry);
    console.log('  signing credential transaction...');
    const signingKey = wallet.getAccountSigningKey(ipIndex, IDENTITY_INDEX, credNumber).toString('hex');
    const signature = await signCredentialTransaction(payload, signingKey);
    console.log('  serializing + submitting...');
    const serialized = serializeCredentialDeploymentPayload([signature], payload);
    const hash = await client.sendCredentialDeploymentTransaction(serialized, expiry);
    const address = getAccountAddress(payload.unsignedCdi.credId).toString();
    console.log(`  credential ${credNumber}: deployment tx ${hash.toString()}, waiting for finalization...`);
    await client.waitForTransactionFinalization(hash, 120_000);
    return { address, signingKey, txHash: hash.toString() };
}

async function faucetDrop(address: string): Promise<void> {
    const res = await fetch(`${WALLET_PROXY}/v0/testnetGTUDrop/${address}`, { method: 'PUT' });
    const body = await res.text();
    if (!res.ok) throw new Error(`Faucet drop for ${address} failed: HTTP ${res.status}: ${body.slice(0, 300)}`);
    console.log(`  faucet drop for ${address}: HTTP ${res.status} ${body.slice(0, 120)}`);
}

async function waitForBalance(address: string, label: string): Promise<bigint> {
    for (let attempt = 0; attempt < 30; attempt++) {
        const bal = await getBalanceMicroCcd(address);
        if (bal > 0n) {
            console.log(`  ${label} balance: ${microCcdToCcdString(bal)} CCD`);
            return bal;
        }
        await sleep(3000);
    }
    throw new Error(`${label} balance still 0 after faucet drop`);
}

async function main(): Promise<void> {
    console.log('== Concordium TESTNET setup (SINCOR SEAL-Gate) ==');

    // Resume support: if a previous run already created the identity, reuse it
    // (seed + identity object are persisted immediately after issuance).
    let seedPhrase: string;
    let identity: IdentityObjectV1;
    let identityProvider: IpInfoEntry;
    const partial = existsSync(SECRETS_PATH)
        ? (JSON.parse((await import('node:fs')).readFileSync(SECRETS_PATH, 'utf8')) as Partial<Secrets>)
        : undefined;
    if (partial?.seedPhrase && partial?.identityObject && !partial?.accounts) {
        console.log('Resuming from persisted seed + identity object.');
        seedPhrase = partial.seedPhrase;
        identity = partial.identityObject as IdentityObjectV1;
        identityProvider = await getTestnetIdentityProvider();
    } else if (partial?.accounts) {
        throw new Error(`Setup already complete in ${SECRETS_PATH}; refusing to redo it`);
    } else {
        seedPhrase = generateMnemonic(256);
        const wallet0 = ConcordiumHdWallet.fromSeedPhrase(seedPhrase, 'Testnet');

        console.log('1. Fetching identity providers from wallet-proxy...');
        identityProvider = await getTestnetIdentityProvider();
        const ipIndex0 = identityProvider.ipInfo.ipIdentity;
        console.log(`   Using IP ${ipIndex0}: ${identityProvider.ipInfo.ipDescription.name}, issuanceStart=${identityProvider.metadata.issuanceStart}`);

        console.log('2. Building identity request...');
        const client0 = getClient();
        const cryptographicParameters = await client0.getCryptographicParameters();
        const arThreshold = Math.min(Object.keys(identityProvider.arsInfos).length - 1, 255);
        const identityRequest = createIdentityRequestWithKeys({
            arsInfos: identityProvider.arsInfos,
            arThreshold,
            ipInfo: identityProvider.ipInfo,
            globalContext: cryptographicParameters,
            idCredSec: wallet0.getIdCredSec(ipIndex0, IDENTITY_INDEX).toString('hex'),
            prfKey: wallet0.getPrfKey(ipIndex0, IDENTITY_INDEX).toString('hex'),
            blindingRandomness: wallet0.getSignatureBlindingRandomness(ipIndex0, IDENTITY_INDEX).toString('hex'),
        });

        console.log('3. Submitting identity request to the testnet IP...');
        const codeUri = await submitIdentityRequest(identityProvider.metadata.issuanceStart, identityRequest);
        console.log(`   code_uri received: ${codeUri.slice(0, 100)}...`);

        console.log('4. Retrieving identity object...');
        identity = await retrieveIdentity(codeUri);
        console.log('   Identity object retrieved.');

        // Persist seed + identity immediately so a later failure can resume.
        writeFileSync(
            SECRETS_PATH,
            JSON.stringify(
                {
                    network: 'Testnet',
                    seedPhrase,
                    identityIndex: IDENTITY_INDEX,
                    identityProviderIndex: ipIndex0,
                    identityObject: identity,
                },
                null,
                2,
            ),
            { mode: 0o600 },
        );
        console.log(`   Seed + identity persisted to ${SECRETS_PATH} (seed phrase NOT printed).`);
    }
    const wallet = ConcordiumHdWallet.fromSeedPhrase(seedPhrase, 'Testnet');
    const ipIndex = identityProvider.ipInfo.ipIdentity;

    console.log('5. Deploying credential 0 (agent account)...');
    const agent = await deployCredential(wallet, identityProvider, identity, 0);
    console.log(`   AGENT account:        ${agent.address} (deployment tx ${agent.txHash})`);

    console.log('6. Deploying credential 1 (counterparty account)...');
    const counterparty = await deployCredential(wallet, identityProvider, identity, 1);
    console.log(`   COUNTERPARTY account: ${counterparty.address} (deployment tx ${counterparty.txHash})`);

    const secrets: Secrets = {
        network: 'Testnet',
        seedPhrase,
        identityIndex: IDENTITY_INDEX,
        identityProviderIndex: ipIndex,
        identityObject: identity,
        accounts: {
            agent: { credNumber: 0, address: agent.address, signingKey: agent.signingKey },
            counterparty: { credNumber: 1, address: counterparty.address, signingKey: counterparty.signingKey },
        },
    };
    writeFileSync(SECRETS_PATH, JSON.stringify(secrets, null, 2), { mode: 0o600 });
    console.log(`   Secrets written to ${SECRETS_PATH} (seed phrase NOT printed).`);

    console.log('7. Funding both accounts from the testnet faucet (one drop each)...');
    await faucetDrop(agent.address);
    await faucetDrop(counterparty.address);
    await waitForBalance(agent.address, 'agent');
    await waitForBalance(counterparty.address, 'counterparty');

    console.log('== Setup complete ==');
    console.log(`AGENT_ADDRESS=${agent.address}`);
    console.log(`COUNTERPARTY_ADDRESS=${counterparty.address}`);
}

main().catch((err) => {
    console.error('SETUP FAILED:', err instanceof Error ? err.message : err);
    process.exit(1);
});
