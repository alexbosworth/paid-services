const {createHash} = require('node:crypto');
const {deepStrictEqual, rejects} = require('node:assert/strict');
const {test} = require('node:test');

const {makeInvoice} = require('mock-lnd');

const decodeRecord = require('./../../trades/decode_trade_offer_record');
const makeAsk = require('./fixtures/make_ask');
const {makeOffer} = require('./fixtures/serve_trade_offer');
const {makeRecord} = require('./fixtures/serve_trade_offer');
const {makeTestLnd} = require('./fixtures/serve_trade_offer');
const {recordKey} = require('./fixtures/serve_trade_offer');
const {serviceId} = require('./fixtures/serve_trade_offer');
const tradeInvoicePreimage = require('./../../trades/trade_invoice_preimage');
const tradeSecretId = require('./../../trades/trade_secret_id');

const codeA = 'https://t.me/+AAAAAAAAAAAAAAAA';
const codeB = 'https://t.me/+BBBBBBBBBBBBBBBB';
const codeC = 'https://t.me/+CCCCCCCCCCCCCCCC';
const ended = makeOffer({expires_at: '2025-01-01T00:00:00.000Z'});
const expired = 'This trade expired. It can no longer be sold or added to';
const keepNew = 'Save this service record. It replaces the one you entered';
const madeAt = Date.parse('2026-11-20T01:00:00.000Z') / 1e3;
const nonce = '0a'.repeat(16);
const offer = makeOffer({});
const openAgain = 'Enter the record again to retry';
const record = makeRecord(offer, [codeA, codeB]);
const request = ({}, cbk) => cbk();
const routersKnow = 'Routing nodes know it too, so check who is asking';
const separator = () => ({});
const servePath = require.resolve('./../../trades/serve_open_trade');
const sha256 = hex => createHash('sha256').update(hex, 'hex').digest('hex');
const soldAt = Date.parse('2026-11-20T01:05:00.000Z') / 1e3;
const soldDate = '2026-11-20T01:05:00.000Z';
const stopOld = 'If this trade is selling in another window, stop it there';

// The trades that were served
const served = [];

require(servePath);

require.cache[servePath].exports = ({lnd, logger, request, ...args}, cbk) => {
  served.push(args);

  return cbk();
};

const method = require('./../../trades/manage_open_trade');

// The preimage that the node derives for the nonce of its invoice
const {preimage} = tradeInvoicePreimage({
  nonce,
  key: recordKey,
  service_id: serviceId,
});

// The settled hold invoice of the sale of the first secret of the trade
const sale = {
  add_index: 1,
  creation_date: madeAt,
  id: sha256(preimage),
  memo: [
    'trade-secret',
    serviceId,
    nonce,
    tradeSecretId({key: recordKey, secret: codeA}).id,
  ].join(':'),
  payment: '02'.repeat(32),
  request: makeInvoice({}).payment_request,
  settle_date: soldAt,
  state: 'SETTLED',
  value_msat: '1000',
};

// The secrets of the record of a trade that was served
const secretsOf = serving => {
  // Exit early when no trade was served
  if (!serving) {
    return undefined;
  }

  const decoded = decodeRecord({key: recordKey, record: serving.record});

  return {
    keep_private: serving.keep_private,
    secrets: decoded.secrets.map(n => n.secret),
    stop_old: serving.stop_old,
  };
};

// Manage a trade with scripted answers, on a node that has made invoices,
// and get what was asked, shown, and served
const manage = async args => {
  const {ask, labels, refused} = makeAsk({answers: args.answers});
  const invoices = args.invoices || [];

  // Canceling an invoice can fail a number of times
  const cancels = {failures: args.cancel_failures || 0};

  const {lnd} = makeTestLnd({cancels, invoices, lookups: {}});
  const logged = [];

  served.splice(0);

  const logger = {info: n => logged.push(n)};

  await method({ask, lnd, logger, request, separator});

  const [shown, result] = logged;
  const [serving] = served;

  // Invoices of the trade that were canceled, when any were
  const canceled = (args.invoices || []).filter(n => n.state === 'CANCELED');

  return {
    ...(!canceled.length ? {} : {canceled: canceled.length}),
    refused,
    result,
    shown,
    actions: labels.filter(n => !!n.length),
    serving: secretsOf(serving),
  };
};

// The actions that a trade can be managed with
const actions = [[
  'Start selling',
  'View secrets and sales',
  'Add secrets',
  "Check a buyer's payment",
]];

// What is shown of a trade once its record is entered
const shown = overrides => ({
  offer,
  expired: undefined,
  expires: '2100-01-01T00:00:00.000Z',
  for_sale: 2,
  not_canceled: undefined,
  price: '0.00000001',
  returned: undefined,
  selling: 'trade',
  sold: 0,
  waiting: undefined,
  ...overrides,
});

