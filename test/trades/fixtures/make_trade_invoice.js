const {createOffer} = require('invoices');
const {createSignedInvoice} = require('invoices');
const {createSignedInvoiceRequest} = require('invoices');
const {createUnsignedInvoice} = require('invoices');
const {createUnsignedInvoiceRequest} = require('invoices');
const {pointFromScalar} = require('tiny-secp256k1');
const {signSchnorr} = require('tiny-secp256k1');

const id = '49cc2209d036c94d6e522c73af1fb6332a22a86b8a7722613864f5616bcaa9e4';
const preimage = '0e'.repeat(32);

// Get the public key of a secret of 32 bytes of a number
const asKey = n => {
  return Buffer.from(pointFromScalar(Buffer.alloc(32, n))).toString('hex');
};

// Make a signed invoice for the payment hash of the preimage, with records
const makeInvoice = records => {
  const {offer} = createOffer({description: 'trade', issuer_id: asKey(1)});

  const request = createSignedInvoiceRequest({
    encoded: createUnsignedInvoiceRequest({
      offer,
      mtokens: '1000',
      payer_id: asKey(2),
    })
    .encoded,
    secret: Buffer.alloc(32, 2).toString('hex'),
  });

  const unsigned = createUnsignedInvoice({
    id,
    records,
    encoded: request.encoded,
    paths: [{
      base_fee_mtokens: '1000',
      cltv_delta: 144,
      fee_rate: 100,
      hops: [{encrypted_data: '00', relay_key: asKey(3)}],
      introduction_node: asKey(4),
      key: asKey(5),
      max_htlc_mtokens: '100000000',
      min_htlc_mtokens: '1000',
    }],
  });

  const signature = signSchnorr(
    Buffer.from(unsigned.hash, 'hex'),
    Buffer.alloc(32, 1)
  );

  return createSignedInvoice({
    encoded: unsigned.encoded,
    signature: Buffer.from(signature).toString('hex'),
  })
  .invoice;
};

module.exports = {asKey, id, makeInvoice, preimage};
