const {deepStrictEqual, throws} = require('node:assert/strict');
const {test} = require('node:test');

const tradeInvoicePreimage = require('./../../trades/trade_invoice_preimage');
const tradeMemo = require('./../../trades/trade_memo');
const tradeSecretId = require('./../../trades/trade_secret_id');

const key = '01'.repeat(32);
const nonce = '0a'.repeat(16);
const otherNonce = '0b'.repeat(16);
const otherService = '0e'.repeat(16);
const sealed = 'c2VhbGVk-_0';
const secretId = '0f'.repeat(16);
const serviceId = '0d'.repeat(16);
const memo = `trade-secret:${serviceId}:${nonce}:${secretId}`;

// Derive the preimage again, and with another nonce
const deriveTwice = args => {
  const again = tradeInvoicePreimage(args).preimage;
  const first = tradeInvoicePreimage(args).preimage;
  const other = tradeInvoicePreimage({...args, nonce: otherNonce}).preimage;

  return {is_other: other !== first, is_same: again === first};
};

const tests = [
  {
    args: {key, nonce, service_id: serviceId},
    description: 'A preimage is derived again from its nonce',
    expected: {is_other: true, is_same: true},
    method: deriveTwice,
  },
  {
    args: {key, service_id: serviceId},
    description: 'A preimage is derived from a nonce',
    error: 'ExpectedNonceToDeriveTradeInvoicePreimage',
    method: tradeInvoicePreimage,
  },
  {
    args: {nonce, secret_id: secretId, service_id: serviceId},
    description: 'A memo marks the invoice of a trade with its nonce',
    expected: {memo: `trade-secret:${serviceId}:${nonce}:${secretId}`},
    method: tradeMemo,
  },
  {
    args: {
      memo: `trade-secret:${serviceId}:${nonce}:${secretId}`,
      service_id: serviceId,
    },
    description: 'The nonce and secret id of an invoice are read from its memo',
    expected: {nonce, secret_id: secretId},
    method: tradeMemo,
  },
  {
    args: {
      nonce,
      sealed,
      secret_id: secretId,
      service_id: serviceId,
    },
    description: 'A memo keeps the sealed details of the buyer',
    expected: {memo: `${memo}:${sealed}`},
    method: tradeMemo,
  },
  {
    args: {
      memo: `${memo}:${sealed}`,
      service_id: serviceId,
    },
    description: 'The sealed details of the buyer are read from a memo',
    expected: {nonce, sealed, secret_id: secretId},
    method: tradeMemo,
  },
  {
    args: {
      memo: `${memo}:${sealed}:more`,
      service_id: serviceId,
    },
    description: 'A memo with fields that are not known is not read',
    expected: {},
    method: tradeMemo,
  },
  {
    args: {memo: `trade-secret:${serviceId}:${nonce}`, service_id: serviceId},
    description: 'A memo without a secret id is not for an invoice of a trade',
    expected: {},
    method: tradeMemo,
  },
  {
    args: {key, secret: 'The cake is in the oven'},
    description: 'A secret has an id keyed with the record key',
    expected: {id: tradeSecretId({key, secret: 'The cake is in the oven'}).id},
    method: args => ({id: tradeSecretId(args).id}),
  },
  {
    args: {key, secrets: ['The cake is in the oven', 'Under the mat']},
    description: 'Other secrets have other ids',
    expected: {is_other: true},
    method: args => {
      const [a, b] = args.secrets.map(secret => {
        return tradeSecretId({secret, key: args.key}).id;
      });

      return {is_other: a !== b};
    },
  },
  {
    args: {
      memo: `trade-secret:${otherService}:${nonce}`,
      service_id: serviceId,
    },
    description: 'An invoice of another trade has no nonce',
    expected: {},
    method: tradeMemo,
  },
  {
    args: {memo: 'coffee', service_id: serviceId},
    description: 'An invoice that is not a trade invoice has no nonce',
    expected: {},
    method: tradeMemo,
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
