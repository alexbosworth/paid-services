const {numberAsTruncated} = require('./../service_records');

const isBelow = (n, price) => BigInt(n) < BigInt(price);
const truncated = number => numberAsTruncated({number}).encoded;
const typeRequestAmount = '82';

/** Get the amount of an invoice for a request to buy a trade

  A trade priced in millitokens is paid the requested amount, which is at
  least the price, or the price. A trade priced in a currency is paid its
  converted price, or a requested amount of at least the converted price.
  A request for less is refused, with the converted price suggested.

  {
    [converted_mtokens]: <Currency Price Converted To Millitokens String>
    [offer_mtokens]: <Offer Price Millitokens String>
    [request_mtokens]: <Requested Millitokens String>
  }

  @returns
  {
    [error]: {
      erroneous_field: <Erroneous Record Type Number String>
      message: <Error Message String>
      suggested_value: <Suggested Amount tu64 Hex String>
    }
    [mtokens]: <Invoice Amount Millitokens String>
  }
*/
module.exports = args => {
  // Exit early when the price is in millitokens
  if (!!args.offer_mtokens) {
    return {mtokens: args.request_mtokens || args.offer_mtokens};
  }

  // Exit early when the buyer leaves the conversion to the seller
  if (!args.request_mtokens) {
    return {mtokens: args.converted_mtokens};
  }

  // Exit early when the requested amount is below the price
  if (isBelow(args.request_mtokens, args.converted_mtokens)) {
    return {
      error: {
        erroneous_field: typeRequestAmount,
        message: 'ExpectedInvoiceRequestAmountForTradePrice',
        suggested_value: truncated(args.converted_mtokens),
      },
    };
  }

  return {mtokens: args.request_mtokens};
};
