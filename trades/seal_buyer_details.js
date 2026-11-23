const {createCipheriv} = require('node:crypto');

const {encodeTlvStream} = require('bolt01');
const {parseOffer} = require('invoices');

const buyerDetailsKey = require('./buyer_details_key');
const {typeBuyerContactSecret} = require('./constants');
const {typeBuyerNote} = require('./constants');
const {typeBuyerNoteDelivery} = require('./constants');
const {typeBuyerPayerId} = require('./constants');
const {typeBuyerPayerOffer} = require('./constants');

const algorithm = 'chacha20-poly1305';
const hexAsBuffer = hex => Buffer.from(hex, 'hex');
const lengthNonceBytes = 12;
const lengthTagBytes = 16;
const utf8AsHex = text => Buffer.from(text, 'utf8').toString('hex');
const zeroNonce = () => Buffer.alloc(lengthNonceBytes);

/** Seal the details of the buyer of a trade invoice, to keep in its memo

  The details are a TLV stream, sealed with ChaCha20-Poly1305 under a key
  derived from the record key and the nonce of the invoice, which is new for
  each invoice, so the nonce of the cipher is zeros. The sealed details are
  the ciphertext and then the tag, in base64url.

  {
    [contact_secret]: <bLIP 42 Contact Secret Hex String>
    [is_note_delivery]: <Secret Is Delivered To the Payer Note Bool>
    key: <Record Key Hex String>
    [note]: <Buyer Payer Note String>
    nonce: <Invoice Nonce Hex String>
    payer_id: <Buyer Payer Id Public Key Hex String>
    [payer_offer]: <BOLT 12 Payer Offer To Pay Secret Back To String>
    service_id: <Trade Offer Service Id Hex String>
  }

  @throws
  <Error>

  @returns
  {
    sealed: <Sealed Buyer Details Base64url String>
  }
*/
module.exports = args => {
  const records = [{type: typeBuyerPayerId, value: args.payer_id}];

  // The payer offer is kept as its TLV stream, as it is shorter
  if (!!args.payer_offer) {
    const {encoded} = parseOffer({offer: args.payer_offer});

    records.push({type: typeBuyerPayerOffer, value: encoded});
  }

  if (!!args.note) {
    records.push({type: typeBuyerNote, value: utf8AsHex(args.note)});
  }

  // The contact secret is given back when paying the secret back
  if (!!args.contact_secret) {
    records.push({type: typeBuyerContactSecret, value: args.contact_secret});
  }

  // A secret delivered to the payer note is marked, to deliver it again
  if (!!args.is_note_delivery) {
    records.push({type: typeBuyerNoteDelivery, value: String()});
  }

  const {encoded} = encodeTlvStream({records});

  const {key} = buyerDetailsKey({
    key: args.key,
    nonce: args.nonce,
    service_id: args.service_id,
  });

  const cipher = createCipheriv(
    algorithm,
    key,
    zeroNonce(),
    {authTagLength: lengthTagBytes}
  );

  const sealed = Buffer.concat([
    cipher.update(hexAsBuffer(encoded)),
    cipher.final(),
    cipher.getAuthTag(),
  ]);

  return {sealed: sealed.toString('base64url')};
};
