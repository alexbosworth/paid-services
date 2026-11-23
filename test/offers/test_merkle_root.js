const {deepStrictEqual, throws} = require('node:assert/strict');
const {test} = require('node:test');

const {createUnsignedInvoiceRequest} = require('invoices');
const {decodeTlvStream} = require('bolt01');
const {pointFromScalar} = require('tiny-secp256k1');

const {amountless} = require('./fixtures/invoice_request_for_offer');
const {issuerOnly} = require('./fixtures/invoice_request_for_offer');
const method = require('./../../offers/merkle_root');
const {priced} = require('./fixtures/invoice_request_for_offer');

// Get the public key of a secret of 32 bytes of a number
const asKey = n => {
  return Buffer.from(pointFromScalar(Buffer.alloc(32, n))).toString('hex');
};

// An unsigned request for an offer, as records, and the root that it signs
const requestFor = args => {
  const unsigned = createUnsignedInvoiceRequest({
    metadata: '00',
    mtokens: args.mtokens,
    network: 'regtest',
    offer: args.offer,
    payer_id: asKey(2),
    payer_note: args.payer_note,
  });

  const {records} = decodeTlvStream({encoded: unsigned.encoded});

  return {records, root: unsigned.root};
};

// The root of the records of a request is the root that the request signs
const isSameRoot = args => {
  const {records, root} = requestFor(args);

  return method({records}).root === root;
};

// A signature record is left out of the root
const isSignatureLeftOut = args => {
  const {records, root} = requestFor(args);

  const signature = {type: '240', value: '00'.repeat(64)};

  return method({records: records.concat(signature)}).root === root;
};

// A record that is added changes the root
const isRootChanged = args => {
  const {records, root} = requestFor(args);

  const added = {type: '2000805809', value: ''};

  return method({records: records.concat(added)}).root !== root;
};

const tests = [
  {
    args: {mtokens: '1000', offer: amountless},
    description: 'The root of a request is the root that it signs',
    expected: true,
    method: isSameRoot,
  },
  {
    args: {mtokens: '1000', offer: amountless, payer_note: 'note'},
    description: 'The root of a request with another record count is the same',
    expected: true,
    method: isSameRoot,
  },
  {
    args: {offer: priced},
    description: 'The root of a request for a priced offer is the same',
    expected: true,
    method: isSameRoot,
  },
  {
    args: {mtokens: '1000', offer: issuerOnly.offer},
    description: 'The root of a request for an offer without paths is the same',
    expected: true,
    method: isSameRoot,
  },
  {
    args: {mtokens: '1000', offer: amountless},
    description: 'A signature record is left out of the root',
    expected: true,
    method: isSignatureLeftOut,
  },
  {
    args: {mtokens: '1000', offer: amountless},
    description: 'A record that is added changes the root',
    expected: true,
    method: isRootChanged,
  },
  {
    args: {records: 'records'},
    description: 'Records are expected',
    error: 'ExpectedTlvRecordsToGetMerkleRoot',
    method,
  },
  {
    args: {records: [{type: '0', value: 'z'}]},
    description: 'A record has a hex value',
    error: 'ExpectedTlvRecordsToGetMerkleRoot',
    method,
  },
  {
    args: {records: [{type: '240', value: '00'}]},
    description: 'A root has records to sign',
    error: 'ExpectedRecordsToSignToGetMerkleRoot',
    method,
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
