const closeTxFlag = 0x80;
const hexAsBuffer = hex => Buffer.from(hex, 'hex');
const isHex = n => typeof n === 'string' && /^([0-9a-f]{2})+$/i.test(n);
const multiSigKeyFamily = 0;
const reversed = buffer => Buffer.from(buffer).reverse();
const sizes = {byte: 1, hash: 32, key: 33, uint16: 2, uint32: 4, uint64: 8};
const taprootVersions = [5, 6, 7];
const taprootWithScriptsVersion = 6;
const versions = [0, 1, 2, 3, 4, 5, 6, 7];

/** Read the funding keys of a channel out of its opened LND channel backup

  The details are a version, a length, and then the fields of the channel:
  who started it, the chain, the funding outpoint, the channel id, the peer
  and its addresses, the capacity, and then the local and remote keys. A
  local key is its family and index, and a remote key is the public key.

  {
    details: <Serialized Channel Backup Details Hex String>
  }

  @throws
  <Error>

  @returns
  {
    is_taproot: <Channel Funding Output Is Taproot Bool>
    is_taproot_with_scripts: <Funding Output Key Commits To Scripts Bool>
    local_key_index: <Local MultiSig Key Index Number>
    remote_key: <Remote MultiSig Public Key Hex String>
    transaction_id: <Funding Transaction Id Hex String>
    transaction_vout: <Funding Transaction Output Index Number>
  }
*/
module.exports = ({details}) => {
  if (!isHex(details)) {
    throw new Error('ExpectedBackupDetailsToReadBackupFundingKeys');
  }

  const data = hexAsBuffer(details);
  let offset = Number();

  // Read the next bytes of the details
  const take = bytes => {
    if (offset + bytes > data.length) {
      throw new Error('ExpectedMoreBackupDetailsToReadBackupFundingKeys');
    }

    const part = data.subarray(offset, offset + bytes);

    offset += bytes;

    return part;
  };

  const version = take(sizes.byte).readUInt8() & ~closeTxFlag;

  if (!versions.includes(version)) {
    throw new Error('UnexpectedVersionOfBackupToReadBackupFundingKeys');
  }

  // The length of the details, who started the channel, and its chain
  [sizes.uint16, sizes.byte, sizes.hash].forEach(take);

  // A transaction id is the reverse of the hash of the transaction
  const id = reversed(take(sizes.hash)).toString('hex');
  const vout = take(sizes.uint16).readUInt16BE();

  // The channel id and the identity key of the peer
  [sizes.uint64, sizes.key].forEach(take);

  // The addresses of the peer have their total length before them
  take(take(sizes.uint16).readUInt16BE());

  // The capacity and the local CSV delay
  [sizes.uint64, sizes.uint16].forEach(take);

  // The local multisig key is the first of five local keys
  const family = take(sizes.uint32).readUInt32BE();
  const index = take(sizes.uint32).readUInt32BE();

  if (family !== multiSigKeyFamily) {
    throw new Error('ExpectedMultiSigKeyFamilyInBackupFundingKeys');
  }

  // The other local keys: revocation, payment, delay, and HTLC
  [sizes.uint64, sizes.uint64, sizes.uint64, sizes.uint64].forEach(take);

  // The remote CSV delay is before the remote keys
  take(sizes.uint16);

  // The remote multisig key is the first of the remote keys
  const remoteKey = take(sizes.key).toString('hex');

  return {
    is_taproot: taprootVersions.includes(version),
    is_taproot_with_scripts: version === taprootWithScriptsVersion,
    local_key_index: index,
    remote_key: remoteKey,
    transaction_id: id,
    transaction_vout: vout,
  };
};
