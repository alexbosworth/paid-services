const {createHash} = require('crypto');

const {isPoint} = require('tiny-secp256k1');
const {pointAdd} = require('tiny-secp256k1');
const {pointMultiply} = require('tiny-secp256k1');

const asScalar = n => Buffer.from(n.toString(16).padStart(64, '0'), 'hex');
const bufferAsHex = buffer => Buffer.from(buffer).toString('hex');
const {concat} = Buffer;
const curveOrder = BigInt('0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141');
const hexAsBuffer = hex => Buffer.from(hex, 'hex');
const {isArray} = Array;
const isHex = n => typeof n === 'string' && /^([0-9a-f]{2})+$/i.test(n);
const isKey = n => isHex(n) && n.length === 66 && isPoint(hexAsBuffer(n));
const numberOf = buffer => BigInt(`0x${buffer.toString('hex')}`);
const sha256 = n => createHash('sha256').update(n).digest();
const tagCoefficient = 'KeyAgg coefficient';
const tagList = 'KeyAgg list';
const tagged = (tag, n) => sha256(concat([sha256(tag), sha256(tag), n]));

/** Aggregate public keys into one MuSig2 key, as BIP 327 KeyAgg does

  The keys are aggregated in the order they are given.

  {
    keys: [<Public Key Hex String>]
  }

  @throws
  <Error>

  @returns
  {
    key: <Aggregate Public Key Hex String>
  }
*/
module.exports = ({keys}) => {
  if (!isArray(keys) || !keys.length || !keys.every(isKey)) {
    throw new Error('ExpectedPublicKeysToAggregateKeys');
  }

  const points = keys.map(hexAsBuffer);

  const [first] = points;

  const list = tagged(tagList, concat(points));

  // The first key that is not the first key in the list has no coefficient
  const second = points.find(point => !point.equals(first));

  // Multiply each key by its coefficient: a hash of all keys and the key
  const multiplied = points.map(point => {
    // Exit early when the key is used as it is
    if (!!second && point.equals(second)) {
      return point;
    }

    const hash = tagged(tagCoefficient, concat([list, point]));

    return pointMultiply(point, asScalar(numberOf(hash) % curveOrder), true);
  });

  // The aggregate key is the sum of the multiplied keys
  const total = multiplied.reduce((sum, point) => {
    // Exit early when the sum so far is not a key
    if (!sum) {
      return sum;
    }

    return pointAdd(sum, point, true);
  });

  if (!total) {
    throw new Error('ExpectedPublicKeysThatAggregateToKey');
  }

  return {key: bufferAsHex(total)};
};
