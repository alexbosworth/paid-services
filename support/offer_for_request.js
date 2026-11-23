const {offerForRequest} = require('./../offers');
const readMenuRequest = require('./read_menu_request');
const {tlvStreamRecords} = require('./../offers');
const {typeMenuRequest} = require('./constants');

const ignoredMenuRequest = {is_ignored: true, is_menu: true};
const isMenuRequest = n => n.type === typeMenuRequest;

/** Find the serviced offer for a received invoice request

  A request that did not arrive on the path of a serviced offer is ignored.
  A request on an offer path that is not a valid request for the offer
  returns an error to send back, with the `request` when it could be parsed.

  A request with the menu request record is a menu request, counted as one
  before it is read. A menu request that is not valid under BOLT 12, or not
  for an offer of its path, is `is_ignored`. One with an option that is not
  understood returns an error to send back.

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
    [is_ignored]: <Menu Request Is Not Replied To Bool>
    [is_menu]: <Request Is Asking For The Menu Bool>
    [page]: <Menu Page Number Number>
    [offer]: {
      offer: <BOLT 12 Offer String>
      path_id: <Offer Blinded Path Identifier Hex String>
    }
    [request]: <Parsed Invoice Request Object>
  }
*/
module.exports = args => {
  const found = offerForRequest(args);

  // Exit early when the request did not arrive on a serviced offer path
  if (!found.is_on_path) {
    return {};
  }

  const {error, offer, request} = found;

  // The menu request record is looked for before the request is checked,
  // since a menu request that is not valid is not replied to
  const {records} = tlvStreamRecords({encoded: args.value});

  const menuRequest = (records || []).find(isMenuRequest);

  // Exit early when a menu request is not valid or not for an offer of the
  // path, as it is not replied to
  if (!!menuRequest && !offer) {
    return ignoredMenuRequest;
  }

  // Exit early when the request could not be read
  if (!!error && !request) {
    return {error};
  }

  // Exit early when the request is not a valid request for the offer
  if (!!error) {
    return {error, request};
  }

  // Exit early when the request is a request for an invoice
  if (!menuRequest) {
    return {offer, request};
  }

  const {page} = readMenuRequest({encoded: menuRequest.value});

  // Exit early when the menu request has options that are not understood
  if (page === undefined) {
    return {
      offer,
      request,
      error: {
        erroneous_field: typeMenuRequest,
        message: 'UnsupportedSupportMenuRequest',
      },
      is_menu: true,
    };
  }

  return {offer, page, request, is_menu: true};
};
