const {createHash} = require('node:crypto');

const {preimageSealSaltBytes} = require('./constants');

const bufferAsHex = buffer => Buffer.from(buffer).toString('hex');
const hexAsBuffer = hex => Buffer.from(hex, 'hex');
const isHex = n => typeof n === 'string' && /^([0-9a-f]{2})*$/i.test(n);
const isPreimage = n => typeof n === 'string' && /^[0-9a-f]{64}$/i.test(n);
const isSalt = n => isHex(n) && n.length / 2 === preimageSealSaltBytes;
const isTag = n => typeof n === 'string' && !!n;
const sha256 = n => createHash('sha256').update(n).digest();
const utf8AsBuffer = text => Buffer.from(text, 'utf8');

/** Get the key that seals data to a payment preimage: the tagged hash of the
  payment preimage and the 16 byte salt of the sealed data

  {
    preimage: <Payment Preimage Hex String>
    salt: <Seal 16 Byte Salt Hex String>
    tag: <Seal Tag String>
  }

  @throws
  <Error>

  @returns
  {
    key: <Seal Key Hex String>
  }
*/
module.exports = ({preimage, salt, tag}) => {
  if (!isPreimage(preimage)) {
    throw new Error('ExpectedPaymentPreimageForPreimageSealKey');
  }

  if (!isSalt(salt)) {
    throw new Error('ExpectedSaltForPreimageSealKey');
  }

  if (!isTag(tag)) {
    throw new Error('ExpectedTagForPreimageSealKey');
  }

  const tagHash = sha256(utf8AsBuffer(tag));

  // The tag hash is repeated as in a BIP 340 tagged hash
  const key = sha256(Buffer.concat([
    tagHash,
    tagHash,
    hexAsBuffer(preimage),
    hexAsBuffer(salt),
  ]));

  return {key: bufferAsHex(key)};
};
