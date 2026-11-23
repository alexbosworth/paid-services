const {deepStrictEqual, throws} = require('node:assert/strict');
const {test} = require('node:test');

const {createOffer} = require('invoices');
const {createSignedInvoice} = require('invoices');
const {createSignedInvoiceRequest} = require('invoices');
const {createUnsignedInvoice} = require('invoices');
const {createUnsignedInvoiceRequest} = require('invoices');
const {pointFromScalar} = require('tiny-secp256k1');
const {signSchnorr} = require('tiny-secp256k1');

const openSealed = require('./../../trades/open_sealed_trade_secret');
const openTradeSecret = require('./../../trades/open_trade_secret');
const preimageSealKey = require('./../../offers/preimage_seal_key');
const sealSecret = require('./../../trades/seal_trade_secret');
const sealToPreimage = require('./../../offers/seal_to_preimage');

const id = '49cc2209d036c94d6e522c73af1fb6332a22a86b8a7722613864f5616bcaa9e4';
const otherPreimage = '0f'.repeat(32);
const preimage = '0e'.repeat(32);
const salt = '0c'.repeat(16);
const sealed = '0c'.repeat(16) + 'c48f1a71d5fe844ba93a0f7096574cf527ee887ca76144eb7f2bb4f343fef5b09525e0d01c6144';
const secret = 'The cake is in the oven';
const tag = 'trade-secret';

// Get the public key of a secret of 32 bytes of a number
const asKey = n => {
  return Buffer.from(pointFromScalar(Buffer.alloc(32, n))).toString('hex');
};

// Seal bytes that are not a valid trade secret with the trade secret tag
const sealBytes = data => sealToPreimage({data, preimage, salt, tag}).encoded;

// Seal a secret with a random salt and open it again
const sealAndOpen = args => {
  const {encoded} = sealSecret({preimage, ...args});

  return openSealed({encoded, preimage});
};

// Make a signed invoice for the payment hash, with a sealed secret or not
const makeInvoice = sealedSecret => {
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
    records: !sealedSecret ? [] : [{type: '3000805807', value: sealedSecret}],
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

const tests = [
  {
    args: {preimage, salt, tag},
    description: 'The key is the tagged hash of the preimage and the salt',
    expected: {
      key: '8c6c42b9fbf111d355809af82d2166386c7507264b0fb995323461918e1f2352',
    },
    method: preimageSealKey,
  },
  {
    args: {preimage, salt, secret},
    description: 'A secret is sealed after its salt, with its tag after it',
    expected: {encoded: sealed},
    method: sealSecret,
  },
  {
    args: {preimage, secret: ''},
    description: 'An empty secret is not sealed',
    error: 'ExpectedTradeSecretTextToSealTradeSecret',
    method: sealSecret,
  },
  {
    args: {preimage, secret: 'a'.repeat(101)},
    description: 'A secret longer than 100 bytes is not sealed',
    error: 'ExpectedShorterTradeSecretToSeal',
    method: sealSecret,
  },
  {
    args: {secret: 'a'.repeat(100)},
    description: 'The longest secret is sealed and opened',
    expected: {secret: 'a'.repeat(100)},
    method: sealAndOpen,
  },
  {
    args: {secret: 'a'},
    description: 'The shortest secret is sealed and opened',
    expected: {secret: 'a'},
    method: sealAndOpen,
  },
  {
    args: {preimage, encoded: sealed},
    description: 'A secret is opened with the payment preimage',
    expected: {secret},
    method: openSealed,
  },
  {
    args: {encoded: sealed, preimage: otherPreimage},
    description: 'A secret is not opened with another preimage',
    error: 'ExpectedTradeSecretSealedToPaymentPreimage',
    method: openSealed,
  },
  {
    args: {preimage, encoded: '0d' + sealed.slice(2)},
    description: 'A secret with a changed salt is not opened',
    error: 'ExpectedTradeSecretSealedToPaymentPreimage',
    method: openSealed,
  },
  {
    args: {
      preimage,
      encoded: sealToPreimage({
        preimage,
        salt,
        data: Buffer.from(secret).toString('hex'),
        tag: 'support-note',
      })
      .encoded,
    },
    description: 'A seal with another tag is not a trade secret',
    error: 'ExpectedTradeSecretSealedToPaymentPreimage',
    method: openSealed,
  },
  {
    args: {preimage, encoded: sealBytes('ff')},
    description: 'A secret that is not UTF-8 text is not opened',
    error: 'ExpectedUtf8TextInTradeSecret',
    method: openSealed,
  },
  {
    args: {preimage, encoded: '00'.repeat(32)},
    description: 'A salt and a tag with no text is not a secret',
    error: 'ExpectedLongerSealedTradeSecret',
    method: openSealed,
  },
  {
    args: {preimage, encoded: sealBytes('61'.repeat(101))},
    description: 'A sealed secret longer than 132 bytes is not opened',
    error: 'ExpectedShorterSealedTradeSecret',
    method: openSealed,
  },
  {
    args: {preimage, invoice: makeInvoice(sealed)},
    description: 'The secret of a paid invoice is opened with its preimage',
    expected: {secret},
    method: openTradeSecret,
  },
  {
    args: {preimage, invoice: makeInvoice()},
    description: 'An invoice without a secret has no secret to open',
    error: 'ExpectedTradeSecretInInvoice',
    method: openTradeSecret,
  },
  {
    args: {preimage, invoice: makeInvoice('00'.repeat(133))},
    description: 'A record that is too long to be a secret is no secret',
    error: 'ExpectedTradeSecretInInvoice',
    method: openTradeSecret,
  },
  {
    args: {invoice: makeInvoice(sealed), preimage: otherPreimage},
    description: 'A preimage of another payment hash is rejected',
    error: 'ExpectedPaymentPreimageOfInvoiceToOpenTradeSecret',
    method: openTradeSecret,
  },
  {
    args: {preimage, invoice: 'lni1'},
    description: 'An invoice is expected to open a secret',
    error: 'ExpectedValidInvoiceToGetTradeSecret',
    method: openTradeSecret,
  },
];

tests.forEach(({args, description, error, expected, method}) => {
  test(description, () => {
    if (!!error) {
      return throws(() => method(args), new Error(error), 'Got error');
    }

    deepStrictEqual(method(args), expected, 'Got expected result');
  });
});
