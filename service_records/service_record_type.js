const decodeRecords = require('./decode_records');
const readRecordKeyIndex = require('./read_record_key_index');
const {recordPrefix} = require('./constants');
const {serviceTypes} = require('./constants');
const truncatedAsNumber = require('./truncated_as_number');
const {typeServiceType} = require('./constants');

const findRecord = (records, type) => records.find(n => n.type === type);
const isHex = n => typeof n === 'string' && /^([0-9a-f]{2})+$/i.test(n);
const {keys} = Object;

/** Read which service a service record is for, without opening the record

  The `service` is `support` or `trade_secrets`, and there is none for a
  type that is not known. No key is needed. The record is only checked to be
  made by this node, and for this type, when it is served.

  {
    record: <Service Record Hex String>
  }

  @throws
  <Error>

  @returns
  {
    [service]: <Service Name String>
    type: <Service Type Number String>
  }
*/
module.exports = ({record}) => {
  if (!isHex(record)) {
    throw new Error('ExpectedHexServiceRecordToReadServiceType');
  }

  if (!record.toLowerCase().startsWith(recordPrefix)) {
    throw new Error('ExpectedPaidServicesPrefixForServiceRecord');
  }

  // The records that a service record has to have are checked
  readRecordKeyIndex({record});

  const {records} = decodeRecords({
    encoded: record.slice(recordPrefix.length),
  });

  const serviceType = findRecord(records, typeServiceType);

  // Exit early when the type is not a number
  try {
    truncatedAsNumber({encoded: serviceType.value});
  } catch (err) {
    throw new Error('ExpectedServiceTypeNumberInServiceRecord');
  }

  const type = truncatedAsNumber({encoded: serviceType.value}).number;

  // A type that is not known has no name
  const service = keys(serviceTypes).find(n => serviceTypes[n] === type);

  return {service, type};
};
