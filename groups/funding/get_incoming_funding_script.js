const asyncAuto = require('async/auto');
const asyncify = require('async/asyncify');
const {createHash} = require('crypto');
const {getBackup} = require('ln-service');
const {getPublicKey} = require('ln-service');
const {returnResult} = require('asyncjs-util');

const backupFundingKeys = require('./backup_funding_keys');
const channelFundingScript = require('./channel_funding_script');
const openChannelBackup = require('./open_channel_backup');
const taprootFundingScript = require('./taproot_funding_script');

const backupKeyFamily = 7;
const backupKeyIndex = 0;
const hexAsBuffer = hex => Buffer.from(hex, 'hex');
const multiSigKeyFamily = 0;
const sha256 = n => createHash('sha256').update(hexAsBuffer(n)).digest('hex');

/** Get the output script that funds a channel, from the backup of the channel

  LND does not report the funding keys of a channel, but its backup of the
  channel has them. There is no script for a taproot channel that has a
  funding output key that commits to scripts.

  {
    id: <Funding Transaction Id Hex String>
    lnd: <Authenticated LND API Object>
    vout: <Funding Transaction Output Index Number>
  }

  @returns via cbk or Promise
  {
    [script]: <Channel Funding Output Script Hex String>
  }
*/
module.exports = ({id, lnd, vout}, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Check arguments
      validate: cbk => {
        if (!id) {
          return cbk([400, 'ExpectedTransactionIdToGetIncomingFundingScript']);
        }

        if (!lnd) {
          return cbk([400, 'ExpectedLndToGetIncomingFundingScript']);
        }

        if (vout === undefined) {
          return cbk([400, 'ExpectedOutputIndexToGetIncomingFundingScript']);
        }

        return cbk();
      },

      // Get the backup of the channel
      getBackup: ['validate', ({}, cbk) => {
        return getBackup({
          lnd,
          transaction_id: id,
          transaction_vout: vout,
        },
        cbk);
      }],

      // Get the key that backups are encrypted to the hash of
      getBackupKey: ['validate', ({}, cbk) => {
        return getPublicKey({
          lnd,
          family: backupKeyFamily,
          index: backupKeyIndex,
        },
        cbk);
      }],

      // Open the backup and read the funding keys
      keys: ['getBackup', 'getBackupKey', asyncify(res => {
        try {
          const {details} = openChannelBackup({
            backup: res.getBackup.backup,
            key: sha256(res.getBackupKey.public_key),
          });

          return backupFundingKeys({details});
        } catch (err) {
          throw [503, 'FailedToReadFundingKeysOfIncomingChannel', {err}];
        }
      })],

      // Get the local funding key
      getLocalKey: ['keys', ({keys}, cbk) => {
        // The backup has to be the backup of the channel that was asked for
        if (keys.transaction_id !== id || keys.transaction_vout !== vout) {
          return cbk([503, 'ExpectedBackupOfIncomingChannelFundingOutput']);
        }

        return getPublicKey({
          lnd,
          family: multiSigKeyFamily,
          index: keys.local_key_index,
        },
        cbk);
      }],

      // Derive the script that the two keys fund a channel with
      script: ['getLocalKey', 'keys', asyncify(({getLocalKey, keys}) => {
        // Exit early when the funding output key is tweaked with scripts
        if (keys.is_taproot_with_scripts) {
          return {};
        }

        const fundingKeys = [getLocalKey.public_key, keys.remote_key];

        try {
          // Exit early when the keys are combined into a taproot output key
          if (keys.is_taproot) {
            return taprootFundingScript({keys: fundingKeys});
          }

          return channelFundingScript({keys: fundingKeys});
        } catch (err) {
          throw [503, 'FailedToDeriveFundingScriptOfIncomingChannel', {err}];
        }
      })],
    },
    returnResult({reject, resolve, of: 'script'}, cbk));
  });
};