const tests = [
  {
    args: {answers: [record, 'view']},
    description: 'The secrets of a trade are viewed',
    expected: {
      actions,
      refused: [],
      result: {expired: undefined, for_sale: [codeA, codeB], sold: undefined},
      serving: undefined,
      shown: shown({}),
    },
  },
  {
    args: {answers: [record, 'view'], invoices: [sale]},
    description: 'A sold secret is viewed with its sale',
    expected: {
      actions,
      refused: [],
      result: {
        expired: undefined,
        for_sale: [codeB],
        sold: [{
          payer_note: undefined,
          payer_offer: undefined,
          payment: sha256(preimage),
          secret: codeA,
          sold_at: soldDate,
        }],
      },
      serving: undefined,
      shown: shown({for_sale: 1, sold: 1}),
    },
  },
  {
    args: {
      answers: [record, 'view'],
      invoices: [{...sale, state: 'ACCEPTED'}],
    },
    description: 'A payment that is held is said to be waiting',
    expected: {
      actions,
      refused: [],
      result: {expired: undefined, for_sale: [codeA, codeB], sold: undefined},
      serving: undefined,
      shown: shown({waiting: '1 payment is held. Start selling to settle'}),
    },
  },
  {
    args: {answers: ['record', record, 'add', codeA, codeC, '']},
    description: 'Secrets that are added are served with those for sale',
    expected: {
      actions,
      refused: [
        'Expected the service record of a trade to sell secrets',
        'Expected a secret that is not already for sale',
      ],
      result: undefined,
      serving: {
        keep_private: keepNew,
        secrets: [codeA, codeB, codeC],
        stop_old: stopOld,
      },
      shown: shown({}),
    },
  },
  {
    args: {answers: [record, 'serve']},
    description: 'A trade is served with its record as it is',
    expected: {
      actions,
      refused: [],
      result: undefined,
      serving: {
        keep_private: undefined,
        secrets: [codeA, codeB],
        stop_old: undefined,
      },
      shown: shown({}),
    },
  },
  {
    args: {
      answers: [record, 'check', 'preimage', preimage, ''],
      invoices: [sale],
    },
    description: 'A payment of a buyer is checked with its preimage',
    expected: {
      actions,
      refused: ['Enter the secret preimage in hex encoded format'],
      result: {
        paid: 'Yes, this payment bought a secret of this trade',
        payer_note: undefined,
        payer_offer: undefined,
        payment: sha256(preimage),
        proof: `Preimage only. ${routersKnow}`,
        received: '0.00000001',
        secret: codeA,
        sold_at: soldDate,
      },
      serving: undefined,
      shown: shown({for_sale: 1, sold: 1}),
    },
  },
  {
    args: {answers: [makeRecord(ended, [codeA]), 'view']},
    description: 'A trade that expired can be looked at, and not sold',
    expected: {
      actions: [['View secrets and sales', "Check a buyer's payment"]],
      refused: [],
      result: {expired: undefined, for_sale: [codeA], sold: undefined},
      serving: undefined,
      shown: shown({
        expired,
        expires: '2025-01-01T00:00:00.000Z',
        for_sale: 1,
        offer: ended,
      }),
    },
  },
  {
    args: {
      answers: [makeRecord(ended, [codeA]), 'view'],
      invoices: [{...sale, state: 'ACCEPTED'}],
    },
    description: 'Payments held on a trade that expired go back to buyers',
    expected: {
      actions: [['View secrets and sales', "Check a buyer's payment"]],
      canceled: 1,
      refused: [],
      result: {expired: undefined, for_sale: [codeA], sold: undefined},
      serving: undefined,
      shown: shown({
        expired,
        expires: '2025-01-01T00:00:00.000Z',
        for_sale: 1,
        offer: ended,
        returned: '1 held payment went back to its buyer',
      }),
    },
  },
  {
    args: {
      answers: [makeRecord(ended, [codeA]), 'view'],
      cancel_failures: 3,
      invoices: [{...sale, state: 'ACCEPTED'}],
    },
    description: 'An invoice that cannot be canceled is said to be open',
    expected: {
      actions: [['View secrets and sales', "Check a buyer's payment"]],
      refused: [],
      result: {expired: undefined, for_sale: [codeA], sold: undefined},
      serving: undefined,
      shown: shown({
        expired,
        expires: '2025-01-01T00:00:00.000Z',
        for_sale: 1,
        not_canceled: `1 invoice can still be paid. ${openAgain}`,
        offer: ended,
      }),
    },
  },
  {
    args: {answers: [record, 'check', '0e'.repeat(32), '']},
    description: 'A preimage that is not of a sale of the trade is not found',
    error: [404, 'TradeSaleNotFound'],
  },
  {
    args: {answers: ['00']},
    description: 'A record that is not a trade record cannot be managed',
    error: [400, 'ExpectedPaidServicesPrefixForServiceRecord'],
  },
];

tests.forEach(({args, description, error, expected}) => {
  test(description, async () => {
    if (!!error) {
      return await rejects(manage(args), error, 'Got error');
    }

    deepStrictEqual(await manage(args), expected, 'Got expected result');
  });
});
