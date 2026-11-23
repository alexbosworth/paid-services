const {maxSupportNoteBytes} = require('./constants');
const {sealToPreimage} = require('./../offers');
const {supportNoteTag} = require('./constants');

const byteLength = text => Buffer.byteLength(text, 'utf8');
const utf8AsHex = text => Buffer.from(text, 'utf8').toString('hex');

/** Seal a support note of at most 128 bytes of UTF-8 text to the payment
  preimage of an invoice, with a random salt

  A `salt` is only for making test vectors. A salt must never be used for
  two notes.

  {
    note: <Support Note Text String>
    preimage: <Payment Preimage Hex String>
    [salt]: <Support Note 16 Byte Salt Hex String>
  }

  @throws
  <Error>

  @returns
  {
    encoded: <Sealed Support Note Hex String>
  }
*/
module.exports = ({note, preimage, salt}) => {
  if (typeof note !== 'string' || !note) {
    throw new Error('ExpectedNoteTextToSealSupportNote');
  }

  if (byteLength(note) > maxSupportNoteBytes) {
    throw new Error('ExpectedShorterNoteToSealSupportNote');
  }

  return sealToPreimage({
    preimage,
    salt,
    data: utf8AsHex(note),
    tag: supportNoteTag,
  });
};
