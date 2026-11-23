const asyncAuto = require('async/auto');
const asyncify = require('async/asyncify');
const {getInvoice} = require('ln-service');
const {parsePaymentRequest} = require('ln-service');
const {returnResult} = require('asyncjs-util');

const {defaultSendMtokens} = require('./../respond/constants');
const invoiceAsRequest = require('./invoice_as_request');
const {keptMtokens} = require('./constants');
const {respondToRequest} = require('./../services');
const {sendServiceResponse} = require('./../respond');

const budgetOf = received => BigInt(received) - BigInt(keptMtokens);
const isUnset = mtokens => !mtokens || mtokens === '0';
const replyOf = n => BigInt(isUnset(n) ? defaultSendMtokens : n);

/** Process a paid service request

  {
    env: <Environment Variables Object>
    fetch: <Node Fetch Function>
    id: <Invoice Id Hex String>
    [limits]: <Request Limits Object>
    lnd: <Authenticated LND API Object>
    network: <Network Name String>
    payer: <Responding Payer Authenticated LND API Object>
  }

  @returns via cbk or Promise
  {
    [error]: [
      <Error Code Number>
      <Error Message String>
    ]
  }
*/
module.exports = ({env, fetch, id, limits, lnd, network, payer}, cbk) => {
  return new Promise((resolve, reject) => {
    let isPlaced = false;
    let isRefusing = false;

    return asyncAuto({
      // Check arguments
      validate: cbk => {
        if (!env) {
          return cbk([400, 'ExpectedEnvironmentVarsToProcessPaidRequest']);
        }

        if (!fetch) {
          return cbk([400, 'ExpectedFetchFunctionToProcessPaidRequest']);
        }

        if (!id) {
          return cbk([400, 'ExpectedInvoiceIdToProcessPaidRequest']);
        }

        if (!lnd) {
          return cbk([400, 'ExpectedAuthenticatedLndToProcessPaidRequest']);
        }

        if (!network) {
          return cbk([400, 'ExpectedNetworkNameToProcessPaidRequest']);
        }

        if (!payer) {
          return cbk([400, 'ExpectedPayerLndToProcessPaidRequest']);
        }

        return cbk();
      },

      // Get the paid invoice that contains the request
      getInvoice: ['validate', ({}, cbk) => getInvoice({lnd, id}, cbk)],

      // Map the invoice to a standard paid service request
      paidRequest: ['getInvoice', asyncify(({getInvoice}) => {
        try {
          return invoiceAsRequest({
            network,
            is_confirmed: getInvoice.is_confirmed,
            is_push: getInvoice.is_push,
            payments: getInvoice.payments,
          });
        } catch (err) {
          throw [500, 'UnexpectedErrMappingInvoiceToPaidRequest', {err}];
        }
      })],

      // Take a place for the request when it pays enough to be served
      place: [
        'getInvoice',
        'paidRequest',
        ({getInvoice, paidRequest}, cbk) =>
      {
        // Exit early when a request with a problem is not limited
        if (!!paidRequest.error && !limits) {
          return cbk(null, {});
        }

        // A request with a problem is answered with a failure, which is
        // limited like the failures of requests over a limit
        if (!!paidRequest.error) {
          isRefusing = limits.refuse().is_refusing;

          // Exit early when too many failures are already being sent
          if (!isRefusing) {
            return cbk([429, 'TooManyPaidServiceRequests']);
          }

          return cbk(null, {});
        }

        const reply = parsePaymentRequest({request: paidRequest.request});

        // Nothing is done for a request that leaves less than what is kept
        if (replyOf(reply.mtokens) > budgetOf(getInvoice.received_mtokens)) {
          return cbk([400, 'ExpectedHigherPaymentForPaidServiceRequest']);
        }

        // Exit early when requests are not limited
        if (!limits) {
          return cbk(null, {});
        }

        const place = limits.take();

        isPlaced = place.is_taken;
        isRefusing = place.is_refusing;

        // Nothing is done for a request when too many are already refused
        if (!isPlaced && !isRefusing) {
          return cbk([429, 'TooManyPaidServiceRequests']);
        }

        return cbk(null, {is_over_limit: isRefusing});
      }],

      // Get the service response to the paid service request
      getResponse: ['paidRequest', 'place', ({paidRequest, place}, cbk) => {
        // Exit early when there is a problem with the standard request
        if (!!paidRequest.error) {
          return cbk(null, {});
        }

        // Exit early when too many requests are being served
        if (!!place.is_over_limit) {
          return cbk(null, {error: [429, 'TooManyPaidServiceRequests']});
        }

        const respondTo = parsePaymentRequest({request: paidRequest.request});

        return respondToRequest({
          env,
          fetch,
          id,
          lnd,
          to: respondTo.destination,
          arguments: paidRequest.service.arguments,
          type: paidRequest.service.type,
        },
        cbk);
      }],

      // Determine if there is an error to be returned
      responseError: [
        'getResponse',
        'paidRequest',
        ({getResponse, paidRequest}, cbk) =>
      {
        // Exit early when the response has no error
        if (!paidRequest.error && !getResponse.error) {
          return cbk(null, {});
        }

        return cbk(null, {error: paidRequest.error || getResponse.error});
      }],

      // Send the response
      sendResponse: [
        'getInvoice',
        'getResponse',
        'paidRequest',
        'responseError',
        ({getInvoice, getResponse, paidRequest, responseError}, cbk) =>
      {
        const response = getResponse.response || {};

        return sendServiceResponse({
          error: responseError.error,
          links: response.links,
          lnd: payer,
          mtokens: budgetOf(getInvoice.received_mtokens).toString(),
          nodes: response.nodes,
          paywall: response.paywall,
          records: response.records,
          request: paidRequest.request,
          text: response.text,
        },
        cbk);
      }],
    },
    (err, res) => {
      // The request is finished, so its place is free for another request
      if (isPlaced) {
        limits.release();
      }

      // The failure was sent, so another request can be answered with one
      if (isRefusing) {
        limits.released();
      }

      return returnResult({reject, resolve, of: 'responseError'}, cbk)(
        err,
        res
      );
    });
  });
};
