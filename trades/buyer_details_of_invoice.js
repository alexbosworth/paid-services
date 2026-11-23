const openBuyerDetails = require('./open_buyer_details');

/** Get the details of the buyer that are sealed in the memo of an invoice

  Details that are missing, or that cannot be opened, are not given.

  {
    invoice: {
      nonce: <Invoice Nonce Hex String>
      [sealed]: <Sealed Buyer Details Base64url String>
    }
    key: <Record Key Hex String>
    service_id: <Trade Offer Service Id Hex String>
  }

  @returns
  {
    [contact_secret]: <bLIP 42 Contact Secret Hex String>
    [is_note_delivery]: <Secret Is Delivered To the Payer Note Bool>
    [note]: <Buyer Payer Note String>
    [payer_id]: <Buyer Payer Id Public Key Hex String>
    [payer_offer]: <BOLT 12 Payer Offer To Pay Secret Back To String>
  }
*/
module.exports = args => {
  // Exit early when the memo has no buyer details
  if (!args.invoice.sealed) {
    return {};
  }

  try {
    return openBuyerDetails({
      key: args.key,
      nonce: args.invoice.nonce,
      sealed: args.invoice.sealed,
      service_id: args.service_id,
    });
  } catch (err) {
    // Details that cannot be opened are not used
    return {};
  }
};
