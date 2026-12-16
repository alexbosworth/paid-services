const {deepStrictEqual, rejects} = require('node:assert/strict');
const {test} = require('node:test');

const makeAsk = require('./fixtures/make_ask');
const {makeOffer} = require('./fixtures/serve_trade_offer');

const again = n => `No answer yet. Asking again (${n} of 3)`;
const asking = 'Asking the seller for an invoice. This can take up to 90s';
const attemptsAfter = n => Array.from({length: n}, (_, i) => i + 2);
const buyPath = require.resolve('./../../trades/buy_trade_secret');
const code = 'The cake is in the oven';
const gotInvoice = 'Got the invoice. Checking the route and fee';
const keep = 'If no secret shows below, enter this invoice in Buy Secret';
const overwriting = 'tea\u001b[2K\u001b[1Aprice: 0';
const overwritten = 'tea\\u001b[2K\\u001b[1Aprice: 0';
const paying = 'Paying the seller';
const payment = {};
const request = ({}, cbk) => cbk();
const sold = {};

require(buyPath);

// A seller sends an invoice, which is saved, and paid when it is confirmed.
// A slow seller is asked again before it sends the invoice.
require.cache[buyPath].exports = (args, cbk) => {
  attemptsAfter(sold.resends).forEach(attempt => {
    return args.resending({attempt, tries: args.tries});
  });

  return args.save_invoice({invoice: 'lni1invoice'}, () => {
    return args.confirm(payment, (err, res) => {
      if (!res.is_confirmed) {
        return cbk([400, 'PaymentOfOfferInvoiceWasNotConfirmed']);
      }

      return cbk(null, {...payment, secret: sold.secret});
    });
  });
};

const method = require('./../../trades/buy_open_trade');

// What was shown to the buyer
const logged = [];

// Buy from an offer with scripted answers, and get what was asked and logged
const buy = async ({answers, mtokens, offer, resends, secret}) => {
  const {ask, asked} = makeAsk({answers});

  payment.fee_mtokens = '1500';
  payment.mtokens = mtokens || '2000000';
  sold.resends = resends || 0;
  sold.secret = secret || code;

  logged.splice(0);

  const logger = {info: n => logged.push(n)};

  await method({ask, logger, offer, request, lnd: {}});

  return {asked, logged: logged.slice()};
};

const tests = [
  {
    args: {answers: [true], offer: makeOffer({})},
    description: 'A secret is bought once its amount and fee are confirmed',
    expected: {
      asked: ['Pay 0.00002000 and 0.00000002 fee?'],
      logged: [
        {buying: 'trade', price: '0.00000001'},
        {status: asking},
        {status: gotInvoice},
        {keep, invoice: 'lni1invoice'},
        {status: paying},
        {fee: '0.00000002', paid: '0.00002000', secret_purchased: code},
      ],
    },
  },
  {
    args: {
      answers: [true],
      offer: makeOffer({amount: '500', currency: 'USD', description: 'tea'}),
    },
    description: 'The price of a trade in a currency is shown in it',
    expected: {
      asked: ['Pay 0.00002000 and 0.00000002 fee?'],
      logged: [
        {buying: 'tea', price: '5.00 USD'},
        {status: asking},
        {status: gotInvoice},
        {keep, invoice: 'lni1invoice'},
        {status: paying},
        {fee: '0.00000002', paid: '0.00002000', secret_purchased: code},
      ],
    },
  },
  {
    args: {answers: [true], mtokens: '499', offer: makeOffer({})},
    description: 'An amount of less than a token is not shown as nothing',
    expected: {
      asked: ['Pay 0.00000001 (499 millisatoshis) and 0.00000002 fee?'],
      logged: [
        {buying: 'trade', price: '0.00000001'},
        {status: asking},
        {status: gotInvoice},
        {keep, invoice: 'lni1invoice'},
        {status: paying},
        {
          fee: '0.00000002',
          paid: '0.00000001 (499 millisatoshis)',
          secret_purchased: code,
        },
      ],
    },
  },
  {
    args: {answers: [true], offer: makeOffer({}), secret: overwriting},
    description: 'A secret cannot write over what a buyer is shown',
    expected: {
      asked: ['Pay 0.00002000 and 0.00000002 fee?'],
      logged: [
        {buying: 'trade', price: '0.00000001'},
        {status: asking},
        {status: gotInvoice},
        {keep, invoice: 'lni1invoice'},
        {status: paying},
        {
          fee: '0.00000002',
          paid: '0.00002000',
          secret_purchased: overwritten,
        },
      ],
    },
  },
  {
    args: {answers: [true], offer: makeOffer({}), resends: 2},
    description: 'The buyer is told when a slow seller is asked again',
    expected: {
      asked: ['Pay 0.00002000 and 0.00000002 fee?'],
      logged: [
        {buying: 'trade', price: '0.00000001'},
        {status: asking},
        {status: again(2)},
        {status: again(3)},
        {status: gotInvoice},
        {keep, invoice: 'lni1invoice'},
        {status: paying},
        {fee: '0.00000002', paid: '0.00002000', secret_purchased: code},
      ],
    },
  },
  {
    args: {answers: [false], offer: makeOffer({})},
    description: 'A payment that is not confirmed is not made',
    error: [400, 'PaymentOfOfferInvoiceWasNotConfirmed'],
    logged: [
      {buying: 'trade', price: '0.00000001'},
      {status: asking},
      {status: gotInvoice},
    ],
  },
  {
    args: {answers: [], offer: makeOffer({type: '1'})},
    description: 'An offer that is not a trade offer is not bought from',
    error: [400, 'ExpectedTradeOfferToBuyOpenTrade'],
  },
];

tests.forEach(({args, description, error, expected, logged: shown}) => {
  test(description, async () => {
    if (!!error) {
      await rejects(buy(args), error, 'Got error');

      // An invoice that is not paid is not shown
      return deepStrictEqual(logged, shown || [], 'Got expected logs');
    }

    deepStrictEqual(await buy(args), expected, 'Got expected purchase');
  });
});
