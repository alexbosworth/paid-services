const asyncAuto = require('async/auto');
const {returnResult} = require('asyncjs-util');

const decodeTradeOfferRecord = require('./decode_trade_offer_record');
const {getRecordKey} = require('./../service_records');
const isTradeOffer = require('./is_trade_offer');
const {readRecordKeyIndex} = require('./../service_records');

/** Get the trade of a trade record that this node made

  {
    lnd: <Authenticated LND API Object>
    record: <Trade Service Record Hex String>
  }

  @returns via cbk or Promise
  {
    created_at: <Trade Created At ISO 8601 Date String>
    key: <Record Key Hex String>
    key_index: <Derived Signing Key Index Number>
    [max_requests_per_hour]: <Maximum Requests Answered Per Hour Number>
    [max_unpaid_invoices_per_hour]: <Maximum Unpaid Invoices Per Hour Number>
    offer: <BOLT 12 Trade Offer String>
    path_ids: [<Offer Blinded Path Identifier Hex String>]
    record_key_index: <Record Key Index Number>
    secrets: [{
      [expires_at]: <Stop Selling Secret At ISO 8601 Date String>
      secret: <Trade Secret String>
    }]
    service_id: <Trade Offer Service Id Hex String>
  }
*/
module.exports = ({lnd, record}, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Check arguments
      validate: cbk => {
        if (!lnd) {
          return cbk([400, 'ExpectedLndToGetTradeRecord']);
        }

        if (!record || typeof record !== 'string') {
          return cbk([400, 'ExpectedServiceRecordToGetTradeRecord']);
        }

        return cbk();
      },

      // Read the index of the key that the record is sealed with
      getIndex: ['validate', ({}, cbk) => {
        try {
          return cbk(null, readRecordKeyIndex({record}));
        } catch (err) {
          return cbk([400, err.message]);
        }
      }],

      // Get the key that the record is sealed with
      getRecordKey: ['getIndex', ({getIndex}, cbk) => {
        return getRecordKey({lnd, index: getIndex.index}, cbk);
      }],

      // Check the record was made by this node and read it
      decode: ['getRecordKey', ({getRecordKey}, cbk) => {
        try {
          return cbk(null, decodeTradeOfferRecord({
            record,
            key: getRecordKey.key,
          }));
        } catch (err) {
          return cbk([400, err.message]);
        }
      }],

      // Check the offer of the record is a trade offer
      trade: [
        'decode',
        'getIndex',
        'getRecordKey',
        ({decode, getIndex, getRecordKey}, cbk) =>
      {
        const offer = isTradeOffer({offer: decode.offer});

        if (!offer.is_trade_offer) {
          return cbk([400, 'ExpectedTradeOfferInTradeRecord']);
        }

        return cbk(null, {
          ...decode,
          key: getRecordKey.key,
          record_key_index: getIndex.index,
          service_id: offer.service_id,
        });
      }],
    },
    returnResult({reject, resolve, of: 'trade'}, cbk));
  });
};
