import * as CryptoJS from 'crypto-js';

const V2_PREFIX = 'v2:';
const PBKDF2_ITERATIONS = 100000;
const SALT_BYTES = 16;
const IV_BYTES = 16;

function constantTimeEqualHex(a: string, b: string): boolean {
    if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) {
        return false;
    }
    let diff = 0;
    for (let i = 0; i < a.length; i++) {
        diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
    }
    return diff === 0;
}

function deriveEncAndMacKeys(pass: string, salt: CryptoJS.lib.WordArray) {
    // Derive 512 bits (16 32-bit words): first 256 bits for AES-256-CBC, next 256 bits for HMAC-SHA256
    const derived = CryptoJS.PBKDF2(pass, salt, {
        keySize: 512 / 32,
        iterations: PBKDF2_ITERATIONS,
        hasher: CryptoJS.algo.SHA256,
    });
    const encKey = CryptoJS.lib.WordArray.create(derived.words.slice(0, 8), 32);
    const macKey = CryptoJS.lib.WordArray.create(derived.words.slice(8, 16), 32);
    return { encKey, macKey };
}

/**
 * Encrypt sensitive wallet key material using PBKDF2-HMAC-SHA256 (100k iterations)
 * + AES-256-CBC + Encrypt-then-MAC (HMAC-SHA256 over version, salt, IV, ciphertext).
 */
export const encrypt = (mnemonic: string, pass: string): string => {
    if (typeof mnemonic !== 'string' || typeof pass !== 'string' || !pass) {
        throw new Error('Both plaintext and non-empty passphrase are required');
    }
    const salt = CryptoJS.lib.WordArray.random(SALT_BYTES);
    const iv = CryptoJS.lib.WordArray.random(IV_BYTES);
    const { encKey, macKey } = deriveEncAndMacKeys(pass, salt);

    const encrypted = CryptoJS.AES.encrypt(mnemonic, encKey, {
        iv,
        mode: CryptoJS.mode.CBC,
        padding: CryptoJS.pad.Pkcs7,
    });

    const saltHex = salt.toString(CryptoJS.enc.Hex);
    const ivHex = iv.toString(CryptoJS.enc.Hex);
    const ctB64 = encrypted.ciphertext.toString(CryptoJS.enc.Base64);
    const macInput = `${V2_PREFIX}${saltHex}:${ivHex}:${ctB64}`;
    const macHex = CryptoJS.HmacSHA256(macInput, macKey).toString(CryptoJS.enc.Hex);

    return `${V2_PREFIX}${saltHex}:${ivHex}:${macHex}:${ctB64}`;
};

/**
 * Decrypt v2 PBKDF2+Encrypt-then-MAC envelopes (verifying MAC before decrypting),
 * with read-only backward compatibility for legacy OpenSSL-salted CryptoJS backups.
 */
export const decrypt = (key: string, pass: string): string | null => {
    if (typeof key !== 'string' || !key || typeof pass !== 'string' || !pass) {
        return null;
    }
    try {
        if (key.startsWith(V2_PREFIX)) {
            const parts = key.slice(V2_PREFIX.length).split(':');
            if (parts.length !== 4) {
                return null;
            }
            const [saltHex, ivHex, macHex, ctB64] = parts;
            if (
                !/^[0-9a-fA-F]{32}$/.test(saltHex) ||
                !/^[0-9a-fA-F]{32}$/.test(ivHex) ||
                !/^[0-9a-fA-F]{64}$/.test(macHex) ||
                !ctB64
            ) {
                return null;
            }

            const salt = CryptoJS.enc.Hex.parse(saltHex);
            const iv = CryptoJS.enc.Hex.parse(ivHex);
            const { encKey, macKey } = deriveEncAndMacKeys(pass, salt);
            const expectedMacHex = CryptoJS.HmacSHA256(
                `${V2_PREFIX}${saltHex}:${ivHex}:${ctB64}`,
                macKey
            ).toString(CryptoJS.enc.Hex);

            if (!constantTimeEqualHex(macHex.toLowerCase(), expectedMacHex.toLowerCase())) {
                return null;
            }

            const cipherParams = CryptoJS.lib.CipherParams.create({
                ciphertext: CryptoJS.enc.Base64.parse(ctB64),
            });
            const plaintext = CryptoJS.AES.decrypt(cipherParams, encKey, {
                iv,
                mode: CryptoJS.mode.CBC,
                padding: CryptoJS.pad.Pkcs7,
            }).toString(CryptoJS.enc.Utf8);
            return plaintext || null;
        }

        // Legacy compatibility for pre-v2 .key backups
        const legacyPlaintext = CryptoJS.AES.decrypt(key, pass).toString(CryptoJS.enc.Utf8);
        return legacyPlaintext || null;
    } catch (_err) {
        return null;
    }
};
