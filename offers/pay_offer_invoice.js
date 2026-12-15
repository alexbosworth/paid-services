const asyncAuto = require('async/auto');
const asyncify = require('async/asyncify');
const {getNetwork} = require('ln-sync');
const {parseInvoice} = require('invoices');
const {payViaRoutes} = require('ln-service');
const {probeForRoute} = require('ln-service');
const {returnResult} = require('asyncjs-util');

const {resolvePathIntroductions} = require('./../network');

const hasBit = (features, bit) => !!features.find(n => n.bit === bit);
const isFunction = n => typeof n === 'function';
const isMtokens = n => typeof n === 'string' && /^\d+$/.test(n);
const isOptionalMtokens = n => n === undefined || isMtokens(n);
const requiredMppBit = 16;

/** Pay a BOLT 12 invoice over its blinded payment paths

  The invoice is not checked against an offer. Pay an invoice from
  `getOfferInvoice`, which checks that it is for the offer and amount asked.

  The invoice is paid over one route, so an invoice that requires multi-part
  payment is not supported.

  Give `confirm` to be asked before paying, with the fee of the route that
  was found. A fee limit is only required without it.

  {
    [confirm]: <Confirm Payment Function> ({fee_mtokens, mtokens}, cbk) => {}
    invoice: <BOLT 12 Invoice String>
    lnd: <Authenticated LND API Object>
    [max_fee_mtokens]: <Maximum Routing Fee Millitokens String>
  }

  @returns via cbk or Promise
  {
    fee_mtokens: <Fee Paid Millitokens String>
    id: <Payment Hash Hex String>
    mtokens: <Invoice Amount Millitokens String>
    secret: <Payment Preimage Hex String>
  }

    confirm:
    {
      fee_mtokens: <Route Fee Millitokens String>
      mtokens: <Invoice Amount Millitokens String>
    }

    @returns via cbk
    {
      is_confirmed: <Pay the Invoice Bool>
    }
*/
module.exports = (args, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Check arguments
      validate: cbk => {
        if (!!args.confirm && !isFunction(args.confirm)) {
          return cbk([400, 'ExpectedConfirmFunctionToPayOfferInvoice']);
        }

        if (!args.invoice || typeof args.invoice !== 'string') {
          return cbk([400, 'ExpectedInvoiceToPayOfferInvoice']);
        }

        if (!args.lnd) {
          return cbk([400, 'ExpectedLndToPayOfferInvoice']);
        }

        // A fee limit is required so that fees cannot run up unchecked,
        // unless the fee is confirmed before paying
        if (!args.confirm && !isMtokens(args.max_fee_mtokens)) {
          return cbk([400, 'ExpectedMaxFeeMillitokensToPayOfferInvoice']);
        }

        if (!isOptionalMtokens(args.max_fee_mtokens)) {
          return cbk([400, 'ExpectedMaxFeeMillitokensToPayOfferInvoice']);
        }

        return cbk();
      },

      // Read the invoice, which checks its signature
      details: ['validate', asyncify(({}) => {
        try {
          return parseInvoice({invoice: args.invoice});
        } catch (err) {
          throw [400, 'ExpectedValidInvoiceToPay', {err: err.message}];
        }
      })],

      // Get the network of the node to check the invoice is for it
      getNetwork: ['details', ({}, cbk) => getNetwork({lnd: args.lnd}, cbk)],

      // Check the invoice can be paid
      check: ['details', 'getNetwork', ({details, getNetwork}, cbk) => {
        if (details.is_expired) {
          return cbk([400, 'ExpectedUnexpiredInvoiceToPay']);
        }

        if (details.network !== getNetwork.bitcoinjs) {
          return cbk([400, 'ExpectedInvoiceForNodeNetworkToPay']);
        }

        // BOLT 12 pays over multiple paths when the invoice requires MPP
        if (hasBit(details.features, requiredMppBit)) {
          return cbk([400, 'UnsupportedMultiPartPaymentRequiredToPayInvoice']);
        }

        if (!details.paths.length) {
          return cbk([400, 'ExpectedPaymentPathsInInvoiceToPay']);
        }

        return cbk();
      }],

      // Find the starting node of each payment path
      getPaths: ['check', 'details', ({details}, cbk) => {
        return resolvePathIntroductions({
          lnd: args.lnd,
          paths: details.paths,
        },
        cbk);
      }],

      // Find a route into the blinded payment paths of the invoice
      probe: ['details', 'getPaths', ({details, getPaths}, cbk) => {
        // Exit early when no payment path has a known starting node
        if (!getPaths.paths.length) {
          return cbk([503, 'FailedToFindStartOfOfferInvoicePaymentPaths']);
        }

        return probeForRoute({
          lnd: args.lnd,
          max_fee_mtokens: args.max_fee_mtokens,
          mtokens: details.mtokens,
          paths: getPaths.paths,
        },
        (err, res) => {
          if (!!err) {
            return cbk(err);
          }

          if (!res.route) {
            return cbk([503, 'FailedToFindRouteToPayOfferInvoice']);
          }

          return cbk(null, res.route);
        });
      }],

      // Ask to pay the invoice with the fee of the route that was found
      confirm: ['details', 'probe', ({details, probe}, cbk) => {
        // Exit early when the payment is not asked about
        if (!args.confirm) {
          return cbk();
        }

        return args.confirm({
          fee_mtokens: probe.fee_mtokens,
          mtokens: details.mtokens,
        },
        (err, res) => {
          if (!!err) {
            return cbk([503, 'FailedToConfirmPaymentOfOfferInvoice', {err}]);
          }

          if (!res || !res.is_confirmed) {
            return cbk([400, 'PaymentOfOfferInvoiceWasNotConfirmed']);
          }

          return cbk();
        });
      }],

      // Pay the invoice over the route
      pay: ['confirm', 'details', 'probe', ({details, probe}, cbk) => {
        return payViaRoutes({
          id: details.id,
          lnd: args.lnd,
          routes: [probe],
        },
        cbk);
      }],

      // The payment of the invoice
      paid: ['details', 'pay', ({details, pay}, cbk) => {
        return cbk(null, {
          fee_mtokens: pay.fee_mtokens,
          id: details.id,
          mtokens: details.mtokens,
          secret: pay.secret,
        });
      }],
    },
    returnResult({reject, resolve, of: 'paid'}, cbk));
  });
};
