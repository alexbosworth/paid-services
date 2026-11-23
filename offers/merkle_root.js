const {createHash} = require('node:crypto');

const {encodeBigSize} = require('bolt01');
const {encodeTlvRecord} = require('bolt01');

const {maxSignatureType} = require('./constants');
const {minSignatureType} = require('./constants');

const bigSizeOf = n => Buffer.from(encodeBigSize({number: n}).encoded, 'hex');
const branchTag = Buffer.from('LnBranch', 'utf8');
const bufferAsHex = buffer => buffer.toString('hex');
const byType = (a, b) => BigInt(a.type) < BigInt(b.type) ? -1 : 1;
const {compare} = Buffer;
const {concat} = Buffer;
const isAfterSignatures = type => Number(type) > maxSignatureType;
const {isArray} = Array;
const isBeforeSignatures = type => Number(type) < minSignatureType;
const isHex = n => typeof n === 'string' && /^([0-9a-f]{2})*$/i.test(n);
const isRecord = n => !!n && isType(n.type) && isHex(n.value);
const isSigned = n => isBeforeSignatures(n.type) || isAfterSignatures(n.type);
const isType = n => typeof n === 'string' && /^\d+$/.test(n);
const leafTag = Buffer.from('LnLeaf', 'utf8');
const nonceTag = Buffer.from('LnNonce', 'utf8');
const pairSize = 2;
const sha256 = buffer => createHash('sha256').update(buffer).digest();
const tagged = (tag, data) => sha256(concat([sha256(tag), sha256(tag), data]));
const tlvOf = n => Buffer.from(encodeTlvRecord(n).encoded, 'hex');

/** Get the BOLT 12 Merkle root of the records of a TLV stream, which its
  signature signs

  Signature records are left out of the tree.

  {
    records: [{
      type: <Record Type Number String>
      value: <Record Value Hex String>
    }]
  }

  @throws
  <Error>

  @returns
  {
    root: <Merkle Root Hash Hex String>
  }
*/
module.exports = ({records}) => {
  if (!isArray(records) || !records.every(isRecord)) {
    throw new Error('ExpectedTlvRecordsToGetMerkleRoot');
  }

  const signed = records.filter(isSigned).sort(byType);

  if (!signed.length) {
    throw new Error('ExpectedRecordsToSignToGetMerkleRoot');
  }

  // The nonces of the leaves commit to the first record of the stream
  const [first] = signed;

  const nonce = concat([nonceTag, tlvOf(first)]);

  // A branch hashes its lesser child before its greater child
  const branch = (a, b) => {
    const [lesser, greater] = [a, b].sort(compare);

    return tagged(branchTag, concat([lesser, greater]));
  };

  // Each record is a leaf, paired with a nonce of its type
  const leaves = signed.map(record => {
    const leaf = tagged(leafTag, tlvOf(record));

    return branch(leaf, tagged(nonce, bigSizeOf(record.type)));
  });

  // Hash each pair of nodes, and carry a node without a pair up as it is
  const combine = nodes => {
    // Exit early when there is no pair left in the level
    if (nodes.length < pairSize) {
      return nodes;
    }

    const [a, b, ...rest] = nodes;

    return [branch(a, b)].concat(combine(rest));
  };

  // Combine the levels of the tree until only its root is left
  const rootOf = nodes => {
    // Exit early when the root is left
    if (nodes.length < pairSize) {
      return nodes;
    }

    return rootOf(combine(nodes));
  };

  const [root] = rootOf(leaves);

  return {root: bufferAsHex(root)};
};
