const {decodeTlvStream} = require('bolt01');
const {encodeTlvStream} = require('bolt01');

const merkleRoot = require('./merkle_root');

const byType = (a, b) => BigInt(a.type) < BigInt(b.type) ? -1 : 1;
const isUnique = types => new Set(types).size === types.length;

/** Add records to an unsigned invoice request, with the Merkle root that the
  signature of the request then signs

  {
    encoded: <Unsigned Invoice Request TLV Stream Hex String>
    records: [{
      type: <Record Type Number String>
      value: <Record Value Hex String>
    }]
  }

  @throws
  <Error>

  @returns
  {
    encoded: <Unsigned Invoice Request TLV Stream Hex String>
    root: <Merkle Root Hash Hex String>
  }
*/
module.exports = ({encoded, records}) => {
  const existing = decodeTlvStream({encoded}).records;

  const all = existing.concat(records);

  const types = all.map(n => n.type);

  // A record type is in a request once
  if (!isUnique(types)) {
    throw new Error('UnexpectedRepeatedRecordTypeInInvoiceRequest');
  }

  // Records are in the order of their types
  const sorted = all.sort(byType);

  return {
    encoded: encodeTlvStream({records: sorted}).encoded,
    root: merkleRoot({records: sorted}).root,
  };
};
