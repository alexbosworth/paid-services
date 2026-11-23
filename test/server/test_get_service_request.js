const {deepStrictEqual, rejects} = require('node:assert/strict');
const {test} = require('node:test');

const {encodeTlvStream} = require('bolt01');
const {makeInvoice} = require('mock-lnd');
const {makeLnd} = require('mock-lnd');

const method = require('./../../server/get_service_request');

const destination = '03e7156ae33b0a208d0744199163177e909e80176e55d97a2f221ede0f934dd9ad';
const encode = records => encodeTlvStream({records: [records]}).encoded;
const id1 = Buffer.alloc(32).toString('hex');
const id2 = Buffer.alloc(32, 1).toString('hex');
const {keys} = Object;
const paymentRequest = 'lnbc2500u1pvjluezpp5qqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqypqdq5xysxxatsyp3k7enxv4jsxqzpuaztrnwngzn3kdzw5hydlzf03qdgm2hdq27cqv3agm2awhz5se903vruatfhq77w3ls4evs3ch9zw97j25emudupq63nyw24cg27h2rspfj9srp';
const requestRecords = '008b01010103860001c2017a0b25fe64410d00004080c1014181c20240004080c1014181c20240004080c1014181c202404081a0a189031bab81031b7b33332b2818020f3a258e6e9a0538d9a2752e46fc497c40d46d576815ec0191ea36aebae2a43257c583e7569b83de747f0ae5908e2e5138be92a99df1bc08351991caae10af5d4380400205fe0ee6b2800103000101';

// Make arguments for the method, replacing defaults with overrides
const makeArgs = overrides => {
  const args = {env: {}, id: id1, lnd: makeLnd({}), network: 'btc'};

  keys(overrides).forEach(k => args[k] = overrides[k]);

  return args;
};

const tests = [
  {
    args: makeArgs({env: undefined}),
    description: 'Getting a service request requires env vars',
    error: [400, 'ExpectedEnvironmentVarsToGetServiceRequest'],
  },
  {
    args: makeArgs({id: undefined}),
    description: 'Getting a service request requires an id',
    error: [400, 'ExpectedInvoiceIdToGetServiceRequest'],
  },
  {
    args: makeArgs({lnd: undefined}),
    description: 'Getting a service request requires LND',
    error: [400, 'ExpectedAuthenticatedLndToGetServiceRequest'],
  },
  {
    args: makeArgs({network: undefined}),
    description: 'Getting a service request requires a network name',
    error: [400, 'ExpectedNetworkNameStringToGetServiceRequest'],
  },
  {
    args: makeArgs({}),
    description: 'Getting a request for a random invoice returns nothing',
    expected: {},
  },
  {
    args: makeArgs({
      lnd: makeLnd({
        getInvoice: ({id}, cbk) => cbk(null, makeInvoice({is_push: true})),
      }),
    }),
    description: 'The reference invoice is expected to be a push',
    expected: {},
  },
  {
    args: makeArgs({
      lnd: makeLnd({
        getInvoice: ({id}, cbk) => {
          return cbk(null, makeInvoice({
            is_confirmed: true,
            is_push: true,
            payments: [{
              is_confirmed: true,
              messages: [{
                type: '805805',
                value: requestRecords,
              }],
            }],
          }));
        },
      }),
    }),
    description: 'A push request is received',
    expected: {
      error: undefined,
      node: destination,
      paywall: undefined,
      request: paymentRequest,
      service: {
        arguments: '000101',
        type: '1',
        version: '0',
      },
    },
  },
  {
    args: makeArgs({
      lnd: makeLnd({
        getInvoice: ({id}, cbk) => {
          switch (id) {
          case id1:
            return cbk(null, makeInvoice({
              description_hash: id2,
              is_confirmed: true,
            }));

          case id2:
            return cbk(null, makeInvoice({
              is_confirmed: true,
              is_push: true,
              payments: [{
                is_confirmed: true,
                messages: [{
                  type: '805805',
                  value: requestRecords,
                }],
              }],
            }));

          default:
            return cbk([500, 'UnexpectedIdentifierForGetInvoice', {id}]);
          }
        },
      }),
      network: 'network',
    }),
    description: 'A valid network is required',
    expected: {},
  },
  {
    args: makeArgs({
      lnd: makeLnd({
        getInvoice: ({id}, cbk) => {
          switch (id) {
          case id1:
            return cbk(null, makeInvoice({
              description_hash: id2,
              is_confirmed: true,
            }));

          case id2:
            return cbk(null, makeInvoice({
              is_confirmed: true,
              is_push: true,
              payments: [{
                is_confirmed: true,
                messages: [{
                  type: '805805',
                  value: requestRecords,
                }],
              }],
            }));

          default:
            return cbk([500, 'UnexpectedIdentifierForGetInvoice', {id}]);
          }
        },
      }),
    }),
    description: 'An invoice paywall is returns the original request',
    expected: {
      error: undefined,
      node: destination,
      paywall: makeInvoice({description_hash: id2, is_confirmed: true})
        .payment_request,
      request: paymentRequest,
      service: {
        arguments: '000101',
        type: '1',
        version: '0',
      },
    },
  },
];

tests.forEach(({args, description, error, expected}) => {
  test(description, async () => {
    if (!!error) {
      await rejects(
        method(args),
        err => {
          deepStrictEqual(err, error, 'Got expected error');

          return true;
        },
        'Got expected error'
      );
    } else {
      const res = await method(args);

      deepStrictEqual(res, expected, 'Got expected result');
    }
  });
});
