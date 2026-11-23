const constants = require('./constants');

/** Known record types of the TLV streams that are decoded

  Records of other even types cannot be ignored.

  {
    knownEntryTypes: [<Trade Secret Entry Record Type Number String>]
    knownRecordTypes: [<Trade Service Record Data Type Number String>]
  }
*/
module.exports = {
  knownEntryTypes: [
    constants.typeEntryExpiresAt,
    constants.typeEntrySecret,
  ],
  knownRecordTypes: [
    constants.typeRecordCreatedAt,
    constants.typeRecordKeyIndex,
    constants.typeRecordMaxRequests,
    constants.typeRecordMaxUnpaid,
    constants.typeRecordOffer,
    constants.typeRecordPathIds,
    constants.typeRecordSecrets,
  ],
};
