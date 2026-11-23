const {v1OutputScript} = require('p2tr');

const aggregateKeys = require('./aggregate_keys');

const {isArray} = Array;
const keysCount = 2;

/** Derive the P2TR output script that funds a taproot channel of two keys

  The output key is the MuSig2 key of the sorted funding keys, tweaked as a
  key that has no scripts.

  {
    keys: [<MuSig2 Public Key Hex String>]
  }

  @throws
  <Error>

  @returns
  {
    script: <Channel Funding Output Script Hex String>
  }
*/
module.exports = ({keys}) => {
  if (!isArray(keys) || keys.length !== keysCount) {
    throw new Error('ExpectedTwoPublicKeysToDeriveTaprootFundingScript');
  }

  // The keys of a channel are in the order of their bytes
  const {key} = aggregateKeys({keys: keys.map(n => n.toLowerCase()).sort()});

  return {script: v1OutputScript({internal_key: key}).script};
};
