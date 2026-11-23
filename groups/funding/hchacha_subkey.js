const bytesPerWord = 4;
const hexAsBuffer = hex => Buffer.from(hex, 'hex');
const hexLength = bytes => bytes * 2;
const isHexOf = (n, b) => typeof n === 'string' && n.length === hexLength(b);
const keyBytes = 32;
const nonceBytes = 16;
const rotated = (n, bits) => (n << bits) | (n >>> (32 - bits));
const roundsCount = 10;
const sigma = [0x61707865, 0x3320646e, 0x79622d32, 0x6b206574];
const subkeyWords = [0, 1, 2, 3, 12, 13, 14, 15];
const times = count => [...Array(count).keys()];
const wordsCount = bytes => bytes / bytesPerWord;

// The columns and then the diagonals of the state that a round mixes
const quarters = [
  [0, 4, 8, 12], [1, 5, 9, 13], [2, 6, 10, 14], [3, 7, 11, 15],
  [0, 5, 10, 15], [1, 6, 11, 12], [2, 7, 8, 13], [3, 4, 9, 14],
];

/** Derive an XChaCha20 subkey from a key and the start of a nonce: HChaCha20

  {
    key: <ChaCha20 Key Hex String>
    nonce: <First 16 Bytes Of The XChaCha20 Nonce Hex String>
  }

  @throws
  <Error>

  @returns
  {
    subkey: <ChaCha20 Subkey Hex String>
  }
*/
module.exports = ({key, nonce}) => {
  if (!isHexOf(key, keyBytes)) {
    throw new Error('ExpectedKeyToDeriveHchachaSubkey');
  }

  if (!isHexOf(nonce, nonceBytes)) {
    throw new Error('ExpectedNonceStartToDeriveHchachaSubkey');
  }

  const input = Buffer.concat([hexAsBuffer(key), hexAsBuffer(nonce)]);

  // The key and the nonce are read as little endian words
  const words = times(wordsCount(input.length)).map(word => {
    return input.readUInt32LE(word * bytesPerWord);
  });

  // Words in the state wrap around at 32 bits
  const state = Uint32Array.from(sigma.concat(words));

  // Mix four words of the state
  const mix = ([a, b, c, d]) => {
    state[a] += state[b];
    state[d] = rotated(state[d] ^ state[a], 16);
    state[c] += state[d];
    state[b] = rotated(state[b] ^ state[c], 12);
    state[a] += state[b];
    state[d] = rotated(state[d] ^ state[a], 8);
    state[c] += state[d];
    state[b] = rotated(state[b] ^ state[c], 7);

    return;
  };

  times(roundsCount).forEach(() => quarters.forEach(mix));

  const subkey = Buffer.alloc(keyBytes);

  // The subkey is the first and the last row of the state
  subkeyWords.forEach((word, i) => {
    return subkey.writeUInt32LE(state[word], i * bytesPerWord);
  });

  return {subkey: subkey.toString('hex')};
};
