const {createHash} = require('crypto');

const {isPoint} = require('tiny-secp256k1');

const hexAsBuffer = hex => Buffer.from(hex, 'hex');
const {isArray} = Array;
const isHex = n => typeof n === 'string' && /^([0-9a-f]{2})+$/i.test(n);
const isKey = n => isHex(n) && n.length === 66 && isPoint(hexAsBuffer(n));
const keysCount = 2;
const opCheckMultiSig = 'ae';
const opTwo = '52';
const pushKey = key => `21${key}`;
const sha256 = hex => createHash('sha256').update(hexAsBuffer(hex)).digest();
const witnessScriptHash = hash => `0020${hash.toString('hex')}`;

/** Derive the P2WSH output script that funds a channel of two funding keys

  {
    keys: [<MultiSig Public Key Hex String>]
  }

  @throws
  <Error>

  @returns
  {
    script: <Channel Funding Output Script Hex String>
  }
*/
module.exports = ({keys}) => {
  if (!isArray(keys) || keys.length !== keysCount || !keys.every(isKey)) {
    throw new Error('ExpectedTwoPublicKeysToDeriveChannelFundingScript');
  }

  // The keys of a channel are in the order of their bytes
  const pushes = keys.map(n => n.toLowerCase()).sort().map(pushKey);

  const elements = [opTwo].concat(pushes, opTwo, opCheckMultiSig);

  return {script: witnessScriptHash(sha256(elements.join('')))};
};
