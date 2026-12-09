import { DataBlob } from '@concordium/web-sdk';

/** Micro CCD per CCD (1 CCD = 1_000_000 micro CCD). */
export const MICRO_PER_CCD = 1_000_000n;

/**
 * Convert a CCD amount given as a decimal string (e.g. "1", "1.5", "0.000001")
 * to micro CCD as bigint. Rejects more than 6 decimal places and negatives.
 * Pure helper — unit tested.
 */
export function ccdToMicroCcd(ccd: string): bigint {
    const trimmed = ccd.trim();
    if (!/^\d+(\.\d+)?$/.test(trimmed)) {
        throw new Error(`Invalid CCD amount: ${JSON.stringify(ccd)}`);
    }
    const [whole, frac = ''] = trimmed.split('.');
    if (frac.length > 6) {
        throw new Error(`CCD amount has more than 6 decimal places: ${JSON.stringify(ccd)}`);
    }
    const fracPadded = (frac + '000000').slice(0, 6);
    return BigInt(whole) * MICRO_PER_CCD + BigInt(fracPadded || '0');
}

/** Convert micro CCD (bigint) back to a decimal CCD string. Pure helper — unit tested. */
export function microCcdToCcdString(micro: bigint): string {
    if (micro < 0n) {
        throw new Error('micro CCD amount cannot be negative');
    }
    const whole = micro / MICRO_PER_CCD;
    const frac = micro % MICRO_PER_CCD;
    if (frac === 0n) {
        return whole.toString();
    }
    const fracStr = frac.toString().padStart(6, '0').replace(/0+$/, '');
    return `${whole.toString()}.${fracStr}`;
}

/**
 * Encode a UTF-8 string as a Concordium transfer memo (DataBlob, max 256 bytes).
 * Pure helper — unit tested.
 */
export function encodeMemo(text: string): DataBlob {
    const bytes = Buffer.from(text, 'utf8');
    if (bytes.length > 256) {
        throw new Error(`Memo is ${bytes.length} bytes; maximum is 256 bytes`);
    }
    const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    return new DataBlob(ab);
}

/** Decode a memo DataBlob back to its UTF-8 string. Pure helper — unit tested. */
export function decodeMemo(memo: DataBlob): string {
    return Buffer.from(memo.data).toString('utf8');
}
