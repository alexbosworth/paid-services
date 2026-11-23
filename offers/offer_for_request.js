const {parseInvoiceRequest} = require('invoices');

const erroneousRequestField = require('./erroneous_request_field');

/** Find the serviced offer for a received invoice request

  A request that did not arrive on the path of a serviced offer is ignored.
  A request on an offer path that is not a valid request for the offer
  returns an error to send back, with the `request` when it could be parsed.

  {
    offers: [{
      offer: <BOLT 12 Offer String>
      path_id: <Offer Blinded Path Identifier Hex String>
    }]
    [path_id]: <Received On Blinded Path Identifier Hex String>
    value: <Invoice Request TLV Stream Hex String>
  }

  @returns
  {
    [error]: {
      [erroneous_field]: <Erroneous Record Type Number String>
      message: <Error Message String>
    }
    [is_on_path]: <Request Arrived On a Serviced Offer Path Bool>
    [offer]: {
      offer: <BOLT 12 Offer String>
      path_id: <Offer Blinded Path Identifier Hex String>
    }
    [request]: <Parsed Invoice Request Object>
  }
*/
module.exports = args => {
  // Exit early when the request did not arrive on a path
  if (!args.path_id) {
    return {};
  }

  const onPath = args.offers.filter(n => n.path_id === args.path_id);

  // Exit early when the request did not arrive on a serviced offer path
  if (!onPath.length) {
    return {};
  }

  let request;

  try {
    request = parseInvoiceRequest({encoded: args.value});
  } catch (err) {
    return {
      error: {
        erroneous_field: erroneousRequestField({
          message: err.message,
        }).erroneous_field,
        message: err.message,
      },
      is_on_path: true,
    };
  }

  const offer = onPath.find(n => !!request.offer && n.offer === request.offer);

  // Exit early when the request is not a request for an offer
  if (!request.offer) {
    return {
      request,
      error: {message: 'ExpectedInvoiceRequestForOffer'},
      is_on_path: true,
    };
  }

  // Exit early when the request is not for the offer of the path
  if (!offer) {
    return {
      request,
      error: {message: 'UnknownOfferForInvoiceRequest'},
      is_on_path: true,
    };
  }

  return {offer, request, is_on_path: true};
};
