const {callOrThrow} = require('./../offers');
const {maxSupportNoteBytes} = require('./constants');
const {openPreimageSeal} = require('./../offers');
const {preimageSealSaltBytes} = require('./../offers');
const {supportNoteTag} = require('./constants');

const decoding = {fatal: true, ignoreBOM: true};
const hexAsBuffer = hex => Buffer.from(hex, 'hex');
const isHex = n => typeof n === 'string' && /^([0-9a-f]{2})*$/i.test(n);
const lengthTagBytes = 16;
const maxBytes = preimageSealSaltBytes + maxSupportNoteBytes + lengthTagBytes;
const minBytes = preimageSealSaltBytes + lengthTagBytes;

/** Open a support note with the payment preimage of its invoice

  A sealed note is a 16 byte salt, then the ciphertext, then the 16 byte tag.

  A note that is not sealed to the preimage, whose text is empty or longer
  than 128 bytes, or that is not UTF-8 text cannot be opened.

  {
    encoded: <Sealed Support Note Hex String>
    preimage: <Payment Preimage Hex String>
  }

  @throws
  <Error>

  @returns
  {
    note: <Support Note Text String>
  }
*/
module.exports = ({encoded, preimage}) => {
  if (!isHex(encoded)) {
    throw new Error('ExpectedSealedSupportNoteToOpen');
  }

  const sealed = hexAsBuffer(encoded);

  if (sealed.length <= minBytes) {
    throw new Error('ExpectedLongerSealedSupportNote');
  }

  if (sealed.length > maxBytes) {
    throw new Error('ExpectedShorterSealedSupportNote');
  }

  const {data} = callOrThrow({
    error: 'ExpectedSupportNoteSealedToPaymentPreimage',
    method: () => openPreimageSeal({encoded, preimage, tag: supportNoteTag}),
  });

  // A leading byte order mark is part of the note, so it is kept
  const note = callOrThrow({
    error: 'ExpectedUtf8TextInSupportNote',
    method: () => new TextDecoder('utf-8', decoding).decode(hexAsBuffer(data)),
  });

  return {note};
};
