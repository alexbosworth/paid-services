const {createHash} = require('node:crypto');

const {decodeTlvStream} = require('bolt01');
const {encodeTlvStream} = require('bolt01');
const {signSchnorr} = require('tiny-secp256k1');

const merkleRoot = require('./../../../offers/merkle_root');

const bufferAsHex = buffer => Buffer.from(buffer).toString('hex');
const {concat} = Buffer;
const expired = '67748580';
const hexAsBuffer = hex => Buffer.from(hex, 'hex');
const sha256 = n => createHash('sha256').update(n).digest();
const tag = 'lightninginvoice_requestsignature';
const typeAbsoluteExpiry = '14';
const typeSignature = '240';

/** Change a signed invoice request for an offer to be for the offer when it
  has expired, signed again, like a request made before its offer expired

  A request for an expired offer is not signed by the library that makes
  requests, so the request is signed here.

  {
    encoded: <Signed Invoice Request TLV Stream Hex String>
    secret: <Payer Id Private Key Hex String>
  }

  @returns
  {
    encoded: <Signed Invoice Request For Expired Offer TLV Stream Hex String>
  }
*/
module.exports = ({encoded, secret}) => {
  const records = decodeTlvStream({encoded}).records
    .filter(n => n.type !== typeSignature)
    .map(({type, value}) => {
      return {type, value: type === typeAbsoluteExpiry ? expired : value};
    });

  const {root} = merkleRoot({records});

  // A signature is over the root of the records, in a tagged hash
  const hash = sha256(concat([sha256(tag), sha256(tag), hexAsBuffer(root)]));

  const signature = bufferAsHex(signSchnorr(hash, hexAsBuffer(secret)));

  const signed = records.concat({type: typeSignature, value: signature});

  return {encoded: encodeTlvStream({records: signed}).encoded};
};
