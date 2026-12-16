const {createHash} = require('node:crypto');
const {deepStrictEqual, rejects} = require('node:assert/strict');
const {mock} = require('node:test');
const {test} = require('node:test');

const lnService = require('ln-service');

const tradeInvoicePreimage = require('./../../trades/trade_invoice_preimage');
const tradeSecretId = require('./../../trades/trade_secret_id');

const asDate = ms => new Date(ms).toISOString();
const asNonce = n => Buffer.alloc(16, n).toString('hex');
const createdAt = Date.parse('2026-12-01T00:00:00.000Z');
const hourMs = 1000 * 60 * 60;
const key = '01'.repeat(32);
const listOf = n => Array.from({length: n}, (_, i) => i + 1);
const marginMs = 60000;
const pageSize = 100;
const serviceId = '02'.repeat(16);
const sha256 = hex => createHash('sha256').update(hex, 'hex').digest('hex');
const since = new Date(createdAt - marginMs).toISOString();

// The invoices of the node, in the order they were added from the newest,
// and the pages that were read
const invoices = [];
const pages = [];

mock.method(lnService, 'getInvoices', (args, cbk) => {
  const paged = !args.token ? {} : JSON.parse(args.token);

  pages.push({created_after: args.created_after, limit: args.limit});

  // Exit early when LND cannot be reached
  if (!invoices.length) {
    return cbk([503, 'UnexpectedErrorGettingInvoices']);
  }

  const after = args.created_after || paged.after;
  const start = paged.start || Number();

  // LND checks the date of every invoice, wherever the invoice is
  const made = invoices.filter(n => n.created_at >= after);

  const page = made.slice(start, start + pageSize);

  const token = JSON.stringify({after, start: start + pageSize});

  return cbk(null, {invoices: page, next: !page.length ? undefined : token});
});

const method = require('./../../trades/find_trade_invoices');

// An invoice that another maker of invoices on the node made at a time
const other = at => ({created_at: asDate(at), description: 'other', id: '00'});

// The id of the secret of the trade
const secretId = tradeSecretId({key, secret: 'secret'}).id;

// A hold invoice of the trade, made a number of hours after the trade
const traded = hours => {
  const nonce = asNonce(hours);

  const {preimage} = tradeInvoicePreimage({key, nonce, service_id: serviceId});

  return {
    created_at: asDate(createdAt + hours * hourMs),
    description: `trade-secret:${serviceId}:${nonce}:${secretId}`,
    id: sha256(preimage),
    is_held: true,
  };
};

// Find the invoices of a trade on a node, and get the nonces found and the
// pages read
const find = async args => {
  invoices.splice(Number(), invoices.length, ...(args.invoices || []));
  pages.splice(Number());

  const found = await method({
    key,
    created_at: asDate(createdAt),
    lnd: {},
    service_id: serviceId,
  });

  return {
    held: found.invoices.filter(n => n.is_held).length,
    nonces: found.invoices.map(n => n.nonce),
    pages: pages.slice(),
  };
};

const tests = [
  {
    args: {invoices: listOf(250).map(n => other(createdAt - n * hourMs))},
    description: 'A new trade has no invoices on a node with many invoices',
    expected: {
      held: 0,
      nonces: [],
      pages: [{created_after: since, limit: 100}],
    },
  },
  {
    args: {
      invoices: [traded(120)]
        .concat(listOf(148).map(n => other(createdAt + n * hourMs)))
        .concat([traded(3)])
        .concat(listOf(50).map(n => other(createdAt - n * hourMs))),
    },
    description: 'Invoices made since the trade was created are paged through',
    expected: {
      held: 2,
      nonces: [asNonce(120), asNonce(3)],
      pages: [
        {created_after: since, limit: 100},
        {created_after: undefined, limit: undefined},
      ],
    },
  },
  {
    args: {
      invoices: listOf(99).map(n => other(createdAt + n * hourMs))
        .concat([traded(1)])
        .concat(listOf(20).map(n => other(createdAt - n * hourMs))),
    },
    description: 'A full last page is followed by a page with nothing on it',
    expected: {
      held: 1,
      nonces: [asNonce(1)],
      pages: [
        {created_after: since, limit: 100},
        {created_after: undefined, limit: undefined},
      ],
    },
  },
  {
    args: {
      invoices: [other(createdAt + hourMs)]
        .concat(listOf(120).map(n => other(createdAt - n * hourMs)))
        .concat([traded(2)]),
    },
    description: 'A sale is found behind invoices with dates before the trade',
    expected: {
      held: 1,
      nonces: [asNonce(2)],
      pages: [{created_after: since, limit: 100}],
    },
  },
  {
    args: {},
    description: 'A lookup that fails is an error',
    error: [503, 'UnexpectedErrorGettingInvoices'],
  },
];

tests.forEach(({args, description, error, expected}) => {
  test(description, async () => {
    if (!!error) {
      return await rejects(find(args), error, 'Got error');
    }

    deepStrictEqual(await find(args), expected, 'Got expected invoices');
  });
});
