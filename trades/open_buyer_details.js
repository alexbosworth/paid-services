const {createDecipheriv} = require('node:crypto');

const {decodeTlvStream} = require('bolt01');
const {parseOffer} = require('invoices');

const buyerDetailsKey = require('./buyer_details_key');
const {typeBuyerContactSecret} = require('./constants');
const {typeBuyerNote} = require('./constants');
const {typeBuyerNoteDelivery} = require('./constants');
const {typeBuyerPayerId} = require('./constants');
const {typeBuyerPayerOffer} = require('./constants');

const algorithm = 'chacha20-poly1305';
const base64AsBuffer = n => Buffer.from(n, 'base64url');
const valueOf = record => !record ? undefined : record.value;
const bufferAsHex = buffer => buffer.toString('hex');
const hexAsUtf8 = hex => Buffer.from(hex, 'hex').toString('utf8');
const lengthNonceBytes = 12;
const lengthTagBytes = 16;
const noteOf = record => !record ? undefined : hexAsUtf8(record.value);
const offerOf = n => !n ? undefined : parseOffer({encoded: n.value}).offer;
const tagStartOf = data => data.length - lengthTagBytes;
const zeroNonce = () => Buffer.alloc(lengthNonceBytes);

/** Open the sealed details of the buyer of a trade invoice, from its memo

  {
    key: <Record Key Hex String>
    nonce: <Invoice Nonce Hex String>
    sealed: <Sealed Buyer Details Base64url String>
    service_id: <Trade Offer Service Id Hex String>
  }

  @throws
  <Error>

  @returns
  {
    [contact_secret]: <bLIP 42 Contact Secret Hex String>
    is_note_delivery: <Secret Is Delivered To the Payer Note Bool>
    [note]: <Buyer Payer Note String>
    payer_id: <Buyer Payer Id Public Key Hex String>
    [payer_offer]: <BOLT 12 Payer Offer To Pay Secret Back To String>
  }
*/
module.exports = args => {
  const data = base64AsBuffer(args.sealed);

  // Exit early when there is no tag to check the details with
  if (data.length <= lengthTagBytes) {
    throw new Error('ExpectedSealedBuyerDetailsToOpen');
  }

  const {key} = buyerDetailsKey({
    key: args.key,
    nonce: args.nonce,
    service_id: args.service_id,
  });

  const decipher = createDecipheriv(
    algorithm,
    key,
    zeroNonce(),
    {authTagLength: lengthTagBytes}
  );

  const tagStart = tagStartOf(data);

  decipher.setAuthTag(data.subarray(tagStart));

  // Details that were not sealed with the key fail the tag check and throw
  const opened = Buffer.concat([
    decipher.update(data.subarray(0, tagStart)),
    decipher.final(),
  ]);

  const {records} = decodeTlvStream({encoded: bufferAsHex(opened)});

  const recordOf = type => records.find(n => n.type === type);

  const contactSecret = recordOf(typeBuyerContactSecret);
  const note = recordOf(typeBuyerNote);
  const noteDelivery = recordOf(typeBuyerNoteDelivery);
  const payerId = recordOf(typeBuyerPayerId);
  const payerOffer = recordOf(typeBuyerPayerOffer);

  if (!payerId) {
    throw new Error('ExpectedPayerIdInSealedBuyerDetails');
  }

  return {
    contact_secret: valueOf(contactSecret),
    is_note_delivery: !!noteDelivery,
    note: noteOf(note),
    payer_id: payerId.value,
    payer_offer: offerOf(payerOffer),
  };
};
