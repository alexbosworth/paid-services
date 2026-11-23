const {tradeMemoPrefix} = require('./constants');

const isBase64Url = n => typeof n === 'string' && /^[A-Za-z0-9_-]+$/.test(n);
const isHex = n => typeof n === 'string' && /^([0-9a-f]{2})+$/.test(n);
const separator = ':';

/** Encode or read the LND invoice memo that marks an invoice of a trade

  The memo is `trade-secret:<service_id>:<nonce>:<secret_id>`, all in hex,
  then `:<sealed>` with the sealed details of the buyer, in base64url, when
  there are any. It stays in LND, and is not in the BOLT 12 invoice that the
  buyer sees.

  {
    [memo]: <LND Invoice Memo String>
    [nonce]: <Invoice Nonce Hex String>
    [sealed]: <Sealed Buyer Details Base64url String>
    [secret_id]: <Trade Secret Id Hex String>
    service_id: <Trade Offer Service Id Hex String>
  }

  @returns
  {
    [memo]: <LND Invoice Memo String>
    [nonce]: <Invoice Nonce Hex String>
    [sealed]: <Sealed Buyer Details Base64url String>
    [secret_id]: <Trade Secret Id Hex String>
  }
*/
module.exports = args => {
  const prefix = tradeMemoPrefix + args.service_id + separator;

  // Exit early when making the memo of an invoice
  if (!!args.nonce) {
    const memo = prefix + args.nonce + separator + args.secret_id;

    // Exit early when there are no buyer details to keep
    if (!args.sealed) {
      return {memo};
    }

    // The buyer details are kept, to know them again after a restart
    return {memo: memo + separator + args.sealed};
  }

  // Exit early when the memo is not for an invoice of the trade
  if (typeof args.memo !== 'string' || !args.memo.startsWith(prefix)) {
    return {};
  }

  const fields = args.memo.slice(prefix.length);

  const [nonce, secretId, sealed, ...extra] = fields.split(separator);

  // Exit early when the memo does not have a nonce and a secret id
  if (!isHex(nonce) || !isHex(secretId) || !!extra.length) {
    return {};
  }

  // Exit early when there are no buyer details
  if (sealed === undefined) {
    return {nonce, secret_id: secretId};
  }

  // Exit early when the buyer details are not known
  if (!isBase64Url(sealed)) {
    return {};
  }

  return {nonce, sealed, secret_id: secretId};
};
